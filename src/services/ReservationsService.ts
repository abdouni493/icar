import { supabase } from '../supabase';
import { normalizePerDayRate } from '../utils/pricing';
import { ReservationDetails, VehicleInspection, Payment, ProtectionAssurance, Entreprise } from '../types';
import { parseCarCurrencies } from '../utils/currency';

/**
 * Champs « extras » d'une réservation ajoutés par la mise à jour 2026-07-25 :
 * timbre fiscal, devise du site public, code promo, entreprise, vol.
 * Regroupés ici pour rester cohérents entre `getReservations` et
 * `getReservationById`, et tolérants aux colonnes pas encore migrées.
 */
function mapReservationExtras(res: any) {
  return {
    // Timbre fiscal
    timbreEnabled: res.timbre_enabled === true,
    timbreRate: res.timbre_rate != null ? Number(res.timbre_rate) : undefined,
    timbreAmount: res.timbre_amount != null ? Number(res.timbre_amount) : 0,
    // Devise choisie par le client (le total reste stocké en DZD)
    currency: res.currency || 'DZD',
    currencyRate: res.currency_rate != null ? Number(res.currency_rate) : 1,
    totalPriceCurrency: res.total_price_currency != null ? Number(res.total_price_currency) : undefined,
    // Code promo : absent = ne rien afficher du tout
    promoCode: res.promo_code || undefined,
    promoDiscountPercentage: res.promo_discount_percentage != null ? Number(res.promo_discount_percentage) : undefined,
    promoDiscountAmount: res.promo_discount_amount != null ? Number(res.promo_discount_amount) : undefined,
    // Entreprise rattachée (facturation société)
    entrepriseId: res.entreprise_id || undefined,
    entreprise: res.entreprise
      ? ({
          id: res.entreprise.id,
          name: res.entreprise.name,
          rc: res.entreprise.rc || undefined,
          art: res.entreprise.art || undefined,
          nis: res.entreprise.nis || undefined,
          nif: res.entreprise.nif || undefined,
          address: res.entreprise.address || undefined,
          phone: res.entreprise.phone || undefined,
          email: res.entreprise.email || undefined,
          createdAt: res.entreprise.created_at,
        } as Entreprise)
      : undefined,
    // Informations de vol (réservations du site public)
    flightNumber: res.flight_number || undefined,
    flightDate: res.flight_date || undefined,
    flightTime: res.flight_time || undefined,
    flightTicketImage: res.flight_ticket_image || undefined,
  };
}

/** Champs propriétaire + devises d'une voiture jointe à une réservation. */
function mapCarExtras(car: any) {
  return {
    ownerType: car?.owner_type === 'third_party' ? ('third_party' as const) : ('personal' as const),
    ownerName: car?.owner_name || undefined,
    ownerPhone: car?.owner_phone || undefined,
    agencySharePerDay: car?.agency_share_per_day != null ? Number(car.agency_share_per_day) : 0,
    currencies: parseCarCurrencies(car?.currencies),
  };
}

// Mappe un forfait d'assurance de protection embarqué (avec ses items + statut).
function mapProtectionAssurance(pa: any): ProtectionAssurance | undefined {
  if (!pa) return undefined;
  return {
    id: pa.id,
    name: pa.name,
    pricePerDay: Math.round(Number(pa.price_per_day) || 0),
    isActive: pa.is_active,
    createdAt: pa.created_at,
    items: (pa.protection_assurance_item_links || [])
      .map((link: any) => ({
        linkId: link.id,
        itemId: link.item?.id || null,
        name: link.item?.item_name || '',
        status: !!link.status,
        displayOrder: link.item?.display_order ?? 0,
      }))
      .sort((x: any, y: any) => (x.displayOrder ?? 0) - (y.displayOrder ?? 0)),
  };
}

// =========================================
// RESERVATIONS SERVICE
// =========================================
export class ReservationsService {
  // ========== RESERVATIONS ==========

  /**
   * Extrait le nom de la colonne manquante d'une erreur Supabase/PostgREST.
   * Gère les deux formulations rencontrées :
   *   • PostgREST : "Could not find the 'assurance_enabled' column of 'reservations' in the schema cache"
   *   • Postgres  : `column "assurance_enabled" of relation "reservations" does not exist`
   */
  private static missingColumnFromError(error: any): string | null {
    const msg = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`;
    // PostgREST : colonne absente du cache de schéma.
    let m = msg.match(/Could not find the '([^']+)' column/i);
    if (m) return m[1];
    // Postgres : « column "x" of relation "t" does not exist ». On EXIGE le
    // « does not exist » final pour ne PAS confondre avec une violation NOT NULL
    // (« null value in column "x" … »), qui ne doit surtout pas retirer la colonne.
    m = msg.match(/column "?([a-zA-Z0-9_]+)"? of relation "?[a-zA-Z0-9_.]+"? does not exist/i);
    if (m) return m[1];
    return null;
  }

  /**
   * Insère une ligne en tolérant un schéma en retard : si une colonne du
   * payload n'existe pas encore en base (migration non appliquée), on la
   * retire et on réessaie au lieu d'échouer complètement. Les colonnes
   * ignorées sont journalisées ; une fois la migration SQL exécutée, tous les
   * champs sont de nouveau enregistrés.
   */
  private static async resilientInsert(table: string, payload: Record<string, any>): Promise<{ id: string }> {
    const row: Record<string, any> = { ...payload };
    const dropped: string[] = [];
    // Bornage : au pire on retire chaque clé une fois.
    for (let attempt = 0; attempt <= Object.keys(payload).length; attempt++) {
      const { data, error } = await supabase.from(table).insert([row]).select().single();
      if (!error) {
        if (dropped.length) {
          console.warn(`[Reservations] Colonnes ignorées à l'insertion dans ${table} (schéma en retard, exécutez la migration) : ${dropped.join(', ')}`);
        }
        return { id: data.id };
      }
      const col = this.missingColumnFromError(error);
      if (col && col in row) { delete row[col]; dropped.push(col); continue; }
      throw error;
    }
    throw new Error(`Insertion impossible dans ${table} : trop de colonnes absentes du schéma.`);
  }

  /** Insère une réservation (tolérant au schéma en retard). */
  private static async insertReservationRow(payload: Record<string, any>): Promise<{ id: string }> {
    return this.resilientInsert('reservations', payload);
  }

  /**
   * Met à jour une ligne avec la même tolérance au schéma en retard que
   * {@link resilientInsert}.
   */
  private static async resilientUpdate(table: string, id: string, payload: Record<string, any>): Promise<void> {
    const row: Record<string, any> = { ...payload };
    const dropped: string[] = [];
    for (let attempt = 0; attempt <= Object.keys(payload).length; attempt++) {
      const { error } = await supabase.from(table).update(row).eq('id', id);
      if (!error) {
        if (dropped.length) {
          console.warn(`[Reservations] Colonnes ignorées à la mise à jour de ${table} (schéma en retard) : ${dropped.join(', ')}`);
        }
        return;
      }
      const col = this.missingColumnFromError(error);
      if (col && col in row) { delete row[col]; dropped.push(col); continue; }
      throw error;
    }
    throw new Error(`Mise à jour impossible de ${table} : trop de colonnes absentes du schéma.`);
  }

  /** Met à jour une réservation (tolérant au schéma en retard). */
  private static async updateReservationRow(id: string, payload: Record<string, any>): Promise<void> {
    return this.resilientUpdate('reservations', id, payload);
  }

  static async createReservation(data: {
    clientId: string;
    carId: string;
    departureDate: string;
    departureTime: string;
    departureAgencyId: string;
    returnDate: string;
    returnTime: string;
    returnAgencyId: string;
    pricePerDay: number;
    priceWeek?: number;
    priceMonth?: number;
    totalDays: number;
    totalPrice: number;
    // TVA appliquée à la création (totalPrice est TTC, tvaAmount est le montant de TVA inclus)
    tvaApplied?: boolean;
    tvaAmount?: number;
    deposit: number;
    discountAmount?: number;
    discountType?: 'percentage' | 'fixed';
    advancePayment?: number;
    remainingPayment: number;
    notes?: string;
    status?: string;
    cautionAmountDzd?: number;
    cautionCurrency?: 'DZD' | 'EUR';
    euroRate?: number;
    assuranceEnabled?: boolean;
    assurancePercentage?: number;
    protectionAssuranceId?: string | null;
    protectionAssuranceName?: string | null;
    protectionAssurancePrice?: number | null;
    createdBy?: string;
    createdByName?: string;
    // Origine : 'agency' (créée par l'admin, défaut) ou 'website' (site public).
    source?: 'website' | 'agency';
    // Timbre fiscal (droit de timbre) appliqué au total
    timbreEnabled?: boolean;
    timbreRate?: number;
    timbreAmount?: number;
    // Entreprise rattachée (facturation société)
    entrepriseId?: string | null;
    // Devise choisie (site public). Le total reste stocké en DZD.
    currency?: string;
    currencyRate?: number;
    totalPriceCurrency?: number;
    // Code promo consommé
    promoCode?: string | null;
    promoDiscountPercentage?: number | null;
    promoDiscountAmount?: number | null;
  }): Promise<{ id: string }> {
    // L'insertion tolère un schéma en retard : une colonne absente est
    // retirée puis l'insertion est retentée (cf. insertReservationRow), ce qui
    // évite l'échec « Could not find the '…' column … in the schema cache ».
    return this.insertReservationRow({
      client_id: data.clientId,
      car_id: data.carId,
      departure_date: data.departureDate,
      departure_time: data.departureTime,
      departure_agency_id: data.departureAgencyId,
      return_date: data.returnDate,
      return_time: data.returnTime,
      return_agency_id: data.returnAgencyId,
      price_per_day: data.pricePerDay,
      price_week: data.priceWeek,
      price_month: data.priceMonth,
      total_days: data.totalDays,
      total_price: data.totalPrice,
      // TVA (colonnes tolérées si absentes du schéma)
      tva_applied: data.tvaApplied || false,
      tva_amount: data.tvaApplied ? Math.round(data.tvaAmount || 0) : 0,
      deposit: data.deposit,
      discount_amount: data.discountAmount || 0,
      discount_type: data.discountType,
      advance_payment: data.advancePayment || 0,
      remaining_payment: data.remainingPayment,
      status: data.status || 'pending',
      notes: data.notes,
      caution_amount_dzd: data.cautionAmountDzd || data.deposit,
      caution_currency: data.cautionCurrency || 'DZD',
      euro_rate: data.euroRate || 145,
      assurance_enabled: data.assuranceEnabled || false,
      assurance_percentage: data.assurancePercentage || null,
      protection_assurance_id: data.protectionAssuranceId || null,
      protection_assurance_name: data.protectionAssuranceName || null,
      protection_assurance_price: data.protectionAssurancePrice || 0,
      created_by: data.createdBy || null,
      created_by_name: data.createdByName || null,
      // Réservations créées ici = origine agence par défaut. Marquée
      // explicitement pour que le planificateur affiche « 🏢 Agence ».
      source: data.source || 'agency',
      // Timbre fiscal
      timbre_enabled: data.timbreEnabled || false,
      timbre_rate: data.timbreEnabled ? (data.timbreRate ?? null) : null,
      timbre_amount: data.timbreEnabled ? (data.timbreAmount ?? 0) : 0,
      // Entreprise (facturation société)
      entreprise_id: data.entrepriseId || null,
      // Devise choisie (le total_price reste TOUJOURS en DZD)
      currency: data.currency || 'DZD',
      currency_rate: data.currencyRate ?? 1,
      total_price_currency: data.totalPriceCurrency ?? null,
      // Code promo
      promo_code: data.promoCode || null,
      promo_discount_percentage: data.promoDiscountPercentage ?? null,
      promo_discount_amount: data.promoDiscountAmount ?? null,
    });
  }

  static async addCautionAmountDzdColumn(): Promise<void> {
    try {
      // This is a helper to ensure the column exists
      // In production, this should be run as a migration
      const { error } = await supabase.rpc('exec', {
        sql: 'ALTER TABLE reservations ADD COLUMN IF NOT EXISTS caution_amount_dzd NUMERIC'
      }).catch(() => ({ error: null })); // Silently fail if column already exists
    } catch (e) {
      // Silently fail - column might already exist
    }
  }

  static async getReservations(filters?: {
    status?: string;
    clientId?: string;
    carId?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<ReservationDetails[]> {
    let query = supabase
      .from('reservations')
      .select(`
        *,
        client:clients(*),
        car:cars(*),
        departure_agency:agencies!reservations_departure_agency_fkey(*),
        return_agency:agencies!reservations_return_agency_fkey(*),
        vehicle_inspections(
          *,
          inspection_responses(
            *,
            checklist_item:inspection_checklist_items(*)
          )
        ),
        reservation_services(*),
        payments(*),
        protection_assurance:protection_assurances!reservations_protection_assurance_fkey(
          id, name, price_per_day, is_active, created_at,
          protection_assurance_item_links(
            id, status, item:protection_assurance_items(id, item_name, display_order)
          )
        )
      `);

    if (filters?.status) {
      query = query.eq('status', filters.status);
    }
    if (filters?.clientId) {
      query = query.eq('client_id', filters.clientId);
    }
    if (filters?.carId) {
      query = query.eq('car_id', filters.carId);
    }
    if (filters?.startDate) {
      query = query.gte('departure_date', filters.startDate);
    }
    if (filters?.endDate) {
      query = query.lte('return_date', filters.endDate);
    }

    // Masque les réservations mises à la corbeille (suppression réversible).
    query = query.is('deleted_at', null);

    let { data, error } = await query.order('created_at', { ascending: false });

    // Compatibilité : si la colonne `deleted_at` n'existe pas encore (migration
    // non appliquée), on relance la requête sans ce filtre pour ne rien casser.
    if (error && /deleted_at/i.test(error.message || '')) {
      console.warn('⚠️ Column deleted_at missing — run migration 20260727. Falling back.');
      let fallback = supabase
        .from('reservations')
        .select(`
          *,
          client:clients(*),
          car:cars(*),
          departure_agency:agencies!reservations_departure_agency_fkey(*),
          return_agency:agencies!reservations_return_agency_fkey(*),
          vehicle_inspections(
            *,
            inspection_responses(
              *,
              checklist_item:inspection_checklist_items(*)
            )
          ),
          reservation_services(*),
          payments(*),
          protection_assurance:protection_assurances!reservations_protection_assurance_fkey(
            id, name, price_per_day, is_active, created_at,
            protection_assurance_item_links(
              id, status, item:protection_assurance_items(id, item_name, display_order)
            )
          )
        `);
      if (filters?.status) fallback = fallback.eq('status', filters.status);
      if (filters?.clientId) fallback = fallback.eq('client_id', filters.clientId);
      if (filters?.carId) fallback = fallback.eq('car_id', filters.carId);
      if (filters?.startDate) fallback = fallback.gte('departure_date', filters.startDate);
      if (filters?.endDate) fallback = fallback.lte('return_date', filters.endDate);
      ({ data, error } = await fallback.order('created_at', { ascending: false }));
    }

    if (error) {
      console.error('Error fetching reservations:', error);
      throw error;
    }

    // Debug: Log raw data to check if creator fields exist
    if (data && data.length > 0) {
      console.log('📦 Raw reservation data from DB (first item):', {
        id: data[0].id,
        created_by: data[0].created_by,
        created_by_name: data[0].created_by_name,
        allKeys: Object.keys(data[0])
      });
    }

    return (data || []).map(res => ({
      id: res.id,
      clientId: res.client_id,
      departure_agency_id: res.departure_agency_id,
      return_agency_id: res.return_agency_id,
      client: res.client ? {
        id: res.client.id,
        firstName: res.client.first_name || res.client.firstName,
        lastName: res.client.last_name || res.client.lastName,
        phone: res.client.phone,
        email: res.client.email,
        dateOfBirth: res.client.date_of_birth || res.client.dateOfBirth,
        placeOfBirth: res.client.place_of_birth || res.client.placeOfBirth,
        profilePhoto: res.client.profile_photo || res.client.profilePhoto,
        wilaya: res.client.wilaya,
        completeAddress: res.client.complete_address || res.client.completeAddress,
        idCardNumber: res.client.id_card_number || res.client.idCardNumber,
        licenseNumber: res.client.license_number || res.client.licenseNumber,
        licenseExpirationDate: res.client.license_expiration_date || res.client.licenseExpirationDate,
        licenseDeliveryDate: res.client.license_delivery_date || res.client.licenseDeliveryDate,
        licenseDeliveryPlace: res.client.license_delivery_place || res.client.licenseDeliveryPlace,
        documentType: res.client.document_type || res.client.documentType,
        documentNumber: res.client.document_number || res.client.documentNumber,
        documentDeliveryDate: res.client.document_delivery_date || res.client.documentDeliveryDate,
        documentExpirationDate: res.client.document_expiration_date || res.client.documentExpirationDate,
        documentDeliveryAddress: res.client.document_delivery_address || res.client.documentDeliveryAddress,
        createdAt: res.client.created_at,
      } : null,
      carId: res.car_id,
      car: res.car ? {
        id: res.car.id,
        brand: res.car.brand,
        model: res.car.model,
        registration: res.car.plate_number || res.car.registration,
        year: res.car.year,
        color: res.car.color,
        energy: res.car.energy,
        transmission: res.car.transmission,
        seats: res.car.seats,
        doors: res.car.doors,
        priceDay: res.car.price_per_day,
        priceWeek: normalizePerDayRate(res.car.price_week, res.car.price_per_day, 7),
        priceMonth: normalizePerDayRate(res.car.price_month, res.car.price_per_day, 30),
        deposit: res.car.deposit,
        images: res.car.image_url ? [res.car.image_url] : [],
        mileage: res.car.mileage,
        vin: res.car.vin,
        ...mapCarExtras(res.car),
      } : null,
      step1: {
        carId: res.car_id,
        departureDate: res.departure_date,
        departureTime: res.departure_time,
        departureAgency: res.departure_agency_id,
        returnDate: res.return_date,
        returnTime: res.return_time,
        returnAgency: res.return_agency_id,
        differentReturnAgency: res.departure_agency_id !== res.return_agency_id,
      },
      step2: {
        firstName: res.client?.first_name || res.client?.firstName || '',
        lastName: res.client?.last_name || res.client?.lastName || '',
        phone: res.client?.phone || '',
        email: res.client?.email || '',
        dateOfBirth: res.client?.dateOfBirth,
        placeOfBirth: res.client?.placeOfBirth,
        licenseNumber: res.client?.licenseNumber || '',
        licenseExpiration: res.client?.licenseExpirationDate,
        licenseDelivery: res.client?.licenseDeliveryDate,
        licenseDeliveryPlace: res.client?.licenseDeliveryPlace,
        additionalDocType: res.client?.documentType === 'none' ? undefined : (res.client?.documentType as any),
        additionalDocNumber: res.client?.documentNumber,
        additionalDocDelivery: res.client?.documentDeliveryDate,
        additionalDocExpiration: res.client?.documentExpirationDate,
        additionalDocDeliveryAddress: res.client?.documentDeliveryAddress,
        wilaya: res.client?.wilaya || '',
        completeAddress: res.client?.completeAddress,
        scannedDocuments: res.client?.scannedDocuments,
        photo: res.client?.profilePhoto,
      },
      totalDays: res.total_days,
      totalPrice: res.total_price,
      deposit: res.deposit,
      discountAmount: res.discount_amount || 0,
      discountType: res.discount_type,
      advancePayment: res.advance_payment || 0,
      remainingPayment: res.remaining_payment,
      tvaApplied: res.tva_applied || false,
      tvaAmount: Number(res.tva_amount) || 0,
      additionalFees: res.additional_fees || 0,
      status: res.status,
      notes: res.notes,
      conditions: res.conditions_text,
      createdAt: res.created_at,
      activatedAt: res.activated_at,
      completedAt: res.completed_at,
      // Caution and Assurance fields
      cautionAmountDzd: res.caution_amount_dzd || res.deposit,
      cautionCurrency: res.caution_currency || 'DZD',
      euroRate: res.euro_rate || 145,
      assuranceEnabled: res.assurance_enabled || false,
      assurancePercentage: res.assurance_percentage,
      // Forfait d'assurance de protection sélectionné
      protectionAssuranceId: res.protection_assurance_id || undefined,
      protectionAssuranceName: res.protection_assurance_name || undefined,
      protectionAssurancePrice: res.protection_assurance_price != null ? Number(res.protection_assurance_price) : undefined,
      protectionAssurance: mapProtectionAssurance(res.protection_assurance),
      departureInspection: (() => {
        const departureInspections = res.vehicle_inspections?.filter((i: any) => i.type === 'departure') || [];
        if (departureInspections.length === 0) return undefined;
        const latest = departureInspections.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
        return {
          id: latest.id,
          reservationId: latest.reservation_id,
          type: latest.type,
          mileage: latest.mileage,
          fuelLevel: latest.fuel_level,
          location: res.departure_agency?.name || latest.agency_id || '',
          date: latest.date,
          time: latest.time,
          interiorPhotos: latest.interior_photo ? [latest.interior_photo] : [],
          exteriorPhotos: [
            latest.exterior_front_photo,
            latest.exterior_rear_photo,
            ...(latest.other_photos || []),
          ].filter(Boolean),
          inspectionItems: (latest.inspection_responses || []).map((resp: any) => ({
            id: resp.checklist_item?.id || resp.checklist_item_id,
            responseId: resp.id,
            name: resp.checklist_item?.item_name || '',
            checked: resp.status,
            category: resp.checklist_item?.category === 'securite' ? 'security' :
                     resp.checklist_item?.category === 'equipements' ? 'equipment' :
                     resp.checklist_item?.category === 'confort' ? 'comfort' : 'cleanliness'
          })),
          notes: latest.notes,
          createdAt: latest.created_at,
          signature: latest.client_signature
        };
      })(),
      returnInspection: (() => {
        const returnInspections = res.vehicle_inspections?.filter((i: any) => i.type === 'return') || [];
        if (returnInspections.length === 0) return undefined;
        const latest = returnInspections.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
        return {
          id: latest.id,
          reservationId: latest.reservation_id,
          type: latest.type,
          mileage: latest.mileage,
          fuelLevel: latest.fuel_level,
          location: res.return_agency?.name || latest.agency_id || '',
          date: latest.date,
          time: latest.time,
          interiorPhotos: latest.interior_photo ? [latest.interior_photo] : [],
          exteriorPhotos: [
            latest.exterior_front_photo,
            latest.exterior_rear_photo,
            ...(latest.other_photos || []),
          ].filter(Boolean),
          inspectionItems: (latest.inspection_responses || []).map((resp: any) => ({
            id: resp.checklist_item?.id || resp.checklist_item_id,
            responseId: resp.id,
            name: resp.checklist_item?.item_name || '',
            checked: resp.status,
            category: resp.checklist_item?.category === 'securite' ? 'security' :
                     resp.checklist_item?.category === 'equipements' ? 'equipment' :
                     resp.checklist_item?.category === 'confort' ? 'comfort' : 'cleanliness'
          })),
          notes: latest.notes,
          createdAt: latest.created_at,
          signature: latest.client_signature
        };
      })(),
      additionalServices: res.reservation_services || [],
      payments: res.payments || [],
      excessMileage: res.excess_mileage,
      missingFuel: res.missing_fuel,
      createdBy: res.created_by,
      createdByName: res.created_by_name,
      // Origine : 'website' (site public) ou 'agency' (admin, défaut).
      // Colonne ajoutée par la migration 20260708_reservation_source.sql ;
      // absente = ancienne base → traitée comme 'agency'.
      source: (res.source === 'website' ? 'website' : 'agency') as 'website' | 'agency',
      ...mapReservationExtras(res),
    })).map(mapped => {
      console.log('✅ Mapped reservation:', {
        id: mapped.id,
        createdBy: mapped.createdBy,
        createdByName: mapped.createdByName
      });
      return mapped;
    });
  }

  static async getReservationById(id: string): Promise<ReservationDetails> {
    const { data, error } = await supabase
      .from('reservations')
      .select(`
        *,
        client:clients(*),
        car:cars(*),
        departure_agency:agencies!reservations_departure_agency_fkey(*),
        return_agency:agencies!reservations_return_agency_fkey(*),
        vehicle_inspections(
          *,
          inspection_responses(
            *,
            checklist_item:inspection_checklist_items(*)
          )
        ),
        reservation_services(*),
        payments(*),
        protection_assurance:protection_assurances!reservations_protection_assurance_fkey(
          id, name, price_per_day, is_active, created_at,
          protection_assurance_item_links(
            id, status, item:protection_assurance_items(id, item_name, display_order)
          )
        )
      `)
      .eq('id', id)
      .single();

    if (error) throw error;

    return {
      id: data.id,
      clientId: data.client_id,
      client: data.client ? {
        id: data.client.id,
        firstName: data.client.first_name || data.client.firstName,
        lastName: data.client.last_name || data.client.lastName,
        phone: data.client.phone,
        email: data.client.email,
        profilePhoto: data.client.profile_photo || data.client.profilePhoto,
        dateOfBirth: data.client.date_of_birth || data.client.dateOfBirth,
        placeOfBirth: data.client.place_of_birth || data.client.placeOfBirth,
        wilaya: data.client.wilaya,
        completeAddress: data.client.complete_address || data.client.completeAddress,
        idCardNumber: data.client.id_card_number || data.client.idCardNumber,
        licenseNumber: data.client.license_number || data.client.licenseNumber,
        licenseExpirationDate: data.client.license_expiration_date || data.client.licenseExpirationDate,
        licenseDeliveryDate: data.client.license_delivery_date || data.client.licenseDeliveryDate,
        licenseDeliveryPlace: data.client.license_delivery_place || data.client.licenseDeliveryPlace,
        documentType: data.client.document_type || data.client.documentType,
        documentNumber: data.client.document_number || data.client.documentNumber,
        documentDeliveryDate: data.client.document_delivery_date || data.client.documentDeliveryDate,
        documentExpirationDate: data.client.document_expiration_date || data.client.documentExpirationDate,
        documentDeliveryAddress: data.client.document_delivery_address || data.client.documentDeliveryAddress,
        createdAt: data.client.created_at,
      } : null,
      carId: data.car_id,
      car: data.car ? {
        id: data.car.id,
        brand: data.car.brand,
        model: data.car.model,
        registration: data.car.plate_number || data.car.registration,
        year: data.car.year,
        color: data.car.color,
        energy: data.car.energy,
        transmission: data.car.transmission,
        seats: data.car.seats,
        doors: data.car.doors,
        priceDay: data.car.price_per_day,
        priceWeek: normalizePerDayRate(data.car.price_week, data.car.price_per_day, 7),
        priceMonth: normalizePerDayRate(data.car.price_month, data.car.price_per_day, 30),
        deposit: data.car.deposit,
        images: data.car.image_url ? [data.car.image_url] : [],
        mileage: data.car.mileage,
        vin: data.car.vin,
        ...mapCarExtras(data.car),
      } : null,
      step1: {
        carId: data.car_id,
        departureDate: data.departure_date,
        departureTime: data.departure_time,
        departureAgency: data.departure_agency_id,
        returnDate: data.return_date,
        returnTime: data.return_time,
        returnAgency: data.return_agency_id,
        differentReturnAgency: data.departure_agency_id !== data.return_agency_id,
      },
      step2: {
        firstName: data.client?.first_name || data.client?.firstName || '',
        lastName: data.client?.last_name || data.client?.lastName || '',
        phone: data.client?.phone || '',
        email: data.client?.email || '',
        dateOfBirth: data.client?.date_of_birth || data.client?.dateOfBirth,
        placeOfBirth: data.client?.place_of_birth || data.client?.placeOfBirth,
        licenseNumber: data.client?.license_number || data.client?.licenseNumber || '',
        licenseExpiration: data.client?.license_expiration_date || data.client?.licenseExpirationDate,
        licenseDelivery: data.client?.license_delivery_date || data.client?.licenseDeliveryDate,
        licenseDeliveryPlace: data.client?.license_delivery_place || data.client?.licenseDeliveryPlace,
        additionalDocType: (data.client?.document_type || data.client?.documentType) === 'none' ? undefined : (data.client?.document_type || data.client?.documentType),
        additionalDocNumber: data.client?.document_number || data.client?.additionalDocNumber,
        additionalDocDelivery: data.client?.document_delivery_date || data.client?.additionalDocDelivery,
        additionalDocExpiration: data.client?.document_expiration_date || data.client?.additionalDocExpiration,
        additionalDocDeliveryAddress: data.client?.document_delivery_address || data.client?.additionalDocDeliveryAddress,
        wilaya: data.client?.wilaya || '',
        completeAddress: data.client?.complete_address || data.client?.completeAddress,
        scannedDocuments: data.client?.scanned_documents || data.client?.scannedDocuments,
        photo: data.client?.profile_photo || data.client?.profilePhoto,
      },
      additionalServices: data.reservation_services || [],
      payments: data.payments || [],
      excessMileage: data.excess_mileage,
      missingFuel: data.missing_fuel,
      additionalFees: data.additional_fees || 0,
      tvaApplied: data.tva_applied || false,
      tvaAmount: Number(data.tva_amount) || 0,
      deposit: data.deposit,
      totalDays: data.total_days,
      totalPrice: data.total_price,
      discountAmount: data.discount_amount || 0,
      discountType: data.discount_type,
      advancePayment: data.advance_payment || 0,
      remainingPayment: data.remaining_payment,
      status: data.status,
      createdAt: data.created_at,
      activatedAt: data.activated_at,
      completedAt: data.completed_at,
      notes: data.notes,
      conditions: data.conditions_text,
      assuranceEnabled: data.assurance_enabled || false,
      assurancePercentage: data.assurance_percentage,
      protectionAssuranceId: data.protection_assurance_id || undefined,
      protectionAssuranceName: data.protection_assurance_name || undefined,
      protectionAssurancePrice: data.protection_assurance_price != null ? Number(data.protection_assurance_price) : undefined,
      protectionAssurance: mapProtectionAssurance(data.protection_assurance),
      departureInspection: (() => {
        // Get latest departure inspection (most recent by created_at)
        const departureInspections = data.vehicle_inspections?.filter((i: any) => i.type === 'departure') || [];
        if (departureInspections.length === 0) return undefined;
        const latest = departureInspections.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
        return {
          id: latest.id,
          reservationId: latest.reservation_id,
          type: latest.type,
          mileage: latest.mileage,
          fuelLevel: latest.fuel_level,
          location: latest.agency_id || '',
          date: latest.date,
          time: latest.time,
          interiorPhotos: latest.interior_photo ? [latest.interior_photo] : [],
          exteriorPhotos: [
            latest.exterior_front_photo,
            latest.exterior_rear_photo,
            ...(latest.other_photos || []),
          ].filter(Boolean),
          inspectionItems: (latest.inspection_responses || []).map((resp: any) => ({
            id: resp.checklist_item?.id || resp.checklist_item_id,
            responseId: resp.id,
            name: resp.checklist_item?.item_name || '',
            checked: resp.status,
            category: resp.checklist_item?.category === 'securite' ? 'security' :
                     resp.checklist_item?.category === 'equipements' ? 'equipment' :
                     resp.checklist_item?.category === 'confort' ? 'comfort' : 'cleanliness'
          })),
          notes: latest.notes,
          createdAt: latest.created_at,
          signature: latest.client_signature
        };
      })(),
      returnInspection: (() => {
        // Get latest return inspection (most recent by created_at)
        const returnInspections = data.vehicle_inspections?.filter((i: any) => i.type === 'return') || [];
        if (returnInspections.length === 0) return undefined;
        const latest = returnInspections.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
        return {
          id: latest.id,
          reservationId: latest.reservation_id,
          type: latest.type,
          mileage: latest.mileage,
          fuelLevel: latest.fuel_level,
          location: latest.agency_id || '',
          date: latest.date,
          time: latest.time,
          interiorPhotos: latest.interior_photo ? [latest.interior_photo] : [],
          exteriorPhotos: [
            latest.exterior_front_photo,
            latest.exterior_rear_photo,
            ...(latest.other_photos || []),
          ].filter(Boolean),
          inspectionItems: (latest.inspection_responses || []).map((resp: any) => ({
            id: resp.checklist_item?.id || resp.checklist_item_id,
            responseId: resp.id,
            name: resp.checklist_item?.item_name || '',
            checked: resp.status,
            category: resp.checklist_item?.category === 'securite' ? 'security' :
                     resp.checklist_item?.category === 'equipements' ? 'equipment' :
                     resp.checklist_item?.category === 'confort' ? 'comfort' : 'cleanliness'
          })),
          notes: latest.notes,
          createdAt: latest.created_at,
          signature: latest.client_signature
        };
      })(),
      createdBy: data.created_by,
      createdByName: data.created_by_name,
      source: (data.source === 'website' ? 'website' : 'agency') as 'website' | 'agency',
      ...mapReservationExtras(data),
    };
  }

  static async updateReservation(id: string, updates: Partial<{
    carId: string;
    clientId: string;
    departureDate: string;
    returnDate: string;
    departureTime: string;
    returnTime: string;
    totalDays: number;
    status: string;
    discountAmount: number;
    discountType: string;
    advancePayment: number;
    remainingPayment: number;
    notes: string;
    conditionsText?: string;
    tvaApplied: boolean;
    tvaAmount: number;
    additionalFees: number;
    totalPrice: number;
    deposit: number;
    activatedAt?: string;
    completedAt?: string;
    cautionAmountDzd: number;
    cautionCurrency: 'DZD' | 'EUR';
    euroRate: number;
    assuranceEnabled: boolean;
    assurancePercentage: number;
    protectionAssuranceId: string | null;
    protectionAssuranceName: string | null;
    protectionAssurancePrice: number | null;
    timbreEnabled: boolean;
    timbreRate: number | null;
    timbreAmount: number;
    entrepriseId: string | null;
    currency: string;
    currencyRate: number;
    totalPriceCurrency: number | null;
    promoCode: string | null;
    promoDiscountPercentage: number | null;
    promoDiscountAmount: number | null;
  }>): Promise<void> {
    const updateData: any = {};

    // Only include fields that are actually provided
    // Booking details
    if (updates.carId !== undefined) updateData.car_id = updates.carId;
    if (updates.clientId !== undefined) updateData.client_id = updates.clientId;
    if (updates.departureDate !== undefined) updateData.departure_date = updates.departureDate;
    if (updates.returnDate !== undefined) updateData.return_date = updates.returnDate;
    if (updates.departureTime !== undefined) updateData.departure_time = updates.departureTime;
    if (updates.returnTime !== undefined) updateData.return_time = updates.returnTime;
    if (updates.totalDays !== undefined) updateData.total_days = updates.totalDays;
    
    // Status & Financial fields
    if (updates.status !== undefined) updateData.status = updates.status;
    if (updates.discountAmount !== undefined) updateData.discount_amount = updates.discountAmount;
    if (updates.discountType !== undefined) updateData.discount_type = updates.discountType;
    if (updates.advancePayment !== undefined) updateData.advance_payment = updates.advancePayment;
    if (updates.remainingPayment !== undefined) updateData.remaining_payment = updates.remainingPayment;
    if (updates.notes !== undefined) updateData.notes = updates.notes;
    if (updates.conditionsText !== undefined) updateData.conditions_text = updates.conditionsText;
    if (updates.tvaApplied !== undefined) updateData.tva_applied = updates.tvaApplied;
    if (updates.tvaAmount !== undefined) updateData.tva_amount = updates.tvaAmount;
    if (updates.additionalFees !== undefined) updateData.additional_fees = updates.additionalFees;
    if (updates.totalPrice !== undefined) updateData.total_price = updates.totalPrice;
    if (updates.deposit !== undefined) updateData.deposit = updates.deposit;
    if (updates.activatedAt !== undefined) updateData.activated_at = updates.activatedAt;
    if (updates.completedAt !== undefined) updateData.completed_at = updates.completedAt;
    // Caution and Assurance fields
    if (updates.cautionAmountDzd !== undefined) updateData.caution_amount_dzd = updates.cautionAmountDzd;
    if (updates.cautionCurrency !== undefined) updateData.caution_currency = updates.cautionCurrency;
    if (updates.euroRate !== undefined) updateData.euro_rate = updates.euroRate;
    if (updates.assuranceEnabled !== undefined) updateData.assurance_enabled = updates.assuranceEnabled;
    if (updates.assurancePercentage !== undefined) updateData.assurance_percentage = updates.assurancePercentage;
    if (updates.protectionAssuranceId !== undefined) updateData.protection_assurance_id = updates.protectionAssuranceId;
    if (updates.protectionAssuranceName !== undefined) updateData.protection_assurance_name = updates.protectionAssuranceName;
    if (updates.protectionAssurancePrice !== undefined) updateData.protection_assurance_price = updates.protectionAssurancePrice;
    // Timbre fiscal / entreprise / devise / code promo
    if (updates.timbreEnabled !== undefined) updateData.timbre_enabled = updates.timbreEnabled;
    if (updates.timbreRate !== undefined) updateData.timbre_rate = updates.timbreRate;
    if (updates.timbreAmount !== undefined) updateData.timbre_amount = updates.timbreAmount;
    if (updates.entrepriseId !== undefined) updateData.entreprise_id = updates.entrepriseId;
    if (updates.currency !== undefined) updateData.currency = updates.currency;
    if (updates.currencyRate !== undefined) updateData.currency_rate = updates.currencyRate;
    if (updates.totalPriceCurrency !== undefined) updateData.total_price_currency = updates.totalPriceCurrency;
    if (updates.promoCode !== undefined) updateData.promo_code = updates.promoCode;
    if (updates.promoDiscountPercentage !== undefined) updateData.promo_discount_percentage = updates.promoDiscountPercentage;
    if (updates.promoDiscountAmount !== undefined) updateData.promo_discount_amount = updates.promoDiscountAmount;

    // Tolérant au schéma en retard : toute colonne absente (caution_amount_dzd,
    // conditions_text, tva_amount, assurance_*…) est retirée puis la mise à
    // jour est retentée, au lieu d'échouer sur la première colonne manquante.
    await this.updateReservationRow(id, updateData);
  }

  static async activateReservation(id: string): Promise<void> {
    const { error } = await supabase
      .from('reservations')
      .update({
        status: 'active',
        activated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) throw error;
  }

  static async activateReservationWithInspection(data: {
    reservationId: string;
    carId: string;
    mileage: number;
    fuelLevel: 'full' | 'half' | 'quarter' | 'eighth' | 'empty';
    location: string;
    notes?: string;
    signatureDataUrl?: string;
    departurePhotos?: string[];
    inspectionItems: any[];
    departureAgencyId?: string;
  }): Promise<void> {
    // First activate the reservation
    await this.activateReservation(data.reservationId);

    // Check if departure inspection already exists for this reservation
    try {
      const { data: existingInspection, error } = await supabase
        .from('vehicle_inspections')
        .select('id')
        .eq('reservation_id', data.reservationId)
        .eq('type', 'departure')
        .single();

      if (existingInspection) {
        // Inspection already exists, skip creation to avoid 409 conflict
        console.log('Departure inspection already exists for this reservation');
        return;
      }
    } catch (e) {
      // No existing inspection, continue with creation
      console.log('No existing departure inspection, creating new one');
    }

    // Upload signature if provided
    let signatureUrl = '';
    if (data.signatureDataUrl) {
      const response = await fetch(data.signatureDataUrl);
      const blob = await response.blob();
      const file = new File([blob], `signature-departure-${data.reservationId}-${Date.now()}.png`, { type: 'image/png' });
      signatureUrl = await this.uploadSignature(file, data.reservationId);
    }

    // Upload departure photos if provided
    let photoUrls: string[] = [];
    if (data.departurePhotos && data.departurePhotos.length > 0) {
      for (let i = 0; i < data.departurePhotos.length; i++) {
        const photoDataUrl = data.departurePhotos[i];
        const response = await fetch(photoDataUrl);
        const blob = await response.blob();
        const file = new File([blob], `departure-photo-${data.reservationId}-${i}-${Date.now()}.jpg`, { type: 'image/jpeg' });
        // Correction : la méthode s'appelle uploadInspectionPhoto et attend un
        // type de photo valide (l'ancien appel uploadInspectionImage(…, 'departure')
        // n'existait pas → l'activation avec photos plantait).
        const photoType = i === 0 ? 'exterior-front' : i === 1 ? 'interior' : 'other';
        const url = await this.uploadInspectionPhoto(file, data.reservationId, photoType);
        photoUrls.push(url);
      }
    }

    // Update car mileage and fuel level
    await supabase
      .from('cars')
      .update({
        mileage: data.mileage,
        energy: data.fuelLevel === 'full' ? 'Plein' : 
                data.fuelLevel === 'half' ? '1/2' :
                data.fuelLevel === 'quarter' ? '1/4' :
                data.fuelLevel === 'eighth' ? '1/8' : 'Vide'
      })
      .eq('id', data.carId);

    // Use agency ID from reservation, fall back to location if not provided
    const agencyId = data.departureAgencyId || data.location || 'default-agency';

    await this.createInspection({
      reservationId: data.reservationId,
      type: 'departure',
      mileage: data.mileage,
      fuelLevel: data.fuelLevel,
      agencyId: agencyId,
      date: new Date().toLocaleDateString(),
      time: new Date().toLocaleTimeString(),
      notes: data.notes,
      exteriorFrontPhotoUrl: photoUrls.length > 0 ? photoUrls[0] : undefined,
      interiorPhotoUrl: photoUrls.length > 1 ? photoUrls[1] : undefined,
      otherPhotosUrls: photoUrls.length > 2 ? photoUrls.slice(2) : [],
      clientSignatureUrl: signatureUrl,
    });

    // Save inspection items if provided
    if (data.inspectionItems && data.inspectionItems.length > 0) {
      const { data: inspection } = await supabase
        .from('vehicle_inspections')
        .select('id')
        .eq('reservation_id', data.reservationId)
        .eq('type', 'departure')
        .single();

      if (inspection) {
        const responses = data.inspectionItems.map((item: any) => ({
          inspection_id: inspection.id,
          checklist_item_id: item.id,
          status: !!item.checked,
          note: item.note || null
        }));
        await supabase.from('inspection_responses').insert(responses);
      }
    }
  }

  static async completeReservationWithInspection(data: {
    reservationId: string;
    carId: string;
    returnMileage: number;
    returnFuelLevel: 'full' | 'half' | 'quarter' | 'eighth' | 'empty';
    returnLocation: string;
    excessMileage?: number;
    missingFuel?: number;
    signatureDataUrl?: string;
    notes?: string;
    inspectionItems: any[];
    returnAgencyId?: string;
    /** Montant encaissé lors de la clôture (0 si le client ne paie rien). */
    paymentNow?: number;
    paymentMethod?: 'cash' | 'card' | 'transfer' | 'check';
    paymentNote?: string;
    /** Total dû après ajout des frais supplémentaires (DZD). */
    finalTotal?: number;
    /** Cumul déjà payé APRÈS l'encaissement de clôture. */
    totalPaid?: number;
    /** Reste dû après l'encaissement de clôture. */
    remaining?: number;
    /** Supprimer définitivement les photos d'inspection (défaut : true). */
    purgeInspectionPhotos?: boolean;
  }): Promise<void> {
    try {
      console.log('📋 Starting completion process for reservation:', data.reservationId);

      // Validate inputs
      if (!data.reservationId || !data.carId || data.returnMileage === undefined) {
        throw new Error('Missing required fields: reservationId, carId, or returnMileage');
      }

      console.log('✅ Inputs validated');

      // Upload signature if provided
      let signatureUrl = '';
      if (data.signatureDataUrl) {
        try {
          console.log('📸 Uploading signature...');
          const response = await fetch(data.signatureDataUrl);
          const blob = await response.blob();
          const file = new File([blob], `signature-return-${data.reservationId}-${Date.now()}.png`, { type: 'image/png' });
          signatureUrl = await this.uploadSignature(file, data.reservationId);
          console.log('✅ Signature uploaded');
        } catch (err) {
          console.warn('⚠️ Signature upload failed (non-blocking):', err);
        }
      }

      // Create the return inspection
      console.log('🔍 Creating return inspection...');
      const now = new Date();
      // Format date as YYYY-MM-DD (PostgreSQL expects this format, not DD/MM/YYYY)
      const dateString = now.toISOString().split('T')[0];
      // Format time as HH:MM:SS
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      const seconds = String(now.getSeconds()).padStart(2, '0');
      const timeString = `${hours}:${minutes}:${seconds}`;
      
      const inspectionData = {
        reservationId: data.reservationId,
        type: 'return' as const,
        mileage: data.returnMileage,
        fuelLevel: data.returnFuelLevel,
        agencyId: data.returnAgencyId || data.returnLocation,
        date: dateString,
        time: timeString,
        notes: data.notes,
        clientSignatureUrl: signatureUrl,
      };

      const { id: inspectionId } = await this.createInspection(inspectionData);
      console.log('✅ Return inspection created:', inspectionId);

      // Save inspection responses (checklist items) for return inspection
      if (data.inspectionItems && data.inspectionItems.length > 0) {
        try {
          console.log('📝 Saving inspection responses...');
          const responses = data.inspectionItems.map((item: any) => ({
            inspection_id: inspectionId,
            checklist_item_id: item.id,
            status: !!item.checked,
            note: item.note || null
          }));
          // Use upsert to avoid duplicates
          const { DatabaseService } = await import('./DatabaseService');
          await DatabaseService.upsertInspectionResponses(responses);
          console.log('✅ Inspection responses saved');
        } catch (err) {
          console.warn('⚠️ Failed to save inspection responses (non-blocking):', err);
        }
      }

      // Update the car's mileage
      console.log('🚗 Updating car mileage...');
      const { error: carError } = await supabase
        .from('cars')
        .update({ mileage: data.returnMileage })
        .eq('id', data.carId);

      if (carError) {
        console.error('❌ Car update failed:', carError);
        throw new Error(`Failed to update car mileage: ${carError.message}`);
      }
      console.log('✅ Car mileage updated');

      // Update reservation with completion data
      console.log('📋 Updating reservation status to completed...');
      const updateData: any = {
        status: 'completed',
        completed_at: new Date().toISOString(),
      };

      if (data.excessMileage !== undefined) updateData.excess_mileage = data.excessMileage;
      if (data.missingFuel !== undefined) updateData.missing_fuel = data.missingFuel;
      if (data.notes) updateData.notes = data.notes;

      // Frais supplémentaires + nouveau total dû
      const additionalFees = (data.excessMileage || 0) + (data.missingFuel || 0);
      updateData.additional_fees = additionalFees;
      if (data.finalTotal !== undefined) updateData.total_price = Math.round(data.finalTotal);
      if (data.totalPaid !== undefined) updateData.advance_payment = Math.round(data.totalPaid);
      if (data.remaining !== undefined) {
        updateData.remaining_payment = Math.max(0, Math.round(data.remaining));
        // Statut de dette : soldé ou non
        updateData.payment_status = Math.round(data.remaining) <= 0 ? 'paid' : 'partial';
      }

      console.log('Update data:', updateData);

      // Encaissement de clôture : enregistré comme un paiement à part entière
      if (data.paymentNow && data.paymentNow > 0) {
        try {
          await this.addPayment({
            reservationId: data.reservationId,
            amount: Math.round(data.paymentNow),
            method: data.paymentMethod || 'cash',
            note: data.paymentNote || 'Paiement à la clôture de la location',
          });
          console.log('✅ Closing payment recorded:', data.paymentNow);
        } catch (err) {
          console.error('❌ Closing payment failed:', err);
          throw err;
        }
      }

      // Tolérant au schéma en retard (payment_status, additional_fees…) :
      // toute colonne absente est retirée puis la mise à jour est retentée.
      try {
        await this.updateReservationRow(data.reservationId, updateData);
      } catch (error: any) {
        console.error('❌ Reservation update failed:', error);
        throw new Error(`Failed to complete reservation: ${error?.message || error}`);
      }

      // Purge DÉFINITIVE des photos d'inspection de cette réservation
      // (fichiers du bucket + colonnes en base). Non bloquant : la location
      // est déjà clôturée si le nettoyage échoue.
      if (data.purgeInspectionPhotos !== false) {
        try {
          const { DatabaseService } = await import('./DatabaseService');
          const { removedFiles } = await DatabaseService.purgeInspectionImages(data.reservationId);
          console.log(`🗑️ Inspection photos purged (${removedFiles} file(s))`);
        } catch (err) {
          console.warn('⚠️ Inspection photo purge failed (non-blocking):', err);
        }
      }

      console.log('✅ Reservation completion successful');
    } catch (error: any) {
      console.error('❌ Error in completeReservationWithInspection:', error);
      console.error('Full error object:', JSON.stringify(error, null, 2));
      throw error;
    }
  }

  static async cancelReservation(id: string): Promise<void> {
    // First, get the reservation to find the car ID
    const { data: reservation, error: fetchError } = await supabase
      .from('reservations')
      .select('car_id')
      .eq('id', id)
      .single();

    if (fetchError) throw fetchError;

    // Update reservation status to cancelled
    const { error } = await supabase
      .from('reservations')
      .update({ status: 'cancelled' })
      .eq('id', id);

    if (error) throw error;

    // With period-based availability, we no longer need to update car status globally
    // The car status is no longer used for availability checks - only date overlaps matter
  }

  /**
   * Suppression RÉVERSIBLE : la réservation n'est pas effacée mais placée dans
   * la corbeille (`deleted_at`). Elle disparaît de l'application et reste
   * restaurable / supprimable définitivement depuis Paramètres → Sauvegarde.
   */
  static async deleteReservation(id: string): Promise<void> {
    const { error } = await supabase
      .from('reservations')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id);

    if (error) {
      if (/deleted_at/i.test(error.message || '')) {
        throw new Error(
          "La corbeille des réservations n'est pas encore activée. Exécutez la migration " +
          "20260727_reservation_soft_delete.sql dans Supabase (ajout de la colonne deleted_at)."
        );
      }
      throw error;
    }
  }

  /** Liste des réservations mises à la corbeille (les plus récentes d'abord). */
  static async getDeletedReservations(): Promise<Array<{
    id: string;
    clientName: string;
    carLabel: string;
    departureDate: string;
    returnDate: string;
    status: string;
    totalPrice: number;
    deletedAt: string | null;
    createdAt: string;
  }>> {
    const { data, error } = await supabase
      .from('reservations')
      .select(`
        id, status, total_price, departure_date, return_date, created_at, deleted_at,
        client:clients(first_name, last_name),
        car:cars(brand, model, plate_number)
      `)
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false });

    if (error) {
      if (/deleted_at/i.test(error.message || '')) return [];
      throw error;
    }

    return (data || []).map((r: any) => {
      const first = r.client?.first_name || r.client?.firstName || '';
      const last = r.client?.last_name || r.client?.lastName || '';
      const carLabel = r.car
        ? `${r.car.brand || ''} ${r.car.model || ''}`.trim() + (r.car.plate_number ? ` · ${r.car.plate_number}` : '')
        : '—';
      return {
        id: r.id,
        clientName: `${first} ${last}`.trim() || '—',
        carLabel: carLabel || '—',
        departureDate: r.departure_date || '',
        returnDate: r.return_date || '',
        status: r.status,
        totalPrice: Number(r.total_price) || 0,
        deletedAt: r.deleted_at,
        createdAt: r.created_at,
      };
    });
  }

  /** Restaure une réservation depuis la corbeille. */
  static async restoreReservation(id: string): Promise<void> {
    const { error } = await supabase
      .from('reservations')
      .update({ deleted_at: null })
      .eq('id', id);
    if (error) throw error;
  }

  /**
   * Suppression DÉFINITIVE (irréversible) depuis la corbeille. Purge aussi les
   * photos d'inspection éventuelles pour ne pas laisser de fichiers orphelins.
   */
  static async hardDeleteReservation(id: string): Promise<void> {
    try {
      const { DatabaseService } = await import('./DatabaseService');
      await DatabaseService.purgeInspectionImages(id);
    } catch (err) {
      console.warn('⚠️ Inspection photo purge failed (non-blocking):', err);
    }

    const { error } = await supabase
      .from('reservations')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }

  // ========== VEHICLE INSPECTIONS ==========

  static async createInspection(data: {
    reservationId: string;
    type: 'departure' | 'return';
    mileage: number;
    fuelLevel: 'full' | 'half' | 'quarter' | 'eighth' | 'empty';
    agencyId: string;
    date: string;
    time: string;
    notes?: string;
    exteriorFrontPhotoUrl?: string;
    exteriorRearPhotoUrl?: string;
    interiorPhotoUrl?: string;
    otherPhotosUrls?: string[];
    clientSignatureUrl?: string;
  }): Promise<{ id: string }> {
    const { data: inspection, error } = await supabase
      .from('vehicle_inspections')
      .upsert([{
        reservation_id: data.reservationId,
        type: data.type,
        mileage: data.mileage,
        fuel_level: data.fuelLevel,
        agency_id: data.agencyId,
        date: data.date,
        time: data.time,
        notes: data.notes,
        exterior_front_photo: data.exteriorFrontPhotoUrl,
        exterior_rear_photo: data.exteriorRearPhotoUrl,
        interior_photo: data.interiorPhotoUrl,
        other_photos: data.otherPhotosUrls || [],
        client_signature: data.clientSignatureUrl,
      }], { onConflict: 'reservation_id,type' })
      .select()
      .single();

    if (error) throw error;
    return { id: inspection.id };
  }

  static async getInspection(id: string): Promise<VehicleInspection> {
    const { data, error } = await supabase
      .from('vehicle_inspections')
      .select(`
        *,
        inspection_responses(
          *,
          checklist_item:inspection_checklist_items(*)
        )
      `)
      .eq('id', id)
      .single();

    if (error) throw error;

    return {
      id: data.id,
      reservationId: data.reservation_id,
      type: data.type,
      mileage: data.mileage,
      fuelLevel: data.fuel_level,
      location: data.agency_id,
      date: data.date,
      time: data.time,
      interiorPhotos: data.interior_photo ? [data.interior_photo] : [],
      exteriorPhotos: [
        data.exterior_front_photo,
        data.exterior_rear_photo,
        ...(data.other_photos || []),
      ].filter(Boolean),
      inspectionItems: data.inspection_responses || [],
      notes: data.notes,
      createdAt: data.created_at,
    };
  }

  static async saveInspectionResponse(inspectionId: string, checklistItemId: string, status: boolean, note?: string): Promise<void> {
    const { error } = await supabase
      .from('inspection_responses')
      .upsert(
        {
          inspection_id: inspectionId,
          checklist_item_id: checklistItemId,
          status,
          note,
        },
        { onConflict: 'inspection_id,checklist_item_id' }
      );

    if (error) throw error;
  }

  static async getChecklistItems(): Promise<any[]> {
    const { data, error } = await supabase
      .from('inspection_checklist_items')
      .select('*')
      .order('category')
      .order('display_order');

    if (error) throw error;
    return data || [];
  }

  static async addCustomChecklistItem(category: string, itemName: string): Promise<{ id: string }> {
    const { data, error } = await supabase
      .from('inspection_checklist_items')
      .insert([{
        category,
        item_name: itemName,
        display_order: 999, // Add at end
      }])
      .select()
      .single();

    if (error) throw error;
    return { id: data.id };
  }

  static async deleteChecklistItem(id: string): Promise<void> {
    const { error } = await supabase
      .from('inspection_checklist_items')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }

  // ========== RESERVATION SERVICES ==========

  static async addService(data: {
    reservationId: string;
    category: 'decoration' | 'equipment' | 'insurance' | 'service' | 'driver';
    serviceName: string;
    description?: string;
    price: number;
    driverId?: string;
  }): Promise<{ id: string }> {
    // Tolérant au schéma en retard (driver_id / driver_caution absents).
    return this.resilientInsert('reservation_services', {
      reservation_id: data.reservationId,
      category: data.category,
      service_name: data.serviceName,
      description: data.description,
      price: data.price,
      driver_id: data.driverId,
    });
  }

  static async deleteService(serviceId: string): Promise<void> {
    const { error } = await supabase
      .from('reservation_services')
      .delete()
      .eq('id', serviceId);

    if (error) throw error;
  }

  static async getServices(reservationId: string): Promise<any[]> {
    const { data, error } = await supabase
      .from('reservation_services')
      .select('*')
      .eq('reservation_id', reservationId);

    if (error) throw error;
    return data || [];
  }

  static async updateReservationServices(reservationId: string, services: any[]): Promise<void> {
    // First, delete all existing services for this reservation
    const { error: deleteError } = await supabase
      .from('reservation_services')
      .delete()
      .eq('reservation_id', reservationId);

    if (deleteError) throw deleteError;

    // Then, add the new services
    if (services.length > 0) {
      let rows = services.map(service => ({
        reservation_id: reservationId,
        category: service.category,
        service_name: service.service_name || service.name || service.serviceName,
        description: service.description,
        price: service.price,
        driver_id: service.driver_id || service.driverId,
        driver_caution: service.driver_caution || service.driverCaution || 0
      })) as Record<string, any>[];

      // Tolérant au schéma en retard : une colonne absente (driver_id,
      // driver_caution…) est retirée de toutes les lignes puis on réessaie.
      const dropped: string[] = [];
      for (let attempt = 0; attempt <= 4; attempt++) {
        const { error: insertError } = await supabase
          .from('reservation_services')
          .insert(rows);
        if (!insertError) {
          if (dropped.length) console.warn(`[Reservations] Colonnes de service ignorées (schéma en retard) : ${dropped.join(', ')}`);
          return;
        }
        const col = this.missingColumnFromError(insertError);
        if (col && rows[0] && col in rows[0]) {
          rows = rows.map(({ [col]: _omit, ...rest }) => rest);
          dropped.push(col);
          continue;
        }
        throw insertError;
      }
    }
  }

  // ========== PAYMENTS ==========

  static async addPayment(data: {
    reservationId: string;
    amount: number;
    // Accepte les deux noms de clé : `paymentMethod` (planificateur) et
    // `method` (clôture de location) — pour n'oublier aucun encaissement.
    paymentMethod?: 'cash' | 'card' | 'transfer' | 'check';
    method?: 'cash' | 'card' | 'transfer' | 'check';
    date?: string;
    note?: string;
  }): Promise<{ id: string }> {
    const method = data.paymentMethod || data.method || 'cash';
    const date = data.date || new Date().toISOString().split('T')[0];
    const base = {
      reservation_id: data.reservationId,
      amount: data.amount,
      date,
      note: data.note,
    };

    // Selon la base, la colonne s'appelle `payment_method` (schéma applicatif)
    // ou `method` (ancien schéma). On tente le premier puis on retombe sur le
    // second si PostgREST signale la colonne absente.
    let { data: payment, error } = await supabase
      .from('payments')
      .insert([{ ...base, payment_method: method }])
      .select()
      .single();

    if (error && /payment_method/i.test(`${error.message || ''} ${error.details || ''}`)) {
      ({ data: payment, error } = await supabase
        .from('payments')
        .insert([{ ...base, method }])
        .select()
        .single());
    }

    if (error) throw error;
    return { id: payment.id };
  }

  static async getPayments(reservationId: string): Promise<Payment[]> {
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('reservation_id', reservationId)
      .order('date', { ascending: false });

    if (error) throw error;

    return (data || []).map(p => ({
      id: p.id,
      reservationId: p.reservation_id,
      amount: p.amount,
      date: p.date,
      // Compatible avec les deux noms de colonne (payment_method / method).
      method: p.payment_method ?? p.method,
      note: p.note,
      createdAt: p.created_at,
    }));
  }

  static async deletePayment(paymentId: string): Promise<void> {
    const { error } = await supabase
      .from('payments')
      .delete()
      .eq('id', paymentId);

    if (error) throw error;
  }

  // ========== PHOTO UPLOAD UTILITIES ==========

  static async uploadInspectionPhoto(
    file: File,
    reservationId: string,
    photoType: 'exterior-front' | 'exterior-rear' | 'interior' | 'other'
  ): Promise<string> {
    if (!file.type.startsWith('image/')) {
      throw new Error('File must be an image');
    }

    const maxSize = 5 * 1024 * 1024; // 5MB
    if (file.size > maxSize) {
      throw new Error('File size must be less than 5MB');
    }

    const fileExt = file.name.split('.').pop();
    const fileName = `inspection-${reservationId}-${photoType}-${Date.now()}.${fileExt}`;

    const { data, error } = await supabase.storage
      .from('inspection')
      .upload(fileName, file, {
        cacheControl: '3600',
        upsert: false,
      });

    if (error) throw error;

    const { data: publicUrl } = supabase.storage
      .from('inspection')
      .getPublicUrl(data.path);

    return publicUrl.publicUrl;
  }

  static async uploadSignature(
    file: File,
    reservationId: string
  ): Promise<string> {
    if (!file.type.startsWith('image/')) {
      throw new Error('File must be an image');
    }

    const fileExt = file.name.split('.').pop();
    const fileName = `signature-${reservationId}-${Date.now()}.${fileExt}`;

    const { data, error } = await supabase.storage
      .from('inspection')
      .upload(fileName, file, {
        cacheControl: '3600',
        upsert: false,
      });

    if (error) throw error;

    const { data: publicUrl } = supabase.storage
      .from('inspection')
      .getPublicUrl(data.path);

    return publicUrl.publicUrl;
  }

  static async deleteInspectionFile(filePath: string): Promise<void> {
    const { error } = await supabase.storage
      .from('inspection')
      .remove([filePath]);

    if (error) throw error;
  }
}

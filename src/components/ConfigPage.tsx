import React, { useState, useEffect } from 'react';
import { Language, User } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import { X, RotateCcw, Trash2, Loader2, RefreshCw, AlertTriangle } from 'lucide-react';
import { DatabaseService } from '../services/DatabaseService';
import { ReservationsService } from '../services/ReservationsService';
import { WhatsAppService } from '../services/whatsappService';
import { supabase } from '../supabase';

interface ConfigPageProps {
  lang: Language;
  user: User;
}

export const ConfigPage: React.FC<ConfigPageProps> = ({ lang, user }) => {
  const [activeTab, setActiveTab] = useState<'general' | 'profile' | 'whatsapp' | 'database'>('general');
  const [loading, setLoading] = useState(true);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // General Settings - Load from website settings
  const [generalData, setGeneralData] = useState({
    agencyName: '',
    slogan: '',
    address: '',
    city: '',
    phone: '',
    phoneNumber2: '',
    fax: '',
    email: '',
    bankNumber: '',
    bankName: '',
    logo: '',
    // Identité fiscale / commerciale (mentions obligatoires facture)
    rc: '',
    nif: '',
    nis: '',
    art: '',
    formeJuridique: '',
    activite: '',
    capital: '',
  });

  // Profile Settings - Load from workers table
  const [profileData, setProfileData] = useState({
    name: user.name,
    profilePhoto: user.avatar,
  });

  // Security Settings - Load from workers table
  const [securityData, setSecurityData] = useState({
    username: '',
    email: user.email,
    newPassword: '',
    confirmPassword: '',
  });

  // Serveur WhatsApp gratuit (Render) : état + QR code, via /api/whatsapp-server
  const [waServer, setWaServer] = useState<{ configured?: boolean; connected?: boolean; number?: string | null; qr?: string | null; error?: string } | null>(null);
  const [waServerLoading, setWaServerLoading] = useState(false);
  const loadWaServer = async (action: 'status' | 'logout' = 'status') => {
    setWaServerLoading(true);
    try {
      if (action === 'logout') {
        await fetch('/api/whatsapp-server?action=logout', { method: 'POST' });
        await new Promise((r) => setTimeout(r, 3000));
      }
      const r = await fetch('/api/whatsapp-server?action=status', { cache: 'no-store' });
      setWaServer(await r.json());
    } catch (e: any) {
      setWaServer({ configured: true, connected: false, error: e?.message || 'Erreur' });
    } finally {
      setWaServerLoading(false);
    }
  };
  useEffect(() => {
    if (activeTab !== 'whatsapp') return;
    loadWaServer();
    // Rafraîchit le QR code / l'état tant que la page est ouverte et non connectée.
    const t = setInterval(() => { if (!waServerConnectedRef.current) loadWaServer(); }, 8000);
    return () => clearInterval(t);
  }, [activeTab]);
  const waServerConnectedRef = React.useRef(false);
  useEffect(() => { waServerConnectedRef.current = !!waServer?.connected; }, [waServer?.connected]);

  // WhatsApp Cloud API settings
  const [whatsappData, setWhatsappData] = useState({
    enabled: false,
    phone_number_id: '',
    access_token: '',
    business_number: '',
    default_country_code: '213',
    template_name: '',
    template_lang: 'fr',
    graph_version: 'v21.0',
  });
  const [savingWa, setSavingWa] = useState(false);
  const [testingWa, setTestingWa] = useState(false);

  // Database
  const [lastBackup] = useState('Aujourd\'hui à 10:45');

  // Corbeille des réservations (suppression réversible)
  const [deletedReservations, setDeletedReservations] = useState<Array<{
    id: string; clientName: string; carLabel: string; departureDate: string;
    returnDate: string; status: string; totalPrice: number; deletedAt: string | null; createdAt: string;
  }>>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);
  const [trashActionId, setTrashActionId] = useState<string | null>(null);
  const [pendingHardDelete, setPendingHardDelete] = useState<{ id: string; label: string } | null>(null);

  const loadTrash = async () => {
    try {
      setLoadingTrash(true);
      const list = await ReservationsService.getDeletedReservations();
      setDeletedReservations(list);
    } catch (err) {
      console.error('Error loading reservations trash:', err);
      setNotification({ type: 'error', message: lang === 'fr' ? 'Erreur de chargement de la corbeille' : 'خطأ في تحميل سلة المهملات' });
    } finally {
      setLoadingTrash(false);
    }
  };

  const handleRestoreReservation = async (id: string) => {
    try {
      setTrashActionId(id);
      await ReservationsService.restoreReservation(id);
      setDeletedReservations(prev => prev.filter(r => r.id !== id));
      setNotification({ type: 'success', message: lang === 'fr' ? 'Réservation restaurée avec succès' : 'تمت استعادة الحجز بنجاح' });
    } catch (err) {
      console.error('Error restoring reservation:', err);
      setNotification({ type: 'error', message: lang === 'fr' ? 'Échec de la restauration' : 'فشل الاستعادة' });
    } finally {
      setTrashActionId(null);
    }
  };

  const confirmHardDelete = async () => {
    if (!pendingHardDelete) return;
    const id = pendingHardDelete.id;
    try {
      setTrashActionId(id);
      await ReservationsService.hardDeleteReservation(id);
      setDeletedReservations(prev => prev.filter(r => r.id !== id));
      setNotification({ type: 'success', message: lang === 'fr' ? 'Réservation supprimée définitivement' : 'تم حذف الحجز نهائياً' });
    } catch (err) {
      console.error('Error permanently deleting reservation:', err);
      setNotification({ type: 'error', message: lang === 'fr' ? 'Échec de la suppression définitive' : 'فشل الحذف النهائي' });
    } finally {
      setTrashActionId(null);
      setPendingHardDelete(null);
    }
  };

  const formatTrashDate = (iso: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '—' : d.toLocaleString(lang === 'fr' ? 'fr-FR' : 'ar', { dateStyle: 'medium', timeStyle: 'short' });
  };

  // Charge la corbeille dès l'ouverture de l'onglet Base de données.
  useEffect(() => {
    if (activeTab === 'database') loadTrash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Load data from database
  useEffect(() => {
    const loadData = async () => {
      try {
        setLoading(true);

        // Load website settings for general tab
        const websiteSettings = await DatabaseService.getWebsiteSettings();
        setGeneralData({
          agencyName: websiteSettings.name || '',
          slogan: websiteSettings.description || 'Votre partenaire de confiance en location de véhicules',
          address: websiteSettings.address || 'Alger, Algeria',
          city: websiteSettings.city || '',
          phone: websiteSettings.phone || '+213 5 1234 5678',
          phoneNumber2: websiteSettings.phone_number_2 || '',
          fax: websiteSettings.fax || '',
          email: websiteSettings.email || '',
          bankNumber: websiteSettings.bank_number || '',
          bankName: websiteSettings.bank_name || '',
          logo: websiteSettings.logo || '',
          rc: websiteSettings.rc || '',
          nif: websiteSettings.nif || '',
          nis: websiteSettings.nis || '',
          art: websiteSettings.art || '',
          formeJuridique: websiteSettings.forme_juridique || '',
          activite: websiteSettings.activite || '',
          capital: websiteSettings.capital || '',
        });

        // Load WhatsApp Cloud API settings
        try {
          const wa = await DatabaseService.getWhatsAppSettings();
          setWhatsappData({
            enabled: !!wa.enabled,
            phone_number_id: wa.phone_number_id || '',
            access_token: wa.access_token || '',
            business_number: wa.business_number || '',
            default_country_code: wa.default_country_code || '213',
            template_name: wa.template_name || '',
            template_lang: wa.template_lang || 'fr',
            graph_version: wa.graph_version || 'v21.0',
          });
        } catch (waErr) {
          console.warn('Could not load WhatsApp settings:', waErr);
        }

        // Load worker data for profile and security
        if (user.email) {
          try {
            const { data: workerData, error } = await supabase
              .from('workers')
              .select('full_name, profile_photo, username, email')
              .eq('email', user.email)
              .maybeSingle();

            if (!error && workerData) {
              setProfileData({
                name: workerData.full_name,
                profilePhoto: workerData.profile_photo || '',
              });

              setSecurityData(prev => ({
                ...prev,
                username: workerData.username,
                email: workerData.email,
              }));
            }
          } catch (workerError) {
            console.warn('Could not load worker data:', workerError);
          }
        }

        setLoading(false);
      } catch (error) {
        console.error('Error loading config data:', error);
        setLoading(false);
      }
    };

    loadData();
  }, [user.email]);

  const handleGeneralChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setGeneralData(prev => ({ ...prev, [name]: value }));
  };

  const handleProfileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setProfileData(prev => ({ ...prev, [name]: value }));
  };

  const handleSecurityChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setSecurityData(prev => ({ ...prev, [name]: value }));
  };

  const handleWhatsAppChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target as HTMLInputElement;
    if (type === 'checkbox') {
      setWhatsappData(prev => ({ ...prev, [name]: (e.target as HTMLInputElement).checked }));
    } else {
      setWhatsappData(prev => ({ ...prev, [name]: value }));
    }
  };

  const handleSaveWhatsApp = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      setSavingWa(true);
      await DatabaseService.updateWhatsAppSettings({
        enabled: whatsappData.enabled,
        phone_number_id: whatsappData.phone_number_id.trim(),
        access_token: whatsappData.access_token.trim(),
        business_number: whatsappData.business_number.trim(),
        default_country_code: (whatsappData.default_country_code || '213').replace(/\D/g, ''),
        template_name: whatsappData.template_name.trim(),
        template_lang: whatsappData.template_lang,
        graph_version: whatsappData.graph_version.trim() || 'v21.0',
      });
      setNotification({
        type: 'success',
        message: lang === 'fr' ? 'Paramètres WhatsApp enregistrés ✅' : 'تم حفظ إعدادات واتساب ✅',
      });
    } catch (err: any) {
      console.error('Error saving WhatsApp settings:', err);
      setNotification({
        type: 'error',
        message: err.message || (lang === 'fr' ? 'Erreur lors de l\'enregistrement' : 'خطأ في الحفظ'),
      });
    } finally {
      setSavingWa(false);
    }
  };

  const handleTestWhatsApp = async () => {
    if (!whatsappData.phone_number_id || !whatsappData.access_token) {
      setNotification({
        type: 'error',
        message: lang === 'fr'
          ? 'Renseignez le Phone Number ID et l\'Access Token d\'abord.'
          : 'أدخل Phone Number ID و Access Token أولاً.',
      });
      return;
    }
    try {
      setTestingWa(true);
      const result = await WhatsAppService.testConnection({
        enabled: true,
        phone_number_id: whatsappData.phone_number_id.trim(),
        access_token: whatsappData.access_token.trim(),
        graph_version: whatsappData.graph_version.trim() || 'v21.0',
      });
      setNotification({
        type: result.success ? 'success' : 'error',
        message: result.message,
      });
    } catch (err: any) {
      setNotification({ type: 'error', message: err.message || 'Erreur' });
    } finally {
      setTestingWa(false);
    }
  };

  const handleSaveAgencyInfo = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      // Save to website settings
      await DatabaseService.updateWebsiteSettings({
        name: generalData.agencyName,
        description: generalData.slogan,
        logo: generalData.logo,
        phone_number_2: generalData.phoneNumber2,
        bank_number: generalData.bankNumber,
        bank_name: generalData.bankName,
        address: generalData.address,
        city: generalData.city,
        phone: generalData.phone,
        fax: generalData.fax,
        email: generalData.email,
        rc: generalData.rc,
        nif: generalData.nif,
        nis: generalData.nis,
        art: generalData.art,
        forme_juridique: generalData.formeJuridique,
        activite: generalData.activite,
        capital: generalData.capital,
      });

      setNotification({ type: 'success', message: lang === 'fr' ? 'Informations de l\'agence mises à jour avec succès!' : 'تم تحديث معلومات الوكالة بنجاح!' });
      setTimeout(() => setNotification(null), 4000);
    } catch (error) {
      console.error('Error updating agency info:', error);
      setNotification({ type: 'error', message: lang === 'fr' ? 'Erreur lors de la mise à jour des informations' : 'خطأ في تحديث المعلومات' });
      setTimeout(() => setNotification(null), 4000);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // Validate file type
      if (!file.type.startsWith('image/')) {
        setNotification({ type: 'error', message: lang === 'fr' ? 'Veuillez sélectionner une image valide' : 'يرجى تحديد صورة صحيحة' });
        setTimeout(() => setNotification(null), 4000);
        return;
      }

      // Validate file size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        setNotification({ type: 'error', message: lang === 'fr' ? 'La taille du fichier ne doit pas dépasser 5MB' : 'حجم الملف لا يجب أن يتجاوز 5MB' });
        setTimeout(() => setNotification(null), 4000);
        return;
      }

      const reader = new FileReader();
      reader.onload = async (event) => {
        const imageData = event.target?.result as string;

        try {
          // Update local state
          setGeneralData(prev => ({
            ...prev,
            logo: imageData,
          }));

          // Save to website settings
          await DatabaseService.updateWebsiteSettings({
            name: generalData.agencyName,
            description: generalData.slogan,
            logo: imageData,
          });

          setNotification({ type: 'success', message: lang === 'fr' ? 'Logo mis à jour avec succès!' : 'تم تحديث الشعار بنجاح!' });
          setTimeout(() => setNotification(null), 4000);
        } catch (error) {
          console.error('Error updating logo:', error);
          setNotification({ type: 'error', message: lang === 'fr' ? 'Erreur lors de la mise à jour du logo' : 'خطأ في تحديث الشعار' });
          setTimeout(() => setNotification(null), 4000);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleProfilePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // Validate file type
      if (!file.type.startsWith('image/')) {
        setNotification({ type: 'error', message: lang === 'fr' ? 'Veuillez sélectionner une image valide' : 'يرجى تحديد صورة صحيحة' });
        setTimeout(() => setNotification(null), 4000);
        return;
      }

      // Validate file size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        setNotification({ type: 'error', message: lang === 'fr' ? 'La taille du fichier ne doit pas dépasser 5MB' : 'حجم الملف لا يجب أن يتجاوز 5MB' });
        setTimeout(() => setNotification(null), 4000);
        return;
      }

      try {
        // Upload to Supabase storage
        const fileExt = file.name.split('.').pop();
        const fileName = `${user.email}_profile.${fileExt}`;
        const filePath = `workers/${fileName}`;

        const { error: uploadError } = await supabase.storage
          .from('workers')
          .upload(filePath, file, { upsert: true });

        if (uploadError) throw uploadError;

        // Get public URL
        const { data: urlData } = supabase.storage
          .from('workers')
          .getPublicUrl(filePath);

        const publicUrl = urlData.publicUrl;

        // Update local state
        setProfileData(prev => ({
          ...prev,
          profilePhoto: publicUrl,
        }));

        // Update worker profile in database
        const { error: updateError } = await supabase
          .from('workers')
          .update({ profile_photo: publicUrl })
          .eq('email', user.email);

        if (updateError) throw updateError;

        setNotification({ type: 'success', message: lang === 'fr' ? 'Photo de profil mise à jour avec succès!' : 'تم تحديث صورة الملف بنجاح!' });
        setTimeout(() => setNotification(null), 4000);
      } catch (error) {
        console.error('Error updating profile photo:', error);
        setNotification({ type: 'error', message: lang === 'fr' ? 'Erreur lors de la mise à jour de la photo' : 'خطأ في تحديث الصورة' });
        setTimeout(() => setNotification(null), 4000);
      }
    }
  };

  const handleExportDatabase = async () => {
    try {
      setNotification({ type: 'success', message: lang === 'fr' ? 'Exportation en cours...' : 'جاري التصدير...' });
      setTimeout(() => setNotification(null), 2000);

      // Export all data from main tables
      const [
        cars,
        clients,
        agencies,
        workers,
        specialOffers,
        storeExpenses,
        vehicleExpenses,
        websiteContacts,
        websiteSettings
      ] = await Promise.all([
        DatabaseService.getCars(),
        DatabaseService.getClients(),
        DatabaseService.getAgencies(),
        DatabaseService.getWorkers(),
        DatabaseService.getSpecialOffers(),
        DatabaseService.getStoreExpenses(),
        DatabaseService.getVehicleExpenses(),
        DatabaseService.getWebsiteContacts(),
        DatabaseService.getWebsiteSettings(),
      ]);

      const backupData = {
        timestamp: new Date().toISOString(),
        version: '1.0',
        data: {
          cars,
          clients,
          agencies,
          workers,
          specialOffers,
          storeExpenses,
          vehicleExpenses,
          websiteContacts,
          websiteSettings,
        }
      };

      // Create and download JSON file
      const dataStr = JSON.stringify(backupData, null, 2);
      const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(dataStr);

      const exportFileDefaultName = `luxdrive_backup_${new Date().toISOString().split('T')[0]}.json`;

      const linkElement = document.createElement('a');
      linkElement.setAttribute('href', dataUri);
      linkElement.setAttribute('download', exportFileDefaultName);
      linkElement.click();

      setNotification({ type: 'success', message: lang === 'fr' ? 'Sauvegarde téléchargée avec succès!' : 'تم تنزيل النسخة الاحتياطية بنجاح!' });
      setTimeout(() => setNotification(null), 4000);
    } catch (error) {
      console.error('Error exporting database:', error);
      setNotification({ type: 'error', message: lang === 'fr' ? 'Erreur lors de l\'exportation' : 'خطأ في التصدير' });
      setTimeout(() => setNotification(null), 4000);
    }
  };

  const handleRestoreDatabase = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          const backupData = JSON.parse(event.target?.result as string);

          if (!backupData.data) {
            throw new Error('Invalid backup file format');
          }

          setNotification({ type: 'success', message: lang === 'fr' ? 'Restauration en cours...' : 'جاري الاستعادة...' });
          setTimeout(() => setNotification(null), 2000);

          // Restore data in order (respecting foreign key constraints)
          const { data } = backupData;

          // Clear existing data first (optional - uncomment if you want to replace all data)
          // await clearAllData();

          // Restore agencies first (no dependencies)
          if (data.agencies?.length > 0) {
            for (const agency of data.agencies) {
              await DatabaseService.createAgency(agency);
            }
          }

          // Restore workers (no dependencies)
          if (data.workers?.length > 0) {
            for (const worker of data.workers) {
              await DatabaseService.createWorker(worker);
            }
          }

          // Restore cars (no dependencies)
          if (data.cars?.length > 0) {
            for (const car of data.cars) {
              await DatabaseService.createCar(car);
            }
          }

          // Restore clients (depends on agencies)
          if (data.clients?.length > 0) {
            for (const client of data.clients) {
              await DatabaseService.createClient(client);
            }
          }

          // Les "offres ordinaires" (data.offers) des anciennes sauvegardes sont
          // dépréciées : les voitures s'affichent automatiquement sur le site,
          // il n'y a donc plus rien à restaurer pour elles.

          // Restore special offers (depends on cars)
          if (data.specialOffers?.length > 0) {
            for (const specialOffer of data.specialOffers) {
              await DatabaseService.createSpecialOffer(specialOffer);
            }
          }

          // Restore store expenses (no dependencies)
          if (data.storeExpenses?.length > 0) {
            for (const expense of data.storeExpenses) {
              await DatabaseService.createStoreExpense(expense);
            }
          }

          // Restore vehicle expenses (depends on cars)
          if (data.vehicleExpenses?.length > 0) {
            for (const expense of data.vehicleExpenses) {
              await DatabaseService.createVehicleExpense(expense);
            }
          }

          // Restore website settings
          if (data.websiteSettings) {
            await DatabaseService.updateWebsiteSettings(data.websiteSettings);
          }

          // Restore website contacts
          if (data.websiteContacts) {
            await DatabaseService.updateWebsiteContacts(data.websiteContacts);
          }

          setNotification({ type: 'success', message: lang === 'fr' ? 'Restauration terminée avec succès!' : 'تمت الاستعادة بنجاح!' });
          setTimeout(() => setNotification(null), 4000);

          // Reload page to reflect changes
          setTimeout(() => window.location.reload(), 2000);
        } catch (error) {
          console.error('Error restoring database:', error);
          setNotification({ type: 'error', message: lang === 'fr' ? 'Erreur lors de la restauration' : 'خطأ في الاستعادة' });
          setTimeout(() => setNotification(null), 4000);
        }
      };
      reader.readAsText(file);
    } catch (error) {
      console.error('Error reading backup file:', error);
      setNotification({ type: 'error', message: lang === 'fr' ? 'Fichier de sauvegarde invalide' : 'ملف نسخة احتياطية غير صالح' });
      setTimeout(() => setNotification(null), 4000);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-saas-bg via-saas-bg-light to-saas-bg p-4 sm:p-6">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <h1 className="text-4xl font-black uppercase tracking-tighter text-saas-text-main mb-2 flex items-center gap-3">
            🛠️ {{fr: 'Configuration', ar: 'الإعدادات'}[lang]}
          </h1>
          <p className="text-saas-text-muted text-sm font-bold uppercase tracking-widest">
            {{fr: 'Gérez les paramètres de votre application', ar: 'إدارة إعدادات التطبيق'}[lang]}
          </p>
        </motion.div>

        {/* Tab Navigation */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-8 flex flex-col sm:flex-row gap-4"
        >
          <button
            onClick={() => setActiveTab('general')}
            className={`flex-1 py-3 px-6 rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${
              activeTab === 'general'
                ? 'bg-linear-to-r from-saas-primary-start via-saas-primary-via to-saas-primary-end text-white shadow-lg'
                : 'bg-white border-2 border-saas-border text-saas-text-main hover:border-saas-primary-via'
            }`}
          >
            🏢 {{fr: 'Général', ar: 'عام'}[lang]}
          </button>
          <button
            onClick={() => setActiveTab('profile')}
            className={`flex-1 py-3 px-6 rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${
              activeTab === 'profile'
                ? 'bg-linear-to-r from-saas-primary-start via-saas-primary-via to-saas-primary-end text-white shadow-lg'
                : 'bg-white border-2 border-saas-border text-saas-text-main hover:border-saas-primary-via'
            }`}
          >
            👤 {{fr: 'Profil & Sécurité', ar: 'الملف والأمان'}[lang]}
          </button>
          <button
            onClick={() => setActiveTab('whatsapp')}
            className={`flex-1 py-3 px-6 rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${
              activeTab === 'whatsapp'
                ? 'bg-linear-to-r from-saas-primary-start via-saas-primary-via to-saas-primary-end text-white shadow-lg'
                : 'bg-white border-2 border-saas-border text-saas-text-main hover:border-saas-primary-via'
            }`}
          >
            💬 WhatsApp
          </button>
          <button
            onClick={() => setActiveTab('database')}
            className={`flex-1 py-3 px-6 rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${
              activeTab === 'database'
                ? 'bg-linear-to-r from-saas-primary-start via-saas-primary-via to-saas-primary-end text-white shadow-lg'
                : 'bg-white border-2 border-saas-border text-saas-text-main hover:border-saas-primary-via'
            }`}
          >
            💾 {{fr: 'Base de données', ar: 'قاعدة البيانات'}[lang]}
          </button>
        </motion.div>

        {/* Notification Display */}
        <AnimatePresence>
          {notification && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className={`mb-6 border rounded-2xl p-4 flex items-center justify-between ${
                notification.type === 'success'
                  ? 'bg-green-50 border-green-200'
                  : 'bg-red-50 border-red-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className={notification.type === 'success' ? 'text-green-500' : 'text-red-500'}>
                  {notification.type === 'success' ? '✅' : '❌'}
                </div>
                <p className={`font-medium ${notification.type === 'success' ? 'text-green-700' : 'text-red-700'}`}>
                  {notification.message}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Loading State */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-saas-primary-via mx-auto mb-4"></div>
              <p className="text-saas-text-muted font-bold">
                {{fr: 'Chargement des paramètres...', ar: 'جاري تحميل الإعدادات...'}[lang]}
              </p>
            </div>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {/* GENERAL TAB */}
            {activeTab === 'general' && (
            <motion.div
              key="general"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="bg-white rounded-[2rem] shadow-lg border border-saas-border overflow-hidden"
            >
              <div className="p-6 border-b border-saas-border bg-linear-to-r from-saas-primary-start via-saas-primary-via to-saas-primary-end text-white">
                <h2 className="text-2xl font-black uppercase tracking-tighter flex items-center gap-3">
                  🏢 {{fr: 'Informations de l\'agence', ar: 'معلومات الوكالة'}[lang]}
                </h2>
              </div>

              <form className="p-8 space-y-8" onSubmit={handleSaveAgencyInfo}>
                <p className="text-xs text-saas-text-muted -mt-2">
                  {{fr: 'Ces informations apparaissent sur les factures, contrats et documents imprimés (mentions obligatoires du Décret 05-468).', ar: 'تظهر هذه المعلومات على الفواتير والعقود والوثائق المطبوعة.'}[lang]}
                </p>

                {/* ── Identité ── */}
                <fieldset className="rounded-2xl border border-saas-border p-5 space-y-5">
                  <legend className="px-2 text-[11px] font-black uppercase tracking-[0.2em] text-saas-primary-via">
                    🏢 {{fr: "Identité de l'agence", ar: 'هوية الوكالة'}[lang]}
                  </legend>
                  <div className="space-y-2">
                    <label className="label-saas">{{fr: "Raison sociale / Nom de l'enseigne *", ar: 'اسم الوكالة *'}[lang]}</label>
                    <input type="text" name="agencyName" value={generalData.agencyName} onChange={handleGeneralChange} className="input-saas" />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    <div className="space-y-2">
                      <label className="label-saas">{{fr: 'Forme juridique', ar: 'الشكل القانوني'}[lang]}</label>
                      <input type="text" name="formeJuridique" value={generalData.formeJuridique} onChange={handleGeneralChange} className="input-saas" placeholder="SARL, SPA, EURL…" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">{{fr: 'Activité commerciale', ar: 'النشاط التجاري'}[lang]}</label>
                      <input type="text" name="activite" value={generalData.activite} onChange={handleGeneralChange} className="input-saas" placeholder={{fr: 'Ex: Location de véhicules', ar: 'مثال: تأجير السيارات'}[lang]} />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">{{fr: 'Capital social', ar: 'رأس المال'}[lang]}</label>
                      <input type="text" name="capital" value={generalData.capital} onChange={handleGeneralChange} className="input-saas" placeholder="Ex: 1 000 000 DA" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="label-saas">{{fr: 'Slogan commercial', ar: 'الشعار التجاري'}[lang]}</label>
                    <textarea name="slogan" value={generalData.slogan} onChange={handleGeneralChange} rows={2} className="input-saas resize-none" />
                  </div>
                </fieldset>

                {/* ── Identifiants fiscaux ── */}
                <fieldset className="rounded-2xl border border-saas-border p-5 space-y-5">
                  <legend className="px-2 text-[11px] font-black uppercase tracking-[0.2em] text-saas-primary-via">
                    🧾 {{fr: 'Identifiants légaux', ar: 'المعرّفات القانونية'}[lang]}
                  </legend>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <label className="label-saas">RC — {{fr: 'Registre de commerce', ar: 'السجل التجاري'}[lang]}</label>
                      <input type="text" name="rc" value={generalData.rc} onChange={handleGeneralChange} className="input-saas" placeholder="Ex: 09/00-1050589 B22" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">ART / AI — {{fr: "Article d'imposition", ar: 'المادة الضريبية'}[lang]}</label>
                      <input type="text" name="art" value={generalData.art} onChange={handleGeneralChange} className="input-saas" placeholder="Ex: 16301234109" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">NIF — {{fr: "N° d'identification fiscale", ar: 'الرقم الجبائي'}[lang]}</label>
                      <input type="text" name="nif" value={generalData.nif} onChange={handleGeneralChange} className="input-saas" placeholder="Ex: 002216105058956" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">NIS — {{fr: "N° d'identification statistique", ar: 'الرقم الإحصائي'}[lang]}</label>
                      <input type="text" name="nis" value={generalData.nis} onChange={handleGeneralChange} className="input-saas" placeholder="Ex: 199529010181621" />
                    </div>
                  </div>
                </fieldset>

                {/* ── Coordonnées ── */}
                <fieldset className="rounded-2xl border border-saas-border p-5 space-y-5">
                  <legend className="px-2 text-[11px] font-black uppercase tracking-[0.2em] text-saas-primary-via">
                    📍 {{fr: 'Coordonnées', ar: 'معلومات الاتصال'}[lang]}
                  </legend>
                  <div className="space-y-2">
                    <label className="label-saas">{{fr: 'Adresse du siège', ar: 'عنوان المقر'}[lang]}</label>
                    <input type="text" name="address" value={generalData.address} onChange={handleGeneralChange} className="input-saas" />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <label className="label-saas">{{fr: 'Ville / Wilaya', ar: 'المدينة / الولاية'}[lang]}</label>
                      <input type="text" name="city" value={generalData.city} onChange={handleGeneralChange} className="input-saas" placeholder="Ex: Alger" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">📞 {{fr: 'Téléphone', ar: 'الهاتف'}[lang]}</label>
                      <input type="tel" name="phone" value={generalData.phone} onChange={handleGeneralChange} className="input-saas" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">📱 {{fr: 'Deuxième téléphone', ar: 'رقم الهاتف الثاني'}[lang]}</label>
                      <input type="tel" name="phoneNumber2" value={generalData.phoneNumber2} onChange={handleGeneralChange} className="input-saas" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">📠 Fax</label>
                      <input type="tel" name="fax" value={generalData.fax} onChange={handleGeneralChange} className="input-saas" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="label-saas">📧 Email</label>
                    <input type="email" name="email" value={generalData.email} onChange={handleGeneralChange} className="input-saas" placeholder="contact@agence.dz" />
                  </div>
                </fieldset>

                {/* ── Banque ── */}
                <fieldset className="rounded-2xl border border-saas-border p-5 space-y-5">
                  <legend className="px-2 text-[11px] font-black uppercase tracking-[0.2em] text-saas-primary-via">
                    🏦 {{fr: 'Coordonnées bancaires', ar: 'المعلومات البنكية'}[lang]}
                  </legend>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <label className="label-saas">{{fr: 'Nom de la banque', ar: 'اسم البنك'}[lang]}</label>
                      <input type="text" name="bankName" value={generalData.bankName} onChange={handleGeneralChange} className="input-saas" placeholder="Ex: BADR, BNA, CPA…" />
                    </div>
                    <div className="space-y-2">
                      <label className="label-saas">{{fr: 'Compte bancaire / RIB', ar: 'رقم الحساب البنكي'}[lang]}</label>
                      <input type="text" name="bankNumber" value={generalData.bankNumber} onChange={handleGeneralChange} className="input-saas" />
                    </div>
                  </div>
                </fieldset>

                {/* Logo */}
                <div className="space-y-4">
                  <label className="label-saas">🖼️ {{fr: 'Logo de l\'agence', ar: 'شعار الوكالة'}[lang]}</label>
                  <div className="flex gap-6 items-start">
                    <div className="w-24 h-24 rounded-lg overflow-hidden border-2 border-saas-border bg-saas-bg flex items-center justify-center flex-shrink-0">
                      {generalData.logo ? (
                        <img src={generalData.logo} alt="Logo" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                      ) : (
                        <span className="text-4xl">🏢</span>
                      )}
                    </div>
                    <div className="flex-1">
                      <label className="block">
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleLogoUpload}
                          className="hidden"
                        />
                        <span className="btn-saas-primary px-6 py-3 inline-block cursor-pointer">
                          {{fr: 'Changer le logo', ar: 'تغيير الشعار'}[lang]}
                        </span>
                      </label>
                      <p className="text-xs text-saas-text-muted mt-2">
                        {{fr: 'Format recommandé: PNG ou JPG (500x500px)', ar: 'الصيغة الموصى بها: PNG أو JPG (500x500px)'}[lang]}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Save Button */}
                <div className="flex gap-3 pt-6 border-t border-saas-border">
                  <button
                    type="button"
                    className="flex-1 py-3 px-4 rounded-lg font-bold text-sm bg-white border-2 border-saas-border hover:bg-saas-bg-light transition-colors text-saas-text-main"
                  >
                    {{fr: 'Annuler', ar: 'إلغاء'}[lang]}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 btn-saas-primary py-3"
                  >
                    {{fr: 'Enregistrer les modifications', ar: 'حفظ التغييرات'}[lang]}
                  </button>
                </div>
              </form>
            </motion.div>
          )}

          {/* PROFILE & SECURITY TAB */}
          {activeTab === 'profile' && (
            <motion.div
              key="profile"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6"
            >
              {/* Profile Section */}
              <div className="bg-white rounded-[2rem] shadow-lg border border-saas-border overflow-hidden">
                <div className="p-6 border-b border-saas-border bg-linear-to-r from-blue-500 via-blue-600 to-blue-700 text-white">
                  <h2 className="text-2xl font-black uppercase tracking-tighter">👤 {{fr: 'Mon Profil', ar: 'ملفي الشخصي'}[lang]}</h2>
                </div>

                <form className="p-8 space-y-6">
                  {/* Profile Photo */}
                  <div className="space-y-4">
                    <label className="label-saas">📸 {{fr: 'Photo de profil', ar: 'صورة الملف'}[lang]}</label>
                    <div className="flex gap-6 items-start">
                      <div className="w-24 h-24 rounded-full overflow-hidden border-3 border-saas-primary-via shadow-lg flex items-center justify-center flex-shrink-0 bg-saas-bg">
                        {profileData.profilePhoto ? (
                          <img src={profileData.profilePhoto} alt="Profile" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                        ) : (
                          <span className="text-4xl">👤</span>
                        )}
                      </div>
                      <div className="flex-1">
                        <label className="block">
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleProfilePhotoUpload}
                            className="hidden"
                          />
                          <span className="btn-saas-primary px-6 py-3 inline-block cursor-pointer">
                            {{fr: 'Changer la photo', ar: 'تغيير الصورة'}[lang]}
                          </span>
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Name */}
                  <div className="space-y-2">
                    <label className="label-saas">👤 {{fr: 'Nom complet', ar: 'الاسم الكامل'}[lang]}</label>
                    <input
                      type="text"
                      name="name"
                      value={profileData.name}
                      onChange={handleProfileChange}
                      className="input-saas"
                    />
                  </div>

                  {/* Save Button */}
                  <div className="flex gap-3 pt-6 border-t border-saas-border">
                    <button
                      type="button"
                      className="flex-1 py-3 px-4 rounded-lg font-bold text-sm bg-white border-2 border-saas-border hover:bg-saas-bg-light transition-colors text-saas-text-main"
                    >
                      {{fr: 'Annuler', ar: 'إلغاء'}[lang]}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 btn-saas-primary py-3"
                    >
                      {{fr: 'Enregistrer', ar: 'حفظ'}[lang]}
                    </button>
                  </div>
                </form>
              </div>

              {/* Security Section */}
              <div className="bg-white rounded-[2rem] shadow-lg border border-saas-border overflow-hidden">
                <div className="p-6 border-b border-saas-border bg-linear-to-r from-red-500 via-red-600 to-red-700 text-white">
                  <h2 className="text-2xl font-black uppercase tracking-tighter flex items-center gap-3">
                    🛡️ {{fr: 'Informations de Connexion', ar: 'معلومات تسجيل الدخول'}[lang]}
                  </h2>
                </div>

                <form className="p-8 space-y-6">
                  {/* Username */}
                  <div className="space-y-2">
                    <label className="label-saas">👤 {{fr: 'Nom d\'utilisateur', ar: 'اسم المستخدم'}[lang]}</label>
                    <input
                      type="text"
                      name="username"
                      value={securityData.username}
                      onChange={handleSecurityChange}
                      className="input-saas"
                    />
                  </div>

                  {/* Email */}
                  <div className="space-y-2">
                    <label className="label-saas">📧 {{fr: 'E-mail de récupération', ar: 'البريد الإلكتروني للاستعادة'}[lang]}</label>
                    <input
                      type="email"
                      name="email"
                      value={securityData.email}
                      onChange={handleSecurityChange}
                      className="input-saas"
                    />
                  </div>

                  {/* New Password */}
                  <div className="space-y-2">
                    <label className="label-saas">🔐 {{fr: 'Nouveau mot de passe', ar: 'كلمة المرور الجديدة'}[lang]}</label>
                    <input
                      type="password"
                      name="newPassword"
                      value={securityData.newPassword}
                      onChange={handleSecurityChange}
                      placeholder="••••••••"
                      className="input-saas"
                    />
                  </div>

                  {/* Confirm Password */}
                  <div className="space-y-2">
                    <label className="label-saas">🔐 {{fr: 'Confirmer le mot de passe', ar: 'تأكيد كلمة المرور'}[lang]}</label>
                    <input
                      type="password"
                      name="confirmPassword"
                      value={securityData.confirmPassword}
                      onChange={handleSecurityChange}
                      placeholder="••••••••"
                      className="input-saas"
                    />
                  </div>

                  {/* Save Button */}
                  <div className="flex gap-3 pt-6 border-t border-saas-border">
                    <button
                      type="button"
                      className="flex-1 py-3 px-4 rounded-lg font-bold text-sm bg-white border-2 border-saas-border hover:bg-saas-bg-light transition-colors text-saas-text-main"
                    >
                      {{fr: 'Annuler', ar: 'إلغاء'}[lang]}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 btn-saas-primary py-3"
                    >
                      {{fr: 'Mettre à jour', ar: 'تحديث'}[lang]}
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          )}

          {/* WHATSAPP TAB */}
          {activeTab === 'whatsapp' && (
            <motion.div
              key="whatsapp"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="bg-white rounded-[2rem] shadow-lg border border-saas-border overflow-hidden"
            >
              <div className="p-6 border-b border-saas-border bg-linear-to-r from-green-500 to-green-600 text-white">
                <h2 className="text-2xl font-black uppercase tracking-tighter flex items-center gap-3">
                  💬 {{fr: 'Connexion WhatsApp', ar: 'ربط واتساب'}[lang]}
                </h2>
                <p className="text-white/80 text-xs font-bold mt-1">
                  {{fr: 'Envoi automatique et gratuit des documents depuis le WhatsApp de l\'agence', ar: 'إرسال تلقائي ومجاني للمستندات من واتساب الوكالة'}[lang]}
                </p>
              </div>

              {/* Serveur WhatsApp gratuit */}
              <div className="p-8 space-y-4 border-b border-saas-border">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="font-black text-saas-text-main">
                    🟢 {{fr: 'WhatsApp de l\'agence (gratuit)', ar: 'واتساب الوكالة (مجاني)'}[lang]}
                  </h3>
                  <button
                    type="button"
                    onClick={() => loadWaServer()}
                    disabled={waServerLoading}
                    className="py-2 px-4 rounded-xl text-sm font-bold bg-white border-2 border-green-500 text-green-600 hover:bg-green-50 disabled:opacity-50 flex items-center gap-2"
                  >
                    {waServerLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {{fr: 'Actualiser', ar: 'تحديث'}[lang]}
                  </button>
                </div>

                {!waServer ? (
                  <p className="text-sm text-saas-text-muted flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {{fr: 'Vérification du serveur… (jusqu\'à 1 min s\'il était en veille)', ar: 'جارٍ التحقق من الخادم…'}[lang]}</p>
                ) : !waServer.configured ? (
                  <p className="p-4 rounded-xl bg-amber-50 border-2 border-amber-200 text-sm text-amber-900">
                    {{fr: 'Serveur non configuré : ajoutez WA_SERVER_URL et WA_SERVER_KEY dans Vercel puis redéployez.', ar: 'الخادم غير مُهيأ: أضف WA_SERVER_URL و WA_SERVER_KEY في Vercel ثم أعد النشر.'}[lang]}
                  </p>
                ) : waServer.connected ? (
                  <div className="p-4 rounded-xl bg-green-50 border-2 border-green-200 flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <p className="font-bold text-green-800">✅ {{fr: 'Connecté', ar: 'متصل'}[lang]} : <span dir="ltr">+{waServer.number}</span></p>
                      <p className="text-xs text-green-700">{{fr: 'Les documents partent automatiquement depuis ce numéro, sans frais.', ar: 'تُرسل المستندات تلقائيًا من هذا الرقم مجانًا.'}[lang]}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => { if (window.confirm(lang === 'fr' ? 'Déconnecter ce numéro WhatsApp du serveur ?' : 'فصل رقم واتساب هذا عن الخادم؟')) loadWaServer('logout'); }}
                      disabled={waServerLoading}
                      className="py-2 px-4 rounded-xl text-sm font-bold bg-white border-2 border-red-300 text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      {{fr: 'Changer de numéro', ar: 'تغيير الرقم'}[lang]}
                    </button>
                  </div>
                ) : waServer.qr ? (
                  <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-xl bg-slate-50 border-2 border-slate-200">
                    <img src={waServer.qr} alt="QR WhatsApp" className="w-56 h-56 bg-white p-2 rounded-lg" />
                    <div className="text-sm text-saas-text-main space-y-1">
                      <p className="font-bold">{{fr: 'Scannez avec le téléphone de l\'agence :', ar: 'امسح بهاتف الوكالة:'}[lang]}</p>
                      <p>1. {{fr: 'Ouvrez WhatsApp', ar: 'افتح واتساب'}[lang]}</p>
                      <p>2. {{fr: 'Appareils connectés → Connecter un appareil', ar: 'الأجهزة المرتبطة ← ربط جهاز'}[lang]}</p>
                      <p>3. {{fr: 'Scannez ce QR code (il se renouvelle tout seul)', ar: 'امسح رمز QR (يتجدد تلقائيًا)'}[lang]}</p>
                    </div>
                  </div>
                ) : (
                  <p className="p-4 rounded-xl bg-amber-50 border-2 border-amber-200 text-sm text-amber-900">
                    {waServer.error || (lang === 'fr' ? 'Serveur en cours de connexion… réessayez dans quelques secondes.' : 'الخادم قيد الاتصال… أعد المحاولة بعد ثوانٍ.')}
                  </p>
                )}
              </div>

              <details className="group">
                <summary className="px-8 py-4 cursor-pointer text-sm font-bold text-saas-text-muted hover:text-saas-text-main select-none">
                  {{fr: 'Méthode officielle Meta (payante, optionnelle)', ar: 'طريقة Meta الرسمية (مدفوعة، اختيارية)'}[lang]}
                </summary>
              <form className="p-8 pt-2 space-y-6" onSubmit={handleSaveWhatsApp}>
                {/* Enable toggle */}
                <label className="flex items-center justify-between gap-3 p-4 bg-green-50 rounded-xl border-2 border-green-200 cursor-pointer">
                  <div>
                    <span className="font-bold text-saas-text-main">
                      {{fr: 'Activer l\'envoi automatique', ar: 'تفعيل الإرسال التلقائي'}[lang]}
                    </span>
                    <p className="text-xs text-saas-text-muted">
                      {{fr: 'Quand désactivé : envoi manuel gratuit (click-to-chat).', ar: 'عند الإيقاف: إرسال يدوي مجاني.'}[lang]}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    name="enabled"
                    checked={whatsappData.enabled}
                    onChange={handleWhatsAppChange}
                    className="w-6 h-6 text-green-600 rounded focus:ring-green-500"
                  />
                </label>

                {/* Business number (display) */}
                <div className="space-y-2">
                  <label className="block font-bold text-saas-text-main">
                    {{fr: 'Numéro WhatsApp Business', ar: 'رقم واتساب للأعمال'}[lang]}
                  </label>
                  <input
                    type="text"
                    name="business_number"
                    value={whatsappData.business_number}
                    onChange={handleWhatsAppChange}
                    placeholder="+213 ..."
                    dir="ltr"
                    className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-green-500 focus:outline-none"
                  />
                </div>

                {/* Phone Number ID */}
                <div className="space-y-2">
                  <label className="block font-bold text-saas-text-main">
                    Phone Number ID *
                  </label>
                  <input
                    type="text"
                    name="phone_number_id"
                    value={whatsappData.phone_number_id}
                    onChange={handleWhatsAppChange}
                    placeholder="123456789012345"
                    dir="ltr"
                    className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-green-500 focus:outline-none font-mono text-sm"
                  />
                </div>

                {/* Access Token */}
                <div className="space-y-2">
                  <label className="block font-bold text-saas-text-main">
                    Access Token *
                  </label>
                  <input
                    type="password"
                    name="access_token"
                    value={whatsappData.access_token}
                    onChange={handleWhatsAppChange}
                    placeholder="EAAG..."
                    dir="ltr"
                    autoComplete="new-password"
                    className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-green-500 focus:outline-none font-mono text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  {/* Default country code */}
                  <div className="space-y-2">
                    <label className="block font-bold text-saas-text-main">
                      {{fr: 'Indicatif pays', ar: 'رمز الدولة'}[lang]}
                    </label>
                    <input
                      type="text"
                      name="default_country_code"
                      value={whatsappData.default_country_code}
                      onChange={handleWhatsAppChange}
                      placeholder="213"
                      dir="ltr"
                      className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-green-500 focus:outline-none font-mono"
                    />
                  </div>
                  {/* Graph version */}
                  <div className="space-y-2">
                    <label className="block font-bold text-saas-text-main">
                      {{fr: 'Version API', ar: 'إصدار API'}[lang]}
                    </label>
                    <input
                      type="text"
                      name="graph_version"
                      value={whatsappData.graph_version}
                      onChange={handleWhatsAppChange}
                      placeholder="v21.0"
                      dir="ltr"
                      className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-green-500 focus:outline-none font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  {/* Template name */}
                  <div className="space-y-2">
                    <label className="block font-bold text-saas-text-main">
                      {{fr: 'Nom du modèle (template)', ar: 'اسم القالب'}[lang]}
                    </label>
                    <input
                      type="text"
                      name="template_name"
                      value={whatsappData.template_name}
                      onChange={handleWhatsAppChange}
                      placeholder="document_delivery"
                      dir="ltr"
                      className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-green-500 focus:outline-none font-mono text-sm"
                    />
                  </div>
                  {/* Template language */}
                  <div className="space-y-2">
                    <label className="block font-bold text-saas-text-main">
                      {{fr: 'Langue du modèle', ar: 'لغة القالب'}[lang]}
                    </label>
                    <select
                      name="template_lang"
                      value={whatsappData.template_lang}
                      onChange={handleWhatsAppChange}
                      className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-green-500 focus:outline-none"
                    >
                      <option value="fr">Français (fr)</option>
                      <option value="ar">العربية (ar)</option>
                      <option value="en">English (en)</option>
                      <option value="ar_DZ">ar_DZ</option>
                    </select>
                  </div>
                </div>

                {/* Help box */}
                <div className="p-4 bg-blue-50 rounded-xl border border-blue-200 text-xs text-blue-900 space-y-1">
                  <p className="font-bold">
                    {{fr: 'Où trouver ces valeurs ?', ar: 'أين تجد هذه القيم؟'}[lang]}
                  </p>
                  <p>1. developers.facebook.com → {{fr: 'créez une app', ar: 'أنشئ تطبيقًا'}[lang]} → WhatsApp.</p>
                  <p>2. {{fr: 'Ajoutez votre numéro WhatsApp Business (dédié, pas sur l\'app WhatsApp normale).', ar: 'أضف رقم واتساب للأعمال (مخصص).'}[lang]}</p>
                  <p>3. {{fr: 'Copiez le', ar: 'انسخ'}[lang]} <b>Phone Number ID</b> + {{fr: 'générez un', ar: 'وأنشئ'}[lang]} <b>Access Token</b> {{fr: 'permanent', ar: 'دائمًا'}[lang]}.</p>
                  <p>4. {{fr: 'Pour envoyer aux clients hors fenêtre 24 h, créez un modèle approuvé avec en-tête DOCUMENT et indiquez son nom ci-dessus.', ar: 'لإرسال المستندات خارج 24 ساعة، أنشئ قالبًا معتمدًا بترويسة DOCUMENT.'}[lang]}</p>
                </div>

                {/* Buttons */}
                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleTestWhatsApp}
                    disabled={testingWa || savingWa}
                    className="flex-1 py-3 px-6 rounded-xl font-bold bg-white border-2 border-green-500 text-green-600 hover:bg-green-50 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {testingWa && <Loader2 className="w-4 h-4 animate-spin" />}
                    {{fr: 'Tester la connexion', ar: 'اختبار الاتصال'}[lang]}
                  </button>
                  <button
                    type="submit"
                    disabled={savingWa || testingWa}
                    className="flex-1 py-3 px-6 rounded-xl font-bold bg-linear-to-r from-green-500 to-green-600 text-white hover:from-green-600 hover:to-green-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {savingWa && <Loader2 className="w-4 h-4 animate-spin" />}
                    {{fr: 'Enregistrer', ar: 'حفظ'}[lang]}
                  </button>
                </div>
              </form>
              </details>
            </motion.div>
          )}

          {/* DATABASE TAB */}
          {activeTab === 'database' && (
            <motion.div
              key="database"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6"
            >
              <div className="bg-white rounded-[2rem] shadow-lg border border-saas-border overflow-hidden">
                <div className="p-6 border-b border-saas-border bg-linear-to-r from-green-500 via-green-600 to-green-700 text-white">
                  <h2 className="text-2xl font-black uppercase tracking-tighter flex items-center gap-3">
                    💾 {{fr: 'Gestion des données', ar: 'إدارة البيانات'}[lang]}
                  </h2>
                </div>

                <div className="p-8 space-y-6">
                  {/* Backup Section */}
                  <div className="bg-green-50 p-6 rounded-xl border border-green-200">
                    <div className="flex items-start justify-between mb-4">
                      <div>
                        <h3 className="font-black text-green-700 text-lg flex items-center gap-2">
                          📤 {{fr: 'Sauvegarder', ar: 'قياس النسخ الاحتياطية'}[lang]}
                        </h3>
                        <p className="text-sm text-green-600 mt-1">
                          {{fr: 'Dernière sauvegarde : ', ar: 'آخر نسخة احتياطية : '}[lang]}<span className="font-bold">{lastBackup}</span>
                        </p>
                      </div>
                    </div>
                    <p className="text-sm text-green-700 mb-4">
                      {{fr: 'Téléchargez une copie complète de vos données au format JSON/SQL.', ar: 'قم بتنزيل نسخة كاملة من بياناتك بصيغة JSON / SQL.'}[lang]}
                    </p>
                    <button
                      onClick={handleExportDatabase}
                      className="btn-saas-primary py-3 px-6"
                    >
                      {{fr: 'Lancer l\'exportation', ar: 'ابدأ التصدير'}[lang]}
                    </button>
                  </div>

                  {/* Restore Section */}
                  <div className="bg-blue-50 p-6 rounded-xl border border-blue-200">
                    <div className="flex items-start justify-between mb-4">
                      <div>
                        <h3 className="font-black text-blue-700 text-lg flex items-center gap-2">
                          📥 {{fr: 'Restaurer une sauvegarde', ar: 'استعادة نسخة احتياطية'}[lang]}
                        </h3>
                      </div>
                    </div>
                    <p className="text-sm text-blue-700 mb-4">
                      {{fr: 'Importez un fichier de sauvegarde pour restaurer vos informations.', ar: 'استيراد ملف نسخة احتياطية لاستعادة معلوماتك.'}[lang]}
                    </p>
                    <div className="flex gap-3">
                      <label className="flex-1">
                        <input
                          type="file"
                          accept=".json,.sql"
                          onChange={handleRestoreDatabase}
                          className="hidden"
                        />
                        <span className="btn-saas-primary py-3 px-6 inline-block cursor-pointer w-full text-center">
                          {{fr: 'Choisir un fichier', ar: 'اختر ملف'}[lang]}
                        </span>
                      </label>
                    </div>
                  </div>

                  {/* Corbeille des réservations (suppression réversible) */}
                  <div className="bg-red-50 p-6 rounded-xl border border-red-200">
                    <div className="flex items-start justify-between mb-4 gap-3">
                      <div>
                        <h3 className="font-black text-red-700 text-lg flex items-center gap-2">
                          🗑️ {{fr: 'Corbeille des réservations', ar: 'سلة حذف الحجوزات'}[lang]}
                        </h3>
                        <p className="text-sm text-red-600 mt-1">
                          {{fr: 'Réservations supprimées. Restaurez-les ou supprimez-les définitivement.', ar: 'الحجوزات المحذوفة. استعدها أو احذفها نهائياً.'}[lang]}
                        </p>
                      </div>
                      <button
                        onClick={loadTrash}
                        disabled={loadingTrash}
                        className="btn-saas-secondary py-2 px-4 text-xs shrink-0 flex items-center gap-2 disabled:opacity-60"
                        title={{fr: 'Actualiser', ar: 'تحديث'}[lang]}
                      >
                        <RefreshCw size={16} className={loadingTrash ? 'animate-spin' : ''} />
                        {{fr: 'Actualiser', ar: 'تحديث'}[lang]}
                      </button>
                    </div>

                    {loadingTrash ? (
                      <div className="flex justify-center py-8">
                        <Loader2 className="animate-spin text-red-500" size={28} />
                      </div>
                    ) : deletedReservations.length === 0 ? (
                      <p className="text-sm text-red-700/70 italic py-6 text-center">
                        {{fr: 'La corbeille est vide.', ar: 'السلة فارغة.'}[lang]}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {deletedReservations.map(r => (
                          <div
                            key={r.id}
                            className="bg-white rounded-xl border border-red-200 p-4 flex flex-col sm:flex-row sm:items-center gap-3"
                          >
                            <div className="flex-1 min-w-0">
                              <p className="font-black text-saas-text-main truncate">
                                {r.clientName} <span className="text-saas-text-muted font-bold">· {r.carLabel}</span>
                              </p>
                              <p className="text-xs text-saas-text-muted mt-0.5">
                                {r.departureDate} → {r.returnDate} · {r.totalPrice.toLocaleString('fr-DZ')} DA
                                {' · '}
                                {{fr: 'Supprimée le', ar: 'حُذفت في'}[lang]} {formatTrashDate(r.deletedAt)}
                              </p>
                            </div>
                            <div className="flex gap-2 shrink-0">
                              <button
                                onClick={() => handleRestoreReservation(r.id)}
                                disabled={trashActionId === r.id}
                                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-bold transition-colors disabled:opacity-60"
                              >
                                {trashActionId === r.id ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                                {{fr: 'Restaurer', ar: 'استعادة'}[lang]}
                              </button>
                              <button
                                onClick={() => setPendingHardDelete({ id: r.id, label: `${r.clientName} · ${r.carLabel}` })}
                                disabled={trashActionId === r.id}
                                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors disabled:opacity-60"
                              >
                                <Trash2 size={15} />
                                {{fr: 'Supprimer définitivement', ar: 'حذف نهائي'}[lang]}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
          </AnimatePresence>
        )}
      </div>

      {/* Confirmation de suppression définitive */}
      <AnimatePresence>
        {pendingHardDelete && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 flex items-start justify-center z-[60] p-4 overflow-y-auto sm:py-8"
            onClick={() => setPendingHardDelete(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 border border-red-200"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-center w-12 h-12 rounded-full bg-red-100 mx-auto mb-4">
                <AlertTriangle className="w-6 h-6 text-red-600" />
              </div>
              <h3 className="text-xl font-black text-slate-900 text-center mb-2">
                {{fr: 'Suppression définitive', ar: 'حذف نهائي'}[lang]}
              </h3>
              <p className="text-slate-600 text-center text-sm mb-1">
                {{fr: 'Cette réservation sera supprimée définitivement et ne pourra plus être restaurée.', ar: 'سيتم حذف هذا الحجز نهائياً ولا يمكن استعادته.'}[lang]}
              </p>
              <p className="text-slate-900 font-bold text-center text-sm mb-6 truncate">{pendingHardDelete.label}</p>
              <div className="flex gap-3">
                <button
                  onClick={() => setPendingHardDelete(null)}
                  className="flex-1 px-4 py-2 border border-slate-200 text-slate-900 rounded-lg font-bold hover:bg-slate-50 transition-colors"
                >
                  {{fr: 'Annuler', ar: 'إلغاء'}[lang]}
                </button>
                <button
                  onClick={confirmHardDelete}
                  disabled={!!trashActionId}
                  className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-bold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {trashActionId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  {{fr: 'Supprimer', ar: 'حذف'}[lang]}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

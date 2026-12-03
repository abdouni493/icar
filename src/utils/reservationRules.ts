/**
 * Règles de réservation du site public (source unique de vérité).
 *
 * Durée minimale de location : une demande de réservation faite depuis le site
 * n'est acceptée qu'à partir de `MIN_RESERVATION_DAYS` jours. La règle est
 * appliquée au widget de recherche du landing, à l'étape « Voiture & dates »
 * du wizard et à l'envoi WhatsApp final — changer la constante ci-dessous
 * suffit à changer le minimum partout.
 */
export const MIN_RESERVATION_DAYS = 5;

/** Nombre de jours facturés entre deux dates `YYYY-MM-DD` (0 si incomplet). */
export const daysBetweenYmd = (from?: string, to?: string): number => {
  if (!from || !to) return 0;
  const a = new Date(`${from}T00:00:00`).getTime();
  const b = new Date(`${to}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  const diff = Math.ceil((b - a) / (1000 * 60 * 60 * 24));
  return diff > 0 ? diff : 0;
};

/** La durée choisie atteint-elle le minimum requis ? */
export const meetsMinReservationDays = (days: number): boolean =>
  days >= MIN_RESERVATION_DAYS;

/** Date de retour minimale (`YYYY-MM-DD`) pour une date de départ donnée. */
export const minReturnYmd = (from?: string): string | undefined => {
  if (!from) return undefined;
  const d = new Date(`${from}T00:00:00`);
  if (Number.isNaN(d.getTime())) return undefined;
  d.setDate(d.getDate() + MIN_RESERVATION_DAYS);
  return d.toISOString().slice(0, 10);
};

/** Message d'avertissement bilingue affiché quand la durée est trop courte. */
export const minDaysMessage = (lang: 'fr' | 'ar'): string =>
  lang === 'fr'
    ? `La durée minimale de location est de ${MIN_RESERVATION_DAYS} jours. Choisissez une période de ${MIN_RESERVATION_DAYS} jours ou plus pour continuer.`
    : `المدة الدنيا للإيجار هي ${MIN_RESERVATION_DAYS} أيام. اختر فترة من ${MIN_RESERVATION_DAYS} أيام أو أكثر للمتابعة.`;

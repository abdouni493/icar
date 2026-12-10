import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Mail, Loader, MessageCircle, Send } from 'lucide-react';
import { Language, ReservationDetails, WhatsAppSettings } from '../types';
import { EmailService } from '../services/emailService';
import { WhatsAppService } from '../services/whatsappService';
import { DatabaseService } from '../services/DatabaseService';

interface SendContractModalProps {
  lang: Language;
  reservation: ReservationDetails;
  onClose: () => void;
}

export const SendContractModal: React.FC<SendContractModalProps> = ({
  lang,
  reservation,
  onClose,
}) => {
  const [clientEmail, setClientEmail] = useState(reservation.client.email || '');
  const [clientPhone, setClientPhone] = useState(reservation.client.phone || '');
  const [countryCode, setCountryCode] = useState(WhatsAppService.DEFAULT_COUNTRY_CODE);
  const [whatsappLoading, setWhatsappLoading] = useState(false);
  const [waSettings, setWaSettings] = useState<WhatsAppSettings | null>(null);
  const [senderEmail, setSenderEmail] = useState('');
  const [templateLang, setTemplateLang] = useState<'fr' | 'ar'>('ar');
  const [documentType, setDocumentType] = useState<'contract' | 'devis' | 'recu' | 'engagement' | 'facture' | 'inspection' | 'reservation'>('contract');
  const [loading, setLoading] = useState(false);
  const [loadingSender, setLoadingSender] = useState(true);
  const [notification, setNotification] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [saveEmailToClient, setSaveEmailToClient] = useState(false);
  // Canal choisi + progression réelle de l'envoi (pour l'animation).
  const [channel, setChannel] = useState<'email' | 'whatsapp'>(reservation.client.email ? 'email' : 'whatsapp');
  const [sendStep, setSendStep] = useState(0);
  const [sendPhase, setSendPhase] = useState<'idle' | 'success'>('idle');

  // Load sender email from website contacts on mount
  useEffect(() => {
    const loadSenderEmail = async () => {
      try {
        setLoadingSender(true);
        const contacts = await DatabaseService.getWebsiteContacts();
        if (contacts.email) {
          setSenderEmail(contacts.email);
        } else {
          setNotification({
            type: 'error',
            message: lang === 'fr' 
              ? 'Email de contact non configuré. Veuillez le configurer dans les paramètres.'
              : 'لم يتم تكوين بريد الاتصال. يرجى تكوينه في الإعدادات.',
          });
        }
      } catch (error) {
        console.error('Error loading sender email:', error);
        setNotification({
          type: 'error',
          message: lang === 'fr' 
            ? 'Erreur lors du chargement de l\'email de contact'
            : 'خطأ في تحميل بريد الاتصال',
        });
      } finally {
        setLoadingSender(false);
      }
    };

    loadSenderEmail();
  }, [lang]);

  // Charge la configuration WhatsApp (envoi automatique via Cloud API).
  useEffect(() => {
    DatabaseService.getWhatsAppSettings()
      .then((s) => {
        setWaSettings(s);
        if (s?.default_country_code) setCountryCode(s.default_country_code);
      })
      .catch((e) => console.warn('getWhatsAppSettings failed', e));
  }, []);

  // Clear notification after 4 seconds
  useEffect(() => {
    if (notification) {
      const timer = setTimeout(() => setNotification(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [notification]);

  const handleSendEmail = async () => {
    // Validate and sanitize email
    const trimmedEmail = clientEmail.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    
    if (!trimmedEmail || !emailRegex.test(trimmedEmail)) {
      setNotification({
        type: 'error',
        message: lang === 'fr' ? 'Veuillez entrer une adresse email valide' : 'يرجى إدخال عنوان بريد إلكتروني صحيح',
      });
      return;
    }

    if (!senderEmail) {
      setNotification({
        type: 'error',
        message: lang === 'fr' 
          ? 'Email de contact non configuré'
          : 'بريد الاتصال غير مكون',
      });
      return;
    }

    try {
      setSendStep(0);
      setSendPhase('idle');
      setLoading(true);
      const documentNames = {
        contract: lang === 'fr' ? 'Contrat' : 'العقد',
        devis: lang === 'fr' ? 'Devis' : 'عرض أسعار',
        recu: lang === 'fr' ? 'Reçu' : 'إيصال',
        engagement: lang === 'fr' ? 'Engagement' : 'التزام',
        facture: lang === 'fr' ? 'Facture' : 'الفاتورة',
        inspection: lang === 'fr' ? 'Inspection' : 'فحص المركبة',
        reservation: lang === 'fr' ? 'Réservation' : 'الحجز'
      };

      setNotification({
        type: 'info',
        message: lang === 'fr' ? `Envoi du ${documentNames[documentType]}...` : `جاري إرسال ${documentNames[documentType]}...`,
      });

      // Generate document HTML based on selected document type
      const htmlContent = await EmailService.generateDocumentHTML(reservation, templateLang, documentType);
      setSendStep(1);
      setTimeout(() => setSendStep((s) => Math.max(s, 2)), 900);

      // Send email via Edge Function with trimmed email
      const result = await EmailService.sendContractEmail({
        clientEmail: trimmedEmail,
        clientName: `${reservation.client.firstName} ${reservation.client.lastName}`,
        reservationId: reservation.id,
        senderEmail,
        htmlContent,
        templateLang,
        documentType,
      });

      if (result.success) {
        // If requested, save email to client record
        if (saveEmailToClient && trimmedEmail !== reservation.client.email) {
          try {
            await DatabaseService.updateClient(reservation.client.id, {
              email: trimmedEmail,
            });
          } catch (updateError) {
            console.error('Error updating client email:', updateError);
            // Don't fail the whole operation if email update fails
          }
        }

        setNotification({
          type: 'success',
          message: lang === 'fr' 
            ? `${documentNames[documentType]} envoyé par email`
            : `تم إرسال ${documentNames[documentType]} بالبريد`,
        });
        setSendStep(3);
        setSendPhase('success');

        // Close modal after success
        setTimeout(() => {
          onClose();
        }, 1800);
      } else {
        setNotification({
          type: 'error',
          message: result.message || (lang === 'fr' ? 'Erreur lors de l\'envoi' : 'خطأ في الإرسال'),
        });
      }
    } catch (error: any) {
      console.error('Error sending email:', error);
      setNotification({
        type: 'error',
        message: error.message || (lang === 'fr' 
          ? 'Erreur lors de l\'envoi du document'
          : 'خطأ في إرسال المستند'),
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSendWhatsApp = async () => {
    const normalized = WhatsAppService.normalizePhone(clientPhone, countryCode);
    if (!WhatsAppService.isValidPhone(normalized)) {
      setNotification({
        type: 'error',
        message: lang === 'fr'
          ? 'Veuillez entrer un numéro WhatsApp valide'
          : 'يرجى إدخال رقم واتساب صحيح',
      });
      return;
    }


    try {
      setSendStep(0);
      setSendPhase('idle');
      setWhatsappLoading(true);
      const documentNames = {
        contract: lang === 'fr' ? 'Contrat' : 'العقد',
        devis: lang === 'fr' ? 'Devis' : 'عرض أسعار',
        recu: lang === 'fr' ? 'Reçu' : 'إيصال',
        engagement: lang === 'fr' ? 'Engagement' : 'التزام',
        facture: lang === 'fr' ? 'Facture' : 'الفاتورة',
        inspection: lang === 'fr' ? 'Inspection' : 'فحص المركبة',
        reservation: lang === 'fr' ? 'Réservation' : 'الحجز'
      };

      setNotification({
        type: 'info',
        message: lang === 'fr'
          ? `Envoi du ${documentNames[documentType]} WhatsApp...`
          : `جاري إرسال ${documentNames[documentType]} واتساب...`,
      });

      const htmlContent = await EmailService.generateDocumentHTML(reservation, templateLang, documentType);
      setSendStep(1);
      setTimeout(() => setSendStep((s) => Math.max(s, 2)), 1200);

      // Enregistre le numéro sur la fiche client si modifié.
      const persistPhone = async () => {
        if (clientPhone && clientPhone !== reservation.client.phone) {
          try {
            await DatabaseService.updateClient(reservation.client.id, { phone: clientPhone });
          } catch (updateError) {
            console.error('Error updating client phone:', updateError);
          }
        }
      };

      {
        // ===== ENVOI AUTOMATIQUE via WhatsApp Cloud API =====
        const result = await WhatsAppService.sendViaCloudAPI({
          settings: (waSettings || {}) as WhatsAppSettings,
          reservation,
          htmlContent,
          clientPhone,
          templateLang,
          documentType,
        });

        if (result.success) {
          await persistPhone();
          setNotification({
            type: 'success',
            message: lang === 'fr'
              ? `${documentNames[documentType]} envoyé sur WhatsApp`
              : `تم إرسال ${documentNames[documentType]} على واتساب`,
          });
          setSendStep(3);
          setSendPhase('success');
          setTimeout(() => onClose(), 1800);
        } else {
          setNotification({
            type: 'error',
            message: result.message || (lang === 'fr' ? 'Erreur WhatsApp' : 'خطأ واتساب'),
          });
        }
      }
    } catch (error: any) {
      console.error('Error sending via WhatsApp:', error);
      setNotification({
        type: 'error',
        message: error.message || (lang === 'fr'
          ? 'Erreur lors de l\'envoi WhatsApp'
          : 'خطأ في إرسال واتساب'),
      });
    } finally {
      setWhatsappLoading(false);
    }
  };

  const channelColor = channel === 'email'
    ? { solid: 'bg-indigo-600 hover:bg-indigo-700', ring: 'focus:ring-indigo-500/30 focus:border-indigo-500', soft: 'bg-indigo-50 text-indigo-700', text: 'text-indigo-600' }
    : { solid: 'bg-emerald-600 hover:bg-emerald-700', ring: 'focus:ring-emerald-500/30 focus:border-emerald-500', soft: 'bg-emerald-50 text-emerald-700', text: 'text-emerald-600' };

  const busy = loading || whatsappLoading;
  const steps = channel === 'email'
    ? [
        lang === 'fr' ? 'Préparation du document' : 'تحضير المستند',
        lang === 'fr' ? 'Génération du PDF' : 'إنشاء ملف PDF',
        lang === 'fr' ? 'Envoi de l\'email' : 'إرسال البريد',
      ]
    : [
        lang === 'fr' ? 'Préparation du document' : 'تحضير المستند',
        lang === 'fr' ? 'Génération du PDF' : 'إنشاء ملف PDF',
        lang === 'fr' ? 'Envoi sur WhatsApp' : 'الإرسال على واتساب',
      ];

  const initials = `${reservation.client.firstName?.[0] || ''}${reservation.client.lastName?.[0] || ''}`.toUpperCase() || '?';
  const canSend = channel === 'email' ? !!clientEmail && !!senderEmail : !!clientPhone;
  const inputBase = `w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-4 transition-all disabled:bg-slate-50 ${channelColor.ring}`;

  return (
    <AnimatePresence>
      <motion.div
        key="backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.25 }}
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40"
        onClick={() => !busy && onClose()}
      />
      <motion.div
        key="modal"
        initial={{ opacity: 0, scale: 0.96, y: 24 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 24 }}
        transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto sm:py-8 pointer-events-none"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
      >
        <div className="relative bg-white rounded-3xl shadow-2xl shadow-slate-900/20 w-full max-w-lg overflow-hidden flex flex-col max-h-[calc(100vh-4rem)] pointer-events-auto">
          {/* Header */}
          <div className="relative px-6 pt-6 pb-5 bg-linear-to-br from-slate-900 via-slate-800 to-indigo-900 text-white">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 shrink-0 rounded-2xl bg-white/10 ring-1 ring-white/20 flex items-center justify-center font-black text-lg">
                  {initials}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-indigo-200">
                    {lang === 'fr' ? 'Envoyer un document' : 'إرسال مستند'}
                  </p>
                  <h2 className="text-lg font-bold truncate">
                    {reservation.client.firstName} {reservation.client.lastName}
                  </h2>
                  <p className="text-xs text-slate-300 truncate">
                    {lang === 'fr' ? 'Réservation' : 'الحجز'} #{String(reservation.id).slice(0, 8)}
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40"
                disabled={busy}
                aria-label={lang === 'fr' ? 'Fermer' : 'إغلاق'}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Channel switch */}
            <div className="mt-5 grid grid-cols-2 p-1 rounded-2xl bg-white/10 ring-1 ring-white/10">
              {(['email', 'whatsapp'] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => setChannel(c)}
                  disabled={busy}
                  className="relative py-2.5 rounded-xl text-sm font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {channel === c && (
                    <motion.span
                      layoutId="channel-pill"
                      className="absolute inset-0 rounded-xl bg-white shadow"
                      transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                    />
                  )}
                  <span className={`relative flex items-center gap-2 ${channel === c ? (c === 'email' ? 'text-indigo-700' : 'text-emerald-700') : 'text-white/80'}`}>
                    {c === 'email' ? <Mail className="w-4 h-4" /> : <MessageCircle className="w-4 h-4" />}
                    {c === 'email' ? 'Email' : 'WhatsApp'}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Content */}
          <div className="p-6 space-y-6 overflow-y-auto custom-scrollbar">
            {/* 1. Document */}
            <section className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] flex items-center justify-center">1</span>
                {lang === 'fr' ? 'Document' : 'المستند'}
              </h3>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {[
                  { id: 'contract', label: lang === 'fr' ? 'Contrat' : 'عقد', icon: '📄' },
                  { id: 'facture', label: lang === 'fr' ? 'Facture' : 'فاتورة', icon: '🧾' },
                  { id: 'recu', label: lang === 'fr' ? 'Reçu' : 'إيصال', icon: '💳' },
                  { id: 'devis', label: lang === 'fr' ? 'Devis' : 'عرض أسعار', icon: '📋' },
                  { id: 'reservation', label: lang === 'fr' ? 'Réservation' : 'الحجز', icon: '📅' },
                  { id: 'engagement', label: lang === 'fr' ? 'Engagement' : 'التزام', icon: '🤝' },
                  { id: 'inspection', label: lang === 'fr' ? 'Inspection' : 'فحص', icon: '🔍' },
                ].map((doc) => {
                  const active = documentType === doc.id;
                  return (
                    <motion.button
                      key={doc.id}
                      whileTap={{ scale: 0.96 }}
                      onClick={() => setDocumentType(doc.id as typeof documentType)}
                      disabled={busy}
                      className={`relative flex flex-col items-center gap-1 py-3 px-2 rounded-2xl border text-xs font-semibold transition-all disabled:opacity-50 ${
                        active
                          ? `border-transparent ring-2 ${channel === 'email' ? 'ring-indigo-500 bg-indigo-50 text-indigo-800' : 'ring-emerald-500 bg-emerald-50 text-emerald-800'}`
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-xl leading-none">{doc.icon}</span>
                      {doc.label}
                    </motion.button>
                  );
                })}
              </div>
            </section>

            {/* 2. Langue */}
            <section className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] flex items-center justify-center">2</span>
                {lang === 'fr' ? 'Langue du document' : 'لغة المستند'}
              </h3>
              <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100">
                {([['fr', '🇫🇷 Français'], ['ar', '🇩🇿 العربية']] as const).map(([code, label]) => (
                  <button
                    key={code}
                    onClick={() => setTemplateLang(code)}
                    disabled={busy}
                    className="relative py-2.5 rounded-xl text-sm font-bold disabled:opacity-60"
                  >
                    {templateLang === code && (
                      <motion.span layoutId="lang-pill" className="absolute inset-0 rounded-xl bg-white shadow-sm" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />
                    )}
                    <span className={`relative ${templateLang === code ? 'text-slate-900' : 'text-slate-500'}`}>{label}</span>
                  </button>
                ))}
              </div>
            </section>

            {/* 3. Destinataire */}
            <section className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] flex items-center justify-center">3</span>
                {lang === 'fr' ? 'Destinataire' : 'المستلم'}
              </h3>
              <AnimatePresence mode="wait" initial={false}>
                {channel === 'email' ? (
                  <motion.div key="email" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.2 }} className="space-y-3">
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-4" />
                      <input
                        type="email"
                        value={clientEmail}
                        onChange={(e) => setClientEmail(e.target.value)}
                        placeholder="client@example.com"
                        disabled={busy}
                        dir="ltr"
                        className={`${inputBase} ps-11`}
                      />
                    </div>
                    {clientEmail && clientEmail !== reservation.client.email && (
                      <label className="flex items-center gap-3 cursor-pointer text-sm text-slate-600">
                        <input
                          type="checkbox"
                          checked={saveEmailToClient}
                          onChange={(e) => setSaveEmailToClient(e.target.checked)}
                          disabled={busy}
                          className="w-4 h-4 rounded accent-indigo-600"
                        />
                        {lang === 'fr' ? 'Enregistrer cet email sur la fiche client' : 'احفظ هذا البريد في ملف العميل'}
                      </label>
                    )}
                    <p className="text-xs text-slate-500 flex items-center gap-2">
                      {loadingSender ? <Loader className="w-3 h-3 animate-spin" /> : <span>↗</span>}
                      {lang === 'fr' ? 'Envoyé depuis' : 'يُرسل من'}{' '}
                      <span className="font-mono text-slate-700 break-all">{loadingSender ? '…' : senderEmail || 'N/A'}</span>
                    </p>
                  </motion.div>
                ) : (
                  <motion.div key="wa" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.2 }} className="space-y-3">
                    <div className="flex gap-2" dir="ltr">
                      <div className={`flex items-center gap-1 px-3 rounded-xl border border-slate-200 bg-slate-50 focus-within:ring-4 ${channelColor.ring}`}>
                        <span className="text-slate-400 font-bold">+</span>
                        <input
                          type="text"
                          value={countryCode}
                          onChange={(e) => setCountryCode(e.target.value.replace(/\D/g, ''))}
                          disabled={busy}
                          className="w-12 bg-transparent focus:outline-none font-mono text-sm text-slate-700"
                          placeholder="213"
                        />
                      </div>
                      <input
                        type="tel"
                        value={clientPhone}
                        onChange={(e) => setClientPhone(e.target.value)}
                        placeholder="0661 23 45 67"
                        disabled={busy}
                        className={`${inputBase} flex-1`}
                      />
                    </div>
                    <p className="text-xs text-slate-500">
                      {lang === 'fr'
                        ? 'Le PDF est envoyé directement sur le WhatsApp du client.'
                        : 'يُرسل ملف PDF مباشرة إلى واتساب العميل.'}
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>

            {/* Error / info */}
            <AnimatePresence>
              {notification && notification.type === 'error' && (
                <motion.div
                  key="notification"
                  initial={{ opacity: 0, y: -6, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: 'auto', x: [0, -6, 6, -4, 4, 0] }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.35 }}
                  className="px-4 py-3 rounded-xl bg-red-50 text-red-700 text-sm font-medium ring-1 ring-red-200"
                >
                  {notification.message}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Footer */}
          <div className="p-5 border-t border-slate-100 bg-slate-50/70 flex gap-3">
            <button
              onClick={onClose}
              disabled={busy}
              className="px-5 py-3 rounded-xl font-semibold text-slate-600 hover:bg-slate-200/60 transition-colors disabled:opacity-50"
            >
              {lang === 'fr' ? 'Annuler' : 'إلغاء'}
            </button>
            <motion.button
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.98 }}
              onClick={channel === 'email' ? handleSendEmail : handleSendWhatsApp}
              disabled={busy || !canSend}
              className={`flex-1 py-3 px-4 rounded-xl font-bold text-white shadow-lg transition-colors disabled:opacity-50 disabled:shadow-none flex items-center justify-center gap-2 ${channelColor.solid} ${channel === 'email' ? 'shadow-indigo-600/25' : 'shadow-emerald-600/25'}`}
            >
              <Send className="w-4 h-4" />
              {channel === 'email'
                ? (lang === 'fr' ? 'Envoyer par email' : 'إرسال بالبريد')
                : (lang === 'fr' ? 'Envoyer sur WhatsApp' : 'إرسال على واتساب')}
            </motion.button>
          </div>

          {/* Sending / success overlay */}
          <AnimatePresence>
            {(busy || sendPhase === 'success') && (
              <motion.div
                key="overlay"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25 }}
                className="absolute inset-0 z-10 bg-white/95 backdrop-blur-sm flex flex-col items-center justify-center p-8 text-center"
              >
                {sendPhase === 'success' ? (
                  <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 18 }} className="flex flex-col items-center">
                    <div className={`w-20 h-20 rounded-full flex items-center justify-center ${channel === 'email' ? 'bg-indigo-600' : 'bg-emerald-500'} shadow-xl`}>
                      <svg viewBox="0 0 24 24" className="w-10 h-10 text-white" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                        <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.15, duration: 0.45, ease: 'easeOut' }} />
                      </svg>
                    </div>
                    <p className="mt-5 text-lg font-bold text-slate-900">{notification?.message}</p>
                    <p className="mt-1 text-sm text-slate-500">
                      {channel === 'email' ? clientEmail : `+${WhatsAppService.normalizePhone(clientPhone, countryCode)}`}
                    </p>
                  </motion.div>
                ) : (
                  <div className="w-full max-w-xs">
                    <div className="relative w-20 h-20 mx-auto mb-6">
                      <motion.span
                        className={`absolute inset-0 rounded-full ${channel === 'email' ? 'bg-indigo-500/20' : 'bg-emerald-500/20'}`}
                        animate={{ scale: [1, 1.5], opacity: [0.6, 0] }}
                        transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
                      />
                      <div className={`absolute inset-0 rounded-full flex items-center justify-center ${channel === 'email' ? 'bg-indigo-600' : 'bg-emerald-500'}`}>
                        <motion.div animate={{ x: [0, 3, 0], y: [0, -3, 0] }} transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}>
                          {channel === 'email' ? <Mail className="w-8 h-8 text-white" /> : <MessageCircle className="w-8 h-8 text-white" />}
                        </motion.div>
                      </div>
                    </div>
                    <ul className="space-y-3 text-start">
                      {steps.map((label, i) => {
                        const done = i < sendStep;
                        const current = i === sendStep;
                        return (
                          <motion.li
                            key={label}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: done || current ? 1 : 0.45, y: 0 }}
                            transition={{ delay: i * 0.08 }}
                            className="flex items-center gap-3 text-sm"
                          >
                            <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-colors duration-300 ${done ? (channel === 'email' ? 'bg-indigo-600' : 'bg-emerald-500') : current ? 'bg-slate-900' : 'bg-slate-200'}`}>
                              {done ? (
                                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                              ) : current ? (
                                <Loader className="w-3.5 h-3.5 text-white animate-spin" />
                              ) : null}
                            </span>
                            <span className={done || current ? 'font-semibold text-slate-800' : 'text-slate-500'}>{label}</span>
                          </motion.li>
                        );
                      })}
                    </ul>
                    <div className="mt-6 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <motion.div
                        className={`h-full rounded-full ${channel === 'email' ? 'bg-indigo-600' : 'bg-emerald-500'}`}
                        initial={{ width: '5%' }}
                        animate={{ width: `${Math.min(95, ((sendStep + 0.6) / steps.length) * 100)}%` }}
                        transition={{ duration: 0.6, ease: 'easeOut' }}
                      />
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};

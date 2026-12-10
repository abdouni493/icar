// @ts-nocheck - Vercel runtime types
//
// Relais vers le serveur WhatsApp gratuit (Render) pour la page Configuration :
// état de la connexion, QR code à scanner, déconnexion. La clé du serveur
// reste côté Vercel (variables WA_SERVER_URL / WA_SERVER_KEY).
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const base = (process.env.WA_SERVER_URL || '').replace(/\/+$/, '');
  const key = process.env.WA_SERVER_KEY;
  if (!base || !key) {
    return res.status(200).json({ configured: false, connected: false });
  }
  const action = String(req.query.action || 'status');
  try {
    if (action === 'logout' && req.method === 'POST') {
      await fetch(`${base}/logout`, { method: 'POST', headers: { 'x-api-key': key }, signal: AbortSignal.timeout(55000) });
      return res.status(200).json({ configured: true, success: true });
    }
    const r = await fetch(`${base}/qr.json`, { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(55000) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(200).json({ configured: true, connected: false, error: d?.error || `Erreur ${r.status}` });
    return res.status(200).json({ configured: true, connected: !!d.connected, number: d.number || null, qr: d.qr || null });
  } catch (e) {
    return res.status(200).json({ configured: true, connected: false, error: `Serveur injoignable : ${e?.message || e}` });
  }
}

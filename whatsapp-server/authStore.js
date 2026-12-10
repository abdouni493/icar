// Sauvegarde CHIFFRÉE de la session WhatsApp dans le stockage Supabase.
// Render (gratuit) efface ses fichiers à chaque redémarrage : sans cela, il
// faudrait rescanner le QR code. Le contenu est chiffré (AES-256-GCM) avec
// API_KEY, qui n'existe que sur le serveur : le fichier stocké est illisible.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Valeurs publiques (clé « anon », déjà présente côté site) ; surchargeables.
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bmwgwmaapiojtwruprzz.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJtd2d3bWFhcGlvanR3cnVwcnp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg1MzUwNTEsImV4cCI6MjEwNDExMTA1MX0.j3rdjtK6h1PonGNIknSnOMwSJRub3FPgi4XOXD_5YNc';
const BUCKET = process.env.SUPABASE_BUCKET || 'documents';

export const remoteEnabled = () => !!(SUPABASE_URL && SUPABASE_KEY);

const key = () => crypto.createHash('sha256').update('icar-wa-auth:' + process.env.API_KEY).digest();
const objectName = () =>
  'wa-session/' + crypto.createHash('sha256').update('name:' + process.env.API_KEY).digest('hex').slice(0, 32) + '.bin';
const objUrl = () => `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${objectName()}`;
const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };

function snapshot(dir) {
  const files = {};
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) files[f] = fs.readFileSync(path.join(dir, f), 'utf8');
  return JSON.stringify(files);
}

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]);
}

function decrypt(buf) {
  const d = crypto.createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

/** Restaure la session sauvegardée dans `dir` (au démarrage). */
export async function restore(dir) {
  if (!remoteEnabled()) return false;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/${objectName()}?t=${Date.now()}`, { headers, cache: 'no-store' });
  if (!r.ok) return false;
  const files = JSON.parse(decrypt(Buffer.from(await r.arrayBuffer())));
  if (!Object.keys(files).length) return false;
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
  lastSaved = snapshot(dir);
  console.log('Session restaurée depuis Supabase (' + Object.keys(files).length + ' fichiers)');
  return true;
}

let lastSaved = '';
let busy = false;
/** Envoie la session si elle a changé. */
export async function save(dir) {
  if (!remoteEnabled() || busy) return;
  const snap = snapshot(dir);
  if (snap === lastSaved || snap === '{}') return;
  busy = true;
  try {
    const r = await fetch(objUrl(), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/octet-stream', 'x-upsert': 'true', 'cache-control': 'max-age=0' },
      body: encrypt(snap),
    });
    if (r.ok) lastSaved = snap; else console.error('Sauvegarde session échouée', r.status, await r.text());
  } finally { busy = false; }
}

/** Supprime la session sauvegardée (téléphone déconnecté). */
export async function clear() {
  lastSaved = '';
  if (!remoteEnabled()) return;
  // Écrase avec une session vide (la suppression n'est pas autorisée).
  await fetch(objUrl(), {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/octet-stream', 'x-upsert': 'true', 'cache-control': 'max-age=0' },
    body: encrypt('{}'),
  }).catch(() => {});
}

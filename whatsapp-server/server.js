// Serveur WhatsApp I-CAR (Baileys, sans navigateur) — tourne sur la VM gratuite.
//   GET  /qr?key=...      page pour scanner le QR code avec le téléphone
//   GET  /status?key=...  état de la connexion (JSON)
//   POST /send            { to, pdfUrl, filename, caption }  (en-tête x-api-key)
import http from 'node:http';
import fs from 'node:fs';
import baileys from '@whiskeysockets/baileys';
const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;
const makeWASocket = baileys.default || baileys.makeWASocket;
import QRCode from 'qrcode';
import pino from 'pino';
import * as remote from './authStore.js';

const PORT = Number(process.env.PORT || 8080);
const API_KEY = process.env.API_KEY;
const AUTH_DIR = process.env.AUTH_DIR || './auth';
if (!API_KEY) { console.error('API_KEY manquant'); process.exit(1); }

let sock = null;
let lastQr = null;
let connected = false;
let me = null;

let restored = false;
async function start() {
  if (!restored) { restored = true; await remote.restore(AUTH_DIR).catch((e) => console.error('Restauration:', e.message)); }
  const { state, saveCreds: saveLocal } = await useMultiFileAuthState(AUTH_DIR);
  const saveCreds = async () => { await saveLocal(); setTimeout(() => remote.save(AUTH_DIR).catch(() => {}), 2000); };
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  sock = makeWASocket({ auth: state, version, logger: pino({ level: 'warn' }), browser: ['I-CAR', 'Chrome', '1.0'], markOnlineOnConnect: false, syncFullHistory: false });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u) => {
    if (u.qr) { lastQr = u.qr; connected = false; }
    if (u.connection === 'open') { connected = true; lastQr = null; me = sock.user?.id?.split(':')[0] || null; console.log('Connecté', me); }
    if (u.connection === 'close') {
      connected = false;
      const code = u.lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        console.log('Déconnecté du téléphone : nouveau QR code');
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        remote.clear();
      }
      setTimeout(start, 3000);
    }
  });
}

function keyOk(req, url) {
  const k = req.headers['x-api-key'] || url.searchParams.get('key');
  return k && k === API_KEY;
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (!keyOk(req, url)) return json(res, 401, { success: false, error: 'Unauthorized' });

    if (url.pathname === '/status') return json(res, 200, { connected, number: me, qrPending: !!lastQr });

    if (url.pathname === '/qr.json') {
      const qr = !connected && lastQr ? await QRCode.toDataURL(lastQr, { width: 300, margin: 1 }) : null;
      return json(res, 200, { connected, number: me, qr });
    }

    if (url.pathname === '/logout' && req.method === 'POST') {
      try { await sock?.logout(); } catch {}
      return json(res, 200, { success: true });
    }

    if (url.pathname === '/qr') {
      let inner;
      if (connected) inner = `<h2>✅ Connecté : +${me}</h2><p>Vous pouvez fermer cette page.</p>`;
      else if (lastQr) inner = `<img src="${await QRCode.toDataURL(lastQr, { width: 320, margin: 1 })}"><p>WhatsApp → Appareils connectés → Connecter un appareil, puis scannez.</p>`;
      else inner = '<p>Préparation du QR code…</p>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>I-CAR WhatsApp</title><body style="font-family:sans-serif;text-align:center;padding:30px">${inner}</body>`);
    }

    if (url.pathname === '/send' && req.method === 'POST') {
      if (!connected) return json(res, 503, { success: false, error: 'WhatsApp non connecté sur le serveur (scannez le QR code).' });
      const { to, pdfUrl, filename, caption } = await readBody(req);
      const phone = String(to || '').replace(/\D/g, '');
      if (!phone || !pdfUrl) return json(res, 400, { success: false, error: 'to et pdfUrl requis' });
      console.log('Envoi vers', phone, pdfUrl);
      // Vérifie que le numéro a WhatsApp (10 s max ; sinon on tente quand même).
      let jid = `${phone}@s.whatsapp.net`;
      try {
        const r = await Promise.race([sock.onWhatsApp(phone), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 10000))]);
        if (Array.isArray(r) && r[0]) {
          if (!r[0].exists) return json(res, 404, { success: false, error: "Ce numéro n'a pas WhatsApp." });
          jid = r[0].jid;
        }
      } catch (e) { console.warn('onWhatsApp:', e.message); }
      // Télécharge le PDF ici (plus fiable que de laisser Baileys le faire).
      const pdfResp = await fetch(pdfUrl);
      if (!pdfResp.ok) return json(res, 400, { success: false, error: `PDF inaccessible (${pdfResp.status})` });
      const pdf = Buffer.from(await pdfResp.arrayBuffer());
      const sent = await sock.sendMessage(jid, {
        document: pdf,
        mimetype: 'application/pdf',
        fileName: filename || 'document.pdf',
        caption: caption || '',
      });
      console.log('Envoyé', phone, sent?.key?.id);
      return json(res, 200, { success: true, messageId: sent?.key?.id || null });
    }

    json(res, 404, { success: false, error: 'Not found' });
  } catch (e) {
    console.error(e);
    json(res, 500, { success: false, error: e.message || 'Erreur serveur' });
  }
}).listen(PORT, () => console.log('Serveur WhatsApp I-CAR sur le port', PORT));

start();
// Sauvegarde régulière des clés de session (elles changent après les envois).
setInterval(() => remote.save(AUTH_DIR).catch(() => {}), 60_000);

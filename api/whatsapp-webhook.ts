// @ts-nocheck - Vercel runtime types
//
// Webhook WhatsApp Cloud API (Meta).
//
// Enregistre l'heure du dernier message reçu de chaque client dans la table
// Supabase (fichiers documents/whatsapp-inbound/<numéro>.json). Quand un client a écrit à l'agence dans les
// dernières 24 h, /api/send-whatsapp peut lui envoyer le document GRATUITEMENT
// (message document simple, sans modèle payant).
//
// GET  : vérification de l'abonnement par Meta (hub.challenge).
// POST : notifications (messages entrants, statuts).

import crypto from 'crypto';

const SUPABASE_URL =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://bmwgwmaapiojtwruprzz.supabase.co';
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJtd2d3bWFhcGlvanR3cnVwcnp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg1MzUwNTEsImV4cCI6MjEwNDExMTA1MX0.j3rdjtK6h1PonGNIknSnOMwSJRub3FPgi4XOXD_5YNc';

// Lecture du corps brut (nécessaire pour vérifier la signature Meta).
export const config = { api: { bodyParser: false } };

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function signatureIsValid(raw, header) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return true; // Vérification optionnelle : activée si la variable est définie.
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  // --- Vérification de l'abonnement (Meta → GET) ---
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expected = process.env.WHATSAPP_VERIFY_TOKEN || 'icar-whatsapp';
    if (mode === 'subscribe' && token === expected) {
      return res.status(200).send(String(challenge ?? ''));
    }
    return res.status(403).send('Forbidden');
  }

  if (req.method !== 'POST') {
    return res.status(405).send('Method not allowed');
  }

  try {
    const raw = await readRawBody(req);
    if (!signatureIsValid(raw, req.headers['x-hub-signature-256'])) {
      return res.status(401).send('Invalid signature');
    }

    const body = raw ? JSON.parse(raw) : {};
    const rows = [];

    for (const entry of body?.entry || []) {
      for (const change of entry?.changes || []) {
        const value = change?.value || {};
        const names = {};
        for (const c of value.contacts || []) {
          if (c?.wa_id) names[c.wa_id] = c?.profile?.name || null;
        }
        for (const m of value.messages || []) {
          const phone = String(m?.from || '').replace(/\D/g, '');
          if (!phone) continue;
          const ts = Number(m?.timestamp) ? new Date(Number(m.timestamp) * 1000) : new Date();
          rows.push({
            phone,
            last_message_at: ts.toISOString(),
          });
        }
      }
    }

    // Un petit fichier JSON par client dans le stockage Supabase (bucket
    // « documents ») : aucune table à créer.
    for (const row of rows) {
      const resp = await fetch(
        `${SUPABASE_URL}/storage/v1/object/documents/whatsapp-inbound/${row.phone}.json`,
        {
          method: 'POST',
          headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
            'Content-Type': 'application/json',
            'x-upsert': 'true',
          },
          body: JSON.stringify({ last_message_at: row.last_message_at }),
        },
      );
      if (!resp.ok) console.error('whatsapp-inbound save failed:', resp.status, await resp.text());
    }

    // Toujours répondre 200 rapidement, sinon Meta renvoie la notification.
    return res.status(200).send('EVENT_RECEIVED');
  } catch (error) {
    console.error('whatsapp-webhook error:', error);
    return res.status(200).send('EVENT_RECEIVED');
  }
}

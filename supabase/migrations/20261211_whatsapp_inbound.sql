-- Derniers messages WhatsApp reçus des clients (alimenté par /api/whatsapp-webhook).
-- Sert à savoir si la fenêtre gratuite de 24 h est ouverte pour un client :
-- si oui, /api/send-whatsapp envoie le document sans modèle payant.
create table if not exists public.whatsapp_inbound (
  phone text primary key,
  name text,
  last_message_at timestamptz not null default now(),
  last_message_text text
);

alter table public.whatsapp_inbound enable row level security;

drop policy if exists "whatsapp_inbound_select" on public.whatsapp_inbound;
create policy "whatsapp_inbound_select" on public.whatsapp_inbound
  for select to anon, authenticated using (true);

drop policy if exists "whatsapp_inbound_insert" on public.whatsapp_inbound;
create policy "whatsapp_inbound_insert" on public.whatsapp_inbound
  for insert to anon, authenticated with check (true);

drop policy if exists "whatsapp_inbound_update" on public.whatsapp_inbound;
create policy "whatsapp_inbound_update" on public.whatsapp_inbound
  for update to anon, authenticated using (true) with check (true);

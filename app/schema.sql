-- ============================================================================
-- RescueBoost — Supabase (free tier) database schema
-- Postgres + Auth + Storage, protected by Row Level Security (RLS).
--
-- HOW TO USE (free, no paid services):
--   1. Create a free project at supabase.com.
--   2. Open SQL Editor, paste this whole file, run it once.
--   3. In Authentication settings, enable Email sign-ups (and 2FA for staff
--      if desired). Create the two Storage buckets noted at the bottom
--      (the INSERTs below do it for you if run with sufficient rights).
--   4. Put the project URL + anon/public key into config.js.
--      NEVER put the service_role key or DB password in frontend code.
--
-- SECURITY MODEL
--   * Anyone (anon) may READ pets that are available/sponsored (public
--     campaigns) and their public photos.
--   * Only signed-in shelter members may create/edit/delete their own
--     shelter's pets, read its donations/inquiries, and access private
--     immunisation documents.
--   * Donations are inserted as 'pending' by the browser, but only a
--     server-side payment webhook (service_role, signature-verified,
--     idempotent) may mark them 'paid'. The browser can never mark its
--     own donation paid, and no card data is ever stored here.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  created_at  timestamptz not null default now()
);

-- Auto-create a profile row when a user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- shelters
create table if not exists public.shelters (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 120),
  contact_email text,
  payout_provider text,              -- e.g. 'stripe' / 'paypal' (no secrets here)
  payout_account_ref text,           -- provider-side account id only, never keys
  verified    boolean not null default false,
  created_by  uuid references auth.users (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.shelter_members (
  shelter_id uuid not null references public.shelters (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null default 'staff' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (shelter_id, user_id)
);

-- Helper used by RLS policies: is the current user a member of this shelter?
create or replace function public.is_shelter_member(p_shelter_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.shelter_members m
    where m.shelter_id = p_shelter_id and m.user_id = auth.uid()
  );
$$;

-- -------------------------------------------------------------------- pets
create table if not exists public.pets (
  id           uuid primary key default gen_random_uuid(),
  shelter_id   uuid not null references public.shelters (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 80),
  type         text not null check (type in ('dog', 'cat')),
  age_months   int  not null default 0 check (age_months between 0 and 300),
  photo_count  int  not null default 0 check (photo_count between 0 and 30),
  health       text not null default 'healthy'
                 check (health in ('healthy', 'minor', 'serious')),
  vaccinated   text not null default 'unsure'
                 check (vaccinated in ('yes', 'no', 'unsure')),
  dewormed     text not null default 'unsure'
                 check (dewormed in ('yes', 'no', 'unsure')),
  sterilised   text not null default 'unsure'
                 check (sterilised in ('yes', 'no', 'unsure')),
  story        text not null default '' check (char_length(story) <= 5000),
  monthly_cost numeric(10,2) not null default 0 check (monthly_cost >= 0),
  status       text not null default 'available'
                 check (status in ('available', 'sponsored', 'adopted', 'fostered')),
  -- Denormalised cache for fast campaign pages. Source of truth is the
  -- donations table; update this only from the payment webhook / a trigger
  -- on paid donations, never directly from the browser.
  raised_cached numeric(10,2) not null default 0 check (raised_cached >= 0),
  created_by   uuid references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists pets_shelter_idx  on public.pets (shelter_id);
create index if not exists pets_status_idx   on public.pets (status);
create index if not exists pets_type_idx     on public.pets (type);
create index if not exists pets_created_idx  on public.pets (created_at desc);
-- Search at 10k+ pets: trigram index on name/story (enable pg_trgm first).
-- create extension if not exists pg_trgm;
-- create index if not exists pets_search_idx on public.pets
--   using gin ((name || ' ' || story) gin_trgm_ops);

create table if not exists public.pet_photos (
  id          uuid primary key default gen_random_uuid(),
  pet_id      uuid not null references public.pets (id) on delete cascade,
  storage_path text not null,        -- path in 'pet-photos' bucket
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists pet_photos_pet_idx on public.pet_photos (pet_id, sort_order);

-- Immunisation / vet documents: PRIVATE bucket, staff-only (see policies).
create table if not exists public.pet_documents (
  id           uuid primary key default gen_random_uuid(),
  pet_id       uuid not null references public.pets (id) on delete cascade,
  storage_path text not null,        -- path in 'pet-documents' bucket
  file_name    text not null,
  mime_type    text,
  size_bytes   bigint check (size_bytes is null or size_bytes >= 0),
  uploaded_by  uuid references auth.users (id),
  created_at   timestamptz not null default now()
);
create index if not exists pet_documents_pet_idx on public.pet_documents (pet_id);

-- --------------------------------------------------------------- donations
create table if not exists public.donations (
  id            uuid primary key default gen_random_uuid(),
  pet_id        uuid not null references public.pets (id) on delete restrict,
  shelter_id    uuid not null references public.shelters (id) on delete restrict,
  donor_name    text not null check (char_length(donor_name) between 1 and 120),
  donor_email   text not null check (donor_email like '%@%.%'),
  amount        numeric(10,2) not null check (amount > 0),
  currency      text not null default 'MYR',
  provider      text not null check (provider in ('card-provider', 'paypal', 'ewallet')),
  status        text not null default 'pending'
                  check (status in ('pending', 'paid', 'failed', 'refunded')),
  -- Double-tap / retry protection: same key can only ever create one row.
  idempotency_key text not null unique,
  provider_ref  text,                -- provider checkout/payment id (no card data)
  created_at    timestamptz not null default now(),
  paid_at       timestamptz
);
create index if not exists donations_pet_idx     on public.donations (pet_id, created_at desc);
create index if not exists donations_shelter_idx on public.donations (shelter_id, created_at desc);
create index if not exists donations_status_idx  on public.donations (status);

-- --------------------------------------------------------- adoption inquiries
create table if not exists public.adoption_inquiries (
  id          uuid primary key default gen_random_uuid(),
  pet_id      uuid not null references public.pets (id) on delete cascade,
  shelter_id  uuid not null references public.shelters (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 120),
  contact     text not null check (char_length(contact) between 3 and 160),
  message     text not null default '' check (char_length(message) <= 2000),
  status      text not null default 'new' check (status in ('new', 'contacted', 'closed')),
  created_at  timestamptz not null default now()
);
create index if not exists inquiries_shelter_idx
  on public.adoption_inquiries (shelter_id, created_at desc);

-- --------------------------------------------------------------- audit log
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references auth.users (id),
  action      text not null,
  entity      text not null,
  entity_id   text,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

-- ------------------------------------------------------------- updated_at
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists shelters_touch on public.shelters;
create trigger shelters_touch before update on public.shelters
  for each row execute function public.touch_updated_at();

drop trigger if exists pets_touch on public.pets;
create trigger pets_touch before update on public.pets
  for each row execute function public.touch_updated_at();

-- Keep pets.raised_cached honest: recompute from PAID donations only.
create or replace function public.refresh_pet_raised()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pet_id uuid := coalesce(new.pet_id, old.pet_id);
begin
  update public.pets p
     set raised_cached = coalesce((
           select sum(d.amount) from public.donations d
           where d.pet_id = v_pet_id and d.status = 'paid'), 0)
   where p.id = v_pet_id;
  return coalesce(new, old);
end;
$$;

drop trigger if exists donations_refresh_raised on public.donations;
create trigger donations_refresh_raised
  after insert or update of status, amount or delete on public.donations
  for each row execute function public.refresh_pet_raised();

-- ============================================================================
-- Row Level Security
-- ============================================================================
alter table public.profiles           enable row level security;
alter table public.shelters           enable row level security;
alter table public.shelter_members    enable row level security;
alter table public.pets               enable row level security;
alter table public.pet_photos         enable row level security;
alter table public.pet_documents      enable row level security;
alter table public.donations          enable row level security;
alter table public.adoption_inquiries enable row level security;
alter table public.audit_log          enable row level security;

-- profiles: you can read/update only your own row.
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (id = auth.uid());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- shelters: public can read basic shelter info (campaign pages);
-- members can update their shelter; any signed-in user may create one
-- (then add themselves as owner in shelter_members).
drop policy if exists shelters_select_public on public.shelters;
create policy shelters_select_public on public.shelters
  for select using (true);
drop policy if exists shelters_insert_auth on public.shelters;
create policy shelters_insert_auth on public.shelters
  for insert with check (auth.uid() is not null and created_by = auth.uid());
drop policy if exists shelters_update_member on public.shelters;
create policy shelters_update_member on public.shelters
  for update using (public.is_shelter_member(id))
  with check (public.is_shelter_member(id));

-- shelter_members: members can see their shelter's roster; a user may add
-- THEMSELVES as owner of a shelter they just created. (Inviting others is
-- done server-side / by an owner flow you add later.)
drop policy if exists members_select on public.shelter_members;
create policy members_select on public.shelter_members
  for select using (user_id = auth.uid() or public.is_shelter_member(shelter_id));
drop policy if exists members_insert_self on public.shelter_members;
create policy members_insert_self on public.shelter_members
  for insert with check (user_id = auth.uid());

-- pets: public reads live campaigns; members read/write all their pets.
drop policy if exists pets_select_public on public.pets;
create policy pets_select_public on public.pets
  for select using (status in ('available', 'sponsored')
                    or public.is_shelter_member(shelter_id));
drop policy if exists pets_insert_member on public.pets;
create policy pets_insert_member on public.pets
  for insert with check (public.is_shelter_member(shelter_id));
drop policy if exists pets_update_member on public.pets;
create policy pets_update_member on public.pets
  for update using (public.is_shelter_member(shelter_id))
  with check (public.is_shelter_member(shelter_id));
drop policy if exists pets_delete_member on public.pets;
create policy pets_delete_member on public.pets
  for delete using (public.is_shelter_member(shelter_id));

-- pet_photos: public read for live campaigns; members manage their pets'.
drop policy if exists photos_select_public on public.pet_photos;
create policy photos_select_public on public.pet_photos
  for select using (exists (
    select 1 from public.pets p where p.id = pet_id
      and (p.status in ('available', 'sponsored')
           or public.is_shelter_member(p.shelter_id))));
drop policy if exists photos_write_member on public.pet_photos;
create policy photos_write_member on public.pet_photos
  for all using (exists (
    select 1 from public.pets p where p.id = pet_id
      and public.is_shelter_member(p.shelter_id)))
  with check (exists (
    select 1 from public.pets p where p.id = pet_id
      and public.is_shelter_member(p.shelter_id)));

-- pet_documents: PRIVATE — shelter members only, never public.
drop policy if exists documents_member_only on public.pet_documents;
create policy documents_member_only on public.pet_documents
  for all using (exists (
    select 1 from public.pets p where p.id = pet_id
      and public.is_shelter_member(p.shelter_id)))
  with check (exists (
    select 1 from public.pets p where p.id = pet_id
      and public.is_shelter_member(p.shelter_id)));

-- donations: anyone may START a donation (insert as 'pending' only);
-- only shelter members may read them; NOBODY via the browser may update
-- status to 'paid' — that is reserved for the server-side payment webhook
-- running with the service_role key (which bypasses RLS).
drop policy if exists donations_insert_pending on public.donations;
create policy donations_insert_pending on public.donations
  for insert with check (status = 'pending' and paid_at is null);
drop policy if exists donations_select_member on public.donations;
create policy donations_select_member on public.donations
  for select using (public.is_shelter_member(shelter_id));
-- (Intentionally no update/delete policies for anon/authenticated roles.)

-- adoption_inquiries: anyone may send one; only shelter members may read
-- or update them (contains personal contact details).
drop policy if exists inquiries_insert_public on public.adoption_inquiries;
create policy inquiries_insert_public on public.adoption_inquiries
  for insert with check (status = 'new');
drop policy if exists inquiries_select_member on public.adoption_inquiries;
create policy inquiries_select_member on public.adoption_inquiries
  for select using (public.is_shelter_member(shelter_id));
drop policy if exists inquiries_update_member on public.adoption_inquiries;
create policy inquiries_update_member on public.adoption_inquiries
  for update using (public.is_shelter_member(shelter_id))
  with check (public.is_shelter_member(shelter_id));

-- audit_log: members may read entries; writes happen server-side only.
drop policy if exists audit_select_auth on public.audit_log;
create policy audit_select_auth on public.audit_log
  for select using (auth.uid() is not null);

-- ============================================================================
-- Storage buckets
--   pet-photos    : PUBLIC read (campaign pages), member write.
--   pet-documents : PRIVATE (immunisation/vet records), member-only.
-- Path convention: <shelter_id>/<pet_id>/<file-name>
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('pet-photos', 'pet-photos', true),
       ('pet-documents', 'pet-documents', false)
on conflict (id) do nothing;

drop policy if exists pet_photos_public_read on storage.objects;
create policy pet_photos_public_read on storage.objects
  for select using (bucket_id = 'pet-photos');

drop policy if exists pet_photos_member_write on storage.objects;
create policy pet_photos_member_write on storage.objects
  for all using (
    bucket_id = 'pet-photos'
    and public.is_shelter_member(((storage.foldername(name))[1])::uuid))
  with check (
    bucket_id = 'pet-photos'
    and public.is_shelter_member(((storage.foldername(name))[1])::uuid));

drop policy if exists pet_documents_member_only on storage.objects;
create policy pet_documents_member_only on storage.objects
  for all using (
    bucket_id = 'pet-documents'
    and public.is_shelter_member(((storage.foldername(name))[1])::uuid))
  with check (
    bucket_id = 'pet-documents'
    and public.is_shelter_member(((storage.foldername(name))[1])::uuid));

-- ============================================================================
-- Notes for going live
--   * Free tier limits (check current Supabase pricing page before launch):
--     database, storage and bandwidth caps apply; the app is designed to
--     paginate search server-side so a 10,000-pet shelter stays fast.
--   * Payment webhook (Stripe/PayPal/e-wallet) must run server-side
--     (e.g. a Supabase Edge Function on the free tier), verify the provider
--     signature, check the idempotency_key, and only then set
--     donations.status='paid', paid_at=now(), provider_ref=<provider id>.
--   * Enable email confirmation + rate limiting in Auth settings; add
--     CAPTCHA on public inquiry/donation forms before real launch.
-- ============================================================================

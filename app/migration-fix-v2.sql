-- RescueBoost consolidated migration + fix v2 (run ONCE in Supabase SQL Editor)
-- Combines migration-live-to-rescueboost.sql with the profiles-role fix
-- found by live E2E test 25 Dec 2026. Non-destructive to existing rows.

-- RescueBoost live-DB migration (run ONCE in Supabase SQL Editor, free tier)
-- Verified 25 Dec 2026: live project already has a DIFFERENT schema
-- (pets/shelters with US seed rows, campaigns/favorites/inquiries/
-- saved_searches/shares/sync_runs/views; NO shelter_members, pet_photos,
-- pet_documents, donations, adoption_inquiries, audit_log; no buckets).
-- This migration is NON-DESTRUCTIVE: it adds missing columns/tables,
-- grants and RLS policies. It does not drop or rewrite existing rows.
-- Existing pets (type 'Dog', status 'adoptable') are mapped by the app.

create extension if not exists pgcrypto;

-- profiles: add columns if the existing table lacks them
alter table public.profiles add column if not exists display_name text not null default '';
alter table public.profiles add column if not exists created_at timestamptz not null default now();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- shelters: add RescueBoost columns
alter table public.shelters add column if not exists contact_email text;
alter table public.shelters add column if not exists payout_provider text;
alter table public.shelters add column if not exists payout_account_ref text;
alter table public.shelters add column if not exists verified boolean not null default false;
alter table public.shelters add column if not exists created_by uuid references auth.users(id);
alter table public.shelters add column if not exists updated_at timestamptz not null default now();

create table if not exists public.shelter_members (
  shelter_id uuid not null references public.shelters(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner','staff')),
  created_at timestamptz not null default now(),
  primary key (shelter_id, user_id)
);

create or replace function public.is_shelter_member(p_shelter_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shelter_members m
                 where m.shelter_id = p_shelter_id and m.user_id = auth.uid());
$$;

-- pets: add RescueBoost columns (no CHECK on existing type/status values)
alter table public.pets add column if not exists age_months int not null default 0;
alter table public.pets add column if not exists photo_count int not null default 0;
alter table public.pets add column if not exists health text not null default 'healthy';
alter table public.pets add column if not exists vaccinated text not null default 'unsure';
alter table public.pets add column if not exists dewormed text not null default 'unsure';
alter table public.pets add column if not exists sterilised text not null default 'unsure';
alter table public.pets add column if not exists story text not null default '';
alter table public.pets add column if not exists monthly_cost numeric(10,2) not null default 0;
alter table public.pets add column if not exists raised_cached numeric(10,2) not null default 0;
alter table public.pets add column if not exists created_by uuid references auth.users(id);

create table if not exists public.pet_photos (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets(id) on delete cascade,
  storage_path text not null, sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.pet_documents (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets(id) on delete cascade,
  storage_path text not null, file_name text not null, mime_type text,
  size_bytes bigint, uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.donations (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets(id) on delete restrict,
  shelter_id uuid not null references public.shelters(id) on delete restrict,
  donor_name text not null, donor_email text not null,
  amount numeric(10,2) not null check (amount > 0),
  currency text not null default 'MYR',
  provider text not null check (provider in ('card-provider','paypal','ewallet')),
  status text not null default 'pending'
    check (status in ('pending','paid','failed','refunded')),
  idempotency_key text not null unique, provider_ref text,
  created_at timestamptz not null default now(), paid_at timestamptz
);
create table if not exists public.adoption_inquiries (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references public.pets(id) on delete cascade,
  shelter_id uuid not null references public.shelters(id) on delete cascade,
  name text not null, contact text not null,
  message text not null default '',
  status text not null default 'new' check (status in ('new','contacted','closed')),
  created_at timestamptz not null default now()
);
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id), action text not null,
  entity text not null, entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.refresh_pet_raised()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_pet_id uuid := coalesce(new.pet_id, old.pet_id);
begin
  update public.pets p set raised_cached = coalesce((
    select sum(d.amount) from public.donations d
    where d.pet_id = v_pet_id and d.status = 'paid'), 0)
  where p.id = v_pet_id;
  return coalesce(new, old);
end; $$;
drop trigger if exists donations_refresh_raised on public.donations;
create trigger donations_refresh_raised
  after insert or update of status, amount or delete on public.donations
  for each row execute function public.refresh_pet_raised();

-- Grants (RLS below is the real gate; without grants PostgREST returns 42501)
grant select on public.shelters, public.pets, public.pet_photos to anon, authenticated;
grant insert, update, delete on public.pets to authenticated;
grant insert, update on public.shelters to authenticated;
grant select, insert on public.shelter_members to authenticated;
grant select, insert, update, delete on public.pet_photos, public.pet_documents to authenticated;
grant insert on public.donations, public.adoption_inquiries to anon, authenticated;
grant select on public.donations, public.adoption_inquiries to authenticated;
grant update on public.adoption_inquiries to authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.audit_log to authenticated;

alter table public.profiles enable row level security;
alter table public.shelters enable row level security;
alter table public.shelter_members enable row level security;
alter table public.pets enable row level security;
alter table public.pet_photos enable row level security;
alter table public.pet_documents enable row level security;
alter table public.donations enable row level security;
alter table public.adoption_inquiries enable row level security;
alter table public.audit_log enable row level security;

drop policy if exists rb_profiles_own on public.profiles;
create policy rb_profiles_own on public.profiles for all
  using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists rb_shelters_select on public.shelters;
create policy rb_shelters_select on public.shelters for select using (true);
drop policy if exists rb_shelters_insert on public.shelters;
create policy rb_shelters_insert on public.shelters for insert
  with check (auth.uid() is not null and created_by = auth.uid());
drop policy if exists rb_shelters_update on public.shelters;
create policy rb_shelters_update on public.shelters for update
  using (public.is_shelter_member(id)) with check (public.is_shelter_member(id));
drop policy if exists rb_members_select on public.shelter_members;
create policy rb_members_select on public.shelter_members for select
  using (user_id = auth.uid() or public.is_shelter_member(shelter_id));
drop policy if exists rb_members_insert_self on public.shelter_members;
create policy rb_members_insert_self on public.shelter_members for insert
  with check (user_id = auth.uid());
drop policy if exists rb_pets_select on public.pets;
create policy rb_pets_select on public.pets for select
  using (status in ('available','sponsored','adoptable')
         or public.is_shelter_member(shelter_id));
drop policy if exists rb_pets_insert on public.pets;
create policy rb_pets_insert on public.pets for insert
  with check (public.is_shelter_member(shelter_id));
drop policy if exists rb_pets_update on public.pets;
create policy rb_pets_update on public.pets for update
  using (public.is_shelter_member(shelter_id))
  with check (public.is_shelter_member(shelter_id));
drop policy if exists rb_pets_delete on public.pets;
create policy rb_pets_delete on public.pets for delete
  using (public.is_shelter_member(shelter_id));
drop policy if exists rb_photos_all on public.pet_photos;
create policy rb_photos_all on public.pet_photos for all
  using (exists (select 1 from public.pets p where p.id = pet_id
                 and (p.status in ('available','sponsored','adoptable')
                      or public.is_shelter_member(p.shelter_id))))
  with check (exists (select 1 from public.pets p where p.id = pet_id
                      and public.is_shelter_member(p.shelter_id)));
drop policy if exists rb_documents_member on public.pet_documents;
create policy rb_documents_member on public.pet_documents for all
  using (exists (select 1 from public.pets p where p.id = pet_id
                 and public.is_shelter_member(p.shelter_id)))
  with check (exists (select 1 from public.pets p where p.id = pet_id
                      and public.is_shelter_member(p.shelter_id)));
-- Browser may only create PENDING donations; only a server webhook
-- (service_role) may mark paid. No update/delete policy on purpose.
drop policy if exists rb_donations_insert on public.donations;
create policy rb_donations_insert on public.donations for insert
  with check (status = 'pending' and paid_at is null);
drop policy if exists rb_donations_select on public.donations;
create policy rb_donations_select on public.donations for select
  using (public.is_shelter_member(shelter_id));
drop policy if exists rb_inquiries_insert on public.adoption_inquiries;
create policy rb_inquiries_insert on public.adoption_inquiries for insert
  with check (status = 'new');
drop policy if exists rb_inquiries_select on public.adoption_inquiries;
create policy rb_inquiries_select on public.adoption_inquiries for select
  using (public.is_shelter_member(shelter_id));
drop policy if exists rb_inquiries_update on public.adoption_inquiries;
create policy rb_inquiries_update on public.adoption_inquiries for update
  using (public.is_shelter_member(shelter_id))
  with check (public.is_shelter_member(shelter_id));
drop policy if exists rb_audit_select on public.audit_log;
create policy rb_audit_select on public.audit_log for select
  using (auth.uid() is not null);

insert into storage.buckets (id, name, public)
values ('pet-photos','pet-photos',true), ('pet-documents','pet-documents',false)
on conflict (id) do nothing;

notify pgrst, 'reload schema';
-- After running: Authentication > Providers > Email: decide email
-- confirmation ON (safer) and tell Sam, so register/login test matches.


-- ===== FIX v2 (25 Dec 2026, after live E2E test) =====
-- Live signup failed: profiles_role_check rejects default role 'adopter',
-- and pets/shelters RescueBoost columns were missing live, so the full
-- migration above must run. This section makes signup work for shelters.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role is null or role in ('adopter','shelter','admin','staff','owner','user'));

-- Drop any other profile-creation triggers on auth.users (the old one
-- inserted role='adopter' and an email-prefix display name), keep only ours.
do $$
declare r record;
begin
  for r in select tgname from pg_trigger
           where tgrelid = 'auth.users'::regclass and not tgisinternal
             and tgname <> 'on_auth_user_created'
  loop
    execute format('drop trigger if exists %I on auth.users', r.tgname);
  end loop;
end $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, role)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data ->> 'display_name', ''), 'shelter')
  on conflict (id) do update
    set email = excluded.email, display_name = excluded.display_name;
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- App inserts pets with type 'dog'/'cat' and status
-- 'available'/'sponsored'/'adopted'/'fostered'; seed rows use
-- 'Dog'/'Cat'/'adoptable'. Remove check constraints that would reject
-- either set (only CHECK constraints mentioning type/status on pets).
do $$
declare r record;
begin
  for r in select conname from pg_constraint
           where conrelid = 'public.pets'::regclass and contype = 'c'
             and (pg_get_constraintdef(oid) ilike '%type%'
                  or pg_get_constraintdef(oid) ilike '%status%')
  loop
    execute format('alter table public.pets drop constraint if exists %I', r.conname);
  end loop;
end $$;

notify pgrst, 'reload schema';
-- Verify after run (should return rows, no error):
-- select photo_count, health, story, monthly_cost from public.pets limit 1;
-- select verified, payout_account_ref from public.shelters limit 1;
-- select id, name, public from storage.buckets;

-- RescueBoost migration-fix-v2 CHUNK 01 OF 07: profiles-shelters-members
-- Run chunks in order 01..07, one paste each. Wait for Success before next.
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

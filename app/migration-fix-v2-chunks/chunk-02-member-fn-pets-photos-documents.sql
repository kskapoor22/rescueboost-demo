-- RescueBoost migration-fix-v2 CHUNK 02 OF 07: member-fn-pets-photos-documents
-- Run chunks in order 01..07, one paste each. Wait for Success before next.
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

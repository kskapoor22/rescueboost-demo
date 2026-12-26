-- RescueBoost migration-fix-v2 CHUNK 03 OF 07: donations-inquiries-audit-trigger
-- Run chunks in order 01..07, one paste each. Wait for Success before next.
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

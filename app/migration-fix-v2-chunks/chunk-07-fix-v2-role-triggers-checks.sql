-- RescueBoost migration-fix-v2 CHUNK 07 OF 07: fix-v2-role-triggers-checks
-- Run chunks in order 01..07, one paste each. Wait for Success before next.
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

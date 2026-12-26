-- RescueBoost migration-fix-v2 CHUNK 04 OF 07: grants-rls-enable
-- Run chunks in order 01..07, one paste each. Wait for Success before next.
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

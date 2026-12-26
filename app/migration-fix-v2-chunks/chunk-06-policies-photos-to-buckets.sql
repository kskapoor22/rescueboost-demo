-- RescueBoost migration-fix-v2 CHUNK 06 OF 07: policies-photos-to-buckets
-- Run chunks in order 01..07, one paste each. Wait for Success before next.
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

-- RescueBoost migration-fix-v2 CHUNK 05 OF 07: policies-profiles-to-pets
-- Run chunks in order 01..07, one paste each. Wait for Success before next.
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

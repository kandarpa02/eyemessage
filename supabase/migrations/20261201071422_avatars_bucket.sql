-- 0003: avatar storage bucket and its owner-scoped policies.
--
-- The bucket is public-read (avatars are shown next to every message and public
-- URLs keep rendering cheap and cacheable). All writes require authentication and
-- are confined to the caller's own folder: avatars/<auth.uid()>/<file>.
-- There is no SELECT policy, so authenticated clients cannot list the bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "Users can upload their own avatar"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~* '\.(jpe?g|png|webp)$'
  );

create policy "Users can update their own avatar files"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~* '\.(jpe?g|png|webp)$'
  );

create policy "Users can delete their own avatar files"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Private storage, step 2. Run ONLY after the private ID upload is live in production: the older
-- guest form uploads straight from the browser and needs these two rules.
-- Afterwards re-run scripts/private-storage-migrate.ts --apply to move any late uploads.
drop policy if exists "Authenticated users can delete d3lw8d_1" on storage.objects; -- a SELECT rule, despite its name
drop policy if exists "authenticated users can upload d3lw8d_0" on storage.objects;

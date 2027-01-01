-- Private storage, step 1. Safe while production still runs the older code: public photo links keep
-- working and every server-side upload/delete uses the service role, which skips these rules.
-- Run scripts/private-storage-migrate.ts --apply first (creates the private buckets, moves files).

-- Visitors without a login can no longer LIST the files in pms-media.
drop policy if exists "public can read d3lw8d_0" on storage.objects;
-- Logged-in users can no longer delete files directly (any company's files were deletable).
drop policy if exists "Authenticated users can delete d3lw8d_0" on storage.objects;

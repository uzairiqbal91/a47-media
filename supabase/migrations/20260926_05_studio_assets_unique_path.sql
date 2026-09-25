-- ENG-831 — one asset row per stored file.
--
-- A clip upload's finalize can arrive twice (a double press, a retry after a lost answer). Both would
-- convert the same upload to the same path; the unique path makes the second insert fail cleanly,
-- and the route answers with the first one's asset. Checked before applying: no duplicate paths on
-- staging or prod.

create unique index if not exists studio_assets_storage_path_uidx on public.studio_assets (storage_path);

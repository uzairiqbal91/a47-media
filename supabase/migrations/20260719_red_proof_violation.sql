-- RED-PROOF ONLY — DO NOT MERGE. DO NOT APPLY TO PROD.
--
-- U3 of the 2026-07-19 batch plan: prove the fresh-replay REVOKE probe actually fails the job.
-- This SECURITY DEFINER function deliberately OMITS the mandatory
-- `REVOKE ... FROM PUBLIC, anon, authenticated; GRANT ... TO service_role` footer, so under the
-- baseline's `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` it arrives granted to anon/authenticated.
-- The next commit reverts this file.
CREATE OR REPLACE FUNCTION public.red_proof_probe_violation()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$ SELECT 1 $$;

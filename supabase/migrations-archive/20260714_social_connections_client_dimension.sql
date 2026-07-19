-- U5 · social_connections gets a client dimension
--
-- The column already exists (uuid, nullable, FK -> client_workspaces). What was
-- never done is the CONSTRAINT: it is still UNIQUE (publisher_id, platform), so
-- one operator can hold exactly one LinkedIn, forever. Publishing for a client is
-- not "unproven" — it is UNREPRESENTABLE. 0 of 20 rows carry a workspace.
--
-- NULLS NOT DISTINCT is load-bearing (PG15+; this project is 17.6).
-- Postgres treats NULLs as distinct in a plain UNIQUE, so
-- (pub, NULL, 'linkedin') could be inserted TWICE — silently destroying the
-- uniqueness guarantee for every existing self-serve connection, which is
-- exactly the population this migration must not break.

BEGIN;

ALTER TABLE public.social_connections
  DROP CONSTRAINT IF EXISTS social_connections_publisher_id_platform_key;

ALTER TABLE public.social_connections
  ADD CONSTRAINT social_connections_publisher_workspace_platform_key
  UNIQUE NULLS NOT DISTINCT (publisher_id, client_workspace_id, platform);

CREATE INDEX IF NOT EXISTS social_connections_client_workspace_idx
  ON public.social_connections (client_workspace_id)
  WHERE client_workspace_id IS NOT NULL;

COMMENT ON COLUMN public.social_connections.client_workspace_id IS
  'NULL = the operator''s own self-serve connection. Non-NULL = a connection held ON BEHALF OF that client workspace. Carried through the OAuth `state` param and written by /api/social/callback — the sole writer.';

COMMIT;

-- Verify:
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conname = 'social_connections_publisher_workspace_platform_key';
--   -> UNIQUE NULLS NOT DISTINCT (publisher_id, client_workspace_id, platform)

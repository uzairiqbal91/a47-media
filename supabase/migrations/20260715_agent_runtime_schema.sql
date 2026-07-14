-- U19/U20/U21 · The agent runtime's own schema, and its own Postgres role.
--
-- HAND-RUN IN PROD BEFORE THE CODE MERGES (R-S1). The integration harness applies it on top of
-- the baseline, so it is testable first.
--
-- ═══ WHY A SEPARATE SCHEMA ═══
--
-- `PostgresSaver.fromConnString(url)` defaults its schema to **public**. On this project that is
-- catastrophic in two directions at once:
--
--   1. `public` is PostgREST-EXPOSED. The checkpoint blob is the agent's ENTIRE serialized state
--      — every message, every brand document it read, every tool result. Put it in `public` and
--      it is one `GET /rest/v1/checkpoints` away from the anon key that ships to the marketing
--      site and 500+ Studio users.
--   2. `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ... TO anon,
--      authenticated` is live on this project. Every table a migration creates in `public` is
--      granted to anon AT CREATION. Not inherited from PUBLIC — attached directly. So even a
--      `REVOKE FROM PUBLIC` would not save it.
--
-- `agent_runtime` is NOT in the project's Exposed Schemas, and nothing below grants anon anything.
--
-- ═══ WHY A SEPARATE ROLE ═══
--
-- This is the FIRST RAW POSTGRES CONNECTION IN THE CODEBASE. Everything else goes through
-- PostgREST, where RLS applies. A Supavisor session-mode connection string authenticates as
-- `postgres` — which BYPASSES RLS on EVERY table: `credits`, `publishers`, `compliance_pieces`,
-- all of them. The agent does not need any of that, and a prompt-injected agent holding a
-- superuser handle is a different category of incident.
--
-- So: `agent_runtime_role`, with USAGE on this schema and NOTHING on public.
--
-- The DSN for it is a NEW secret. R-E1's co-location rule applies: it does not live next to the
-- service-role key.

BEGIN;

CREATE SCHEMA IF NOT EXISTS agent_runtime;

-- ─── The least-privilege role ───
--
-- NOLOGIN here; the password is set out-of-band (see the runbook note at the bottom) so it is
-- never committed. LOGIN is granted with the password.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_runtime_role') THEN
    CREATE ROLE agent_runtime_role NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA agent_runtime TO agent_runtime_role;

-- Explicitly NOT granted: any privilege on `public`. If the agent ever needs a public table it
-- goes through PostgREST with the service client and a route check, like everything else.
REVOKE ALL ON SCHEMA public FROM agent_runtime_role;

-- ═══ U20 · agent_tool_calls — the exactly-once claim ═══
--
-- KTD2, and it is the whole reason U20 exists.
--
-- Trigger's `idempotencyKey` does NOT give exactly-once for a paid tool call. It caches SUCCESS
-- ONLY — the docs are explicit: "when a run with an idempotency key fails, the key is
-- automatically cleared". So the one scenario that costs money (provider charges us -> our task
-- dies before persisting -> retry) is precisely the one it does not cover.
--
-- The guarantee is a DB CAS claim taken BEFORE the provider call, keyed on the STABLE
-- `tool_call_id` the model emitted — never on a per-invocation row id, which is a fresh value on
-- every retry and therefore claims nothing.
CREATE TABLE IF NOT EXISTS agent_runtime.agent_tool_calls (
  -- The model's own id for this tool call. Stable across every retry of the turn. THE key.
  tool_call_id  text PRIMARY KEY,

  task_id       uuid NOT NULL,
  tool_name     text NOT NULL,

  -- pending -> in_flight -> done | failed
  --
  -- The claim is `pending -> in_flight`: a transition to a DIFFERENT state. A same-state CAS
  -- (`SET status='in_flight' WHERE status='in_flight'`) is a no-op that BOTH racers match — this
  -- repo has shipped exactly that bug, and the integration suite reproduces it on purpose.
  status        text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'in_flight', 'done', 'failed')),

  -- The provider's own id, written as soon as we have it. This is what makes a crash between the
  -- provider call and the persist RECOVERABLE rather than a double-charge: the retry finds the
  -- claim, finds this id, and reconciles the result instead of re-spending.
  external_id   text,

  result        jsonb,
  error         text,
  cost_usd      numeric(12,6),

  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_tool_calls_task_idx
  ON agent_runtime.agent_tool_calls (task_id);

-- Stuck claims: a row in_flight for a long time is a task that died mid-call. The reconciler
-- reads these.
CREATE INDEX IF NOT EXISTS agent_tool_calls_inflight_idx
  ON agent_runtime.agent_tool_calls (status, updated_at)
  WHERE status = 'in_flight';

-- ═══ deliverables — what the agent MAKES ═══
--
-- KTD14: this is NOT a second publish spine. A generated image is a `deliverable`. A publishable
-- POST is a `content_output` with a client_workspace_id, flowing through the feed, the review
-- endpoint and assertPublishAllowed() — the one chokepoint U1 unlocked. Deliverables are the raw
-- artifacts; they do not publish.
CREATE TABLE IF NOT EXISTS agent_runtime.deliverables (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id             uuid NOT NULL,
  client_workspace_id uuid,
  tool_call_id        text REFERENCES agent_runtime.agent_tool_calls(tool_call_id) ON DELETE SET NULL,

  kind                text NOT NULL CHECK (kind IN ('image', 'carousel', 'text', 'document')),
  storage_path        text,
  content             jsonb,

  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS deliverables_workspace_idx
  ON agent_runtime.deliverables (client_workspace_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA agent_runtime TO agent_runtime_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent_runtime
  GRANT SELECT, INSERT, UPDATE ON TABLES TO agent_runtime_role;

-- LangGraph's PostgresSaver and PostgresStore create their own tables on first use
-- (`checkpoints`, `checkpoint_writes`, `checkpoint_blobs`, `store`, `store_vectors`). The role
-- needs to be able to create them, once.
GRANT CREATE ON SCHEMA agent_runtime TO agent_runtime_role;

COMMENT ON SCHEMA agent_runtime IS
  'The durable agent runtime. NOT PostgREST-exposed — the checkpoint blob is the agent''s entire serialized state, and public is both exposed and default-granted to anon on this project. Owned by agent_runtime_role, which has NO privileges on public.';
COMMENT ON TABLE agent_runtime.agent_tool_calls IS
  'Exactly-once for paid tool calls (KTD2). CAS-claimed pending->in_flight BEFORE the provider call, keyed on the model''s stable tool_call_id. Trigger''s idempotencyKey caches success only and clears itself on failure — precisely the double-charge path — so the database is the guarantee, not the vendor.';

COMMIT;

-- ─── After running this, out of band ───
--
--   ALTER ROLE agent_runtime_role LOGIN PASSWORD '<generated>';
--
-- Then set AGENT_RUNTIME_DB_URL in Trigger.dev's env (NOT Vercel's, and NOT next to the
-- service-role key — R-E1's co-location rule):
--
--   postgres://agent_runtime_role:<pw>@aws-1-<region>.pooler.supabase.com:5432/postgres
--
-- The `aws-1-` session-mode pooler, port 5432. The direct db.*.supabase.co host is IPv6-ONLY
-- (dig returns an AAAA and no A record), so it is unreachable from Trigger's IPv4 egress. This is
-- measured, not assumed — see supabase/baseline/README.md.
--
-- Verify:
--   SELECT has_schema_privilege('agent_runtime_role', 'public', 'USAGE');            -> f
--   SELECT has_table_privilege('agent_runtime_role', 'public.credits', 'SELECT');    -> f
--   SELECT has_schema_privilege('agent_runtime_role', 'agent_runtime', 'USAGE');     -> t

# Phase 0 migrations — paste-and-run

*Apply these in the Supabase SQL Editor **before** starting the `/goal` run, so it doesn't stall on the third task. Nothing in CI applies migrations to this project — Vercel deploys the app, and nothing deploys the schema.*

---

## It's two migrations, not five

The plan called for five. Checking prod on 2026-07-14 found **three of them are already done or unnecessary**:

| Plan said | Reality |
|---|---|
| Add `agent_tasks.actor_user_id` (U3) | **Not needed.** The actor column already exists as **`triggered_by`** — `uuid NOT NULL`, FK → `auth.users`, and `chat/route.ts:128` already populates it. All 8 rows carry it. The origin plan demanded a new column because *Agency OS's* worker was actor-blind; **ours is not.** |
| Add `social_connections.client_workspace_id` (U5) | **Column already exists** (nullable, FK → `client_workspaces`). But the **constraint was never changed** and **nothing writes it** — 0 of 20 rows carry a workspace. So: constraint swap only. *(This is the same bug as `content_outputs.client_workspace_id`. Someone laid the pipe and never connected it. Twice.)* |
| Baseline schema dump (U7) | **Not a migration.** Needs the Supabase CLI — see below. |
| Drop `document_chunks` (U8) | **Do NOT pre-apply.** It must land *after* the code stops importing `@/lib/rag`, or the build breaks. Leave it to the run. |
| Compliance seed (U2) | Needs you to pick a workspace — see below. |

---

## Run these two, in this order

### 1 — `20260714_social_connections_client_dimension.sql`

Makes publishing *for a client* representable. Today the unique key is `(publisher_id, platform)`, so one operator holds one LinkedIn, forever.

```sql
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
```

> **`NULLS NOT DISTINCT` is not optional.** Postgres treats NULLs as distinct in a plain `UNIQUE`, so without it `(publisher, NULL, 'linkedin')` could be inserted **twice** — silently destroying the uniqueness guarantee for every *existing* self-serve connection, which is precisely the population this must not break. Requires PG15+; prod is **17.6**.

**Verify:**
```sql
SELECT pg_get_constraintdef(oid) FROM pg_constraint
WHERE conname = 'social_connections_publisher_workspace_platform_key';
-- expect: UNIQUE NULLS NOT DISTINCT (publisher_id, client_workspace_id, platform)
```

---

### 2 — `20260714_workspace_cost_ledger.sql`

Greenfield. No cost ledger exists anywhere in this project today.

```sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_cost_ledger (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid REFERENCES public.client_workspaces(id) ON DELETE SET NULL,
  actor_user_id       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  provider            text NOT NULL,
  operation           text NOT NULL,
  cost_usd            numeric(12,6) NOT NULL CHECK (cost_usd >= 0),
  external_id         text,
  task_id             uuid,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_cost_ledger_provider_external_uidx
  ON public.workspace_cost_ledger (provider, external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS workspace_cost_ledger_workspace_time_idx
  ON public.workspace_cost_ledger (client_workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS workspace_cost_ledger_task_idx
  ON public.workspace_cost_ledger (task_id) WHERE task_id IS NOT NULL;

ALTER TABLE public.workspace_cost_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_cost_ledger_staff_select ON public.workspace_cost_ledger;
CREATE POLICY workspace_cost_ledger_staff_select
  ON public.workspace_cost_ledger
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

REVOKE ALL ON public.workspace_cost_ledger FROM anon;

COMMENT ON TABLE public.workspace_cost_ledger IS
  'Provider AND Trigger.dev compute spend, attributed to a client workspace. Records for margin; does not enforce. U22''s per-task spend ceiling reads this — and it must count provider = ''trigger'' rows, or the brake is blind to the resource the durable runtime uncaps. Staff-readable, service-role-writable, anon denied.';

COMMIT;
```

> **RLS is not optional here.** This table holds per-client `cost_usd` — the agency's **margin** — on a database whose anon key ships to the marketing site and 300+ Studio users.
>
> **`provider` must be able to hold `'trigger'`.** A spend ceiling that counts only provider dollars is blind to billed wall-clock, so an agent looping on *free-failing* tool calls burns compute forever and never trips it.

**Verify:**
```sql
SELECT relrowsecurity FROM pg_class WHERE relname = 'workspace_cost_ledger';  -- expect: t
SELECT polname FROM pg_policy WHERE polrelid = 'public.workspace_cost_ledger'::regclass;
```

---

## Two things the `/goal` run still needs from a human

### The baseline schema dump (U7)

`supabase/migrations/` has ~130 incremental deltas and **no baseline** — there is no `CREATE TABLE` for `content_outputs`, `runs` or `publishers` anywhere. So a fresh Postgres container plus "apply the migrations" fails immediately on `ALTER TABLE ... does not exist`, and the whole integration-test harness (which proves the RLS, the CAS claims and the exactly-once billing) can't be built.

This needs the CLI, not the SQL Editor:

```bash
supabase db dump --schema public > supabase/migrations/0000_baseline.sql
```

### The compliance seed (U2)

`compliance_workspace_config` has **zero writers** in `src/` until U10's form exists, so there is no way to mark a workspace regulated — which means U2's regulated branch cannot be exercised *at all* without a hand-written row.

Pure Health is **not** regulated (confirmed 2026-07-14), so this is only needed to *test* the regulated path. Pick any internal workspace and seed it, or let the run surface the SQL when it reaches U2.

---

## What is deliberately NOT here

**`document_chunks` (U8).** The drop must land **after** the code stops importing `@/lib/rag` — 26 files do today, including the wizard's own generation routes and the live feed-embed cron. Drop it early and the build breaks. The run will produce it at the right moment.

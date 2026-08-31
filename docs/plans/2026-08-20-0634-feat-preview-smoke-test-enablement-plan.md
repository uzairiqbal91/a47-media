---
title: Preview Smoke-Test Enablement - Plan
type: feat
date: 2026-08-20
topic: preview-smoke-test-enablement
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: session
execution: code
---

# Preview Smoke-Test Enablement - Plan

## Goal Capsule

- **Objective:** A branch can be smoke-tested end to end on its own Vercel preview deployment — chat, article generation, images, video — before it merges, with zero rows written to the production database and zero client data at risk.
- **Means:** Stamp the originating environment on every agent task so no other environment's cleanup job can settle it (U1); point Preview at the existing `staging` Supabase branch (U2); close the schema drift between staging and production (U3); seed staging with a synthetic operator (U4); make preview self-referencing rather than production-referencing (U5); drive the scheduled jobs on demand against a preview URL, because Vercel will never run them there (U6); write the runbook (U7).
- **Product authority:** Andre Teow, this session (2026-08-20). Scope answers: verify-then-propose; target the existing staging DB; seed via script, not a production copy; keep the branch running, cost accepted; "everything the agent can do" must work.
- **Stop conditions:** A red `main` is a stop-the-line condition. Any DDL against production is hand-run and probed both ways before and after. Surface a genuine blocker rather than guessing.
- **Open blockers:** none. `SUPABASE_STAGING_URL` / `SUPABASE_STAGING_SERVICE_ROLE_KEY` are absent from the local `.env.local` and must be added before U3/U4 can run (the repo's existing staging-script convention already expects these names).

---

## Product Contract

### Summary

Today a preview deployment cannot exercise anything that runs inside the durable agent workflow. A chat turn started on a preview is killed within ~60 seconds by production's reconcile cron, and any queue-backed work (graphics, video, provider polling) is unreachable because Vercel runs scheduled jobs on production only. The result is that every generation change is verified *after* merge, on production, against live client data. This plan makes a preview deployment a genuine pre-merge test environment: its own database, its own callbacks, its own on-demand scheduler, and a guarantee that no other environment reaches in and settles its work.

### Problem Frame

Three independent mechanisms combine, and each one alone is sufficient to break preview smoke-testing.

**1. The Workflow run store is isolated per Vercel environment.** Vendor documentation, not inference: `node_modules/workflow/docs/deploying/world/vercel-world.mdx:31` — the Vercel World "Isolates data per environment (production, preview, development)". A run started by a preview deployment does not exist as far as production is concerned.

**2. Vercel crons run on production deployments only.** `/api/cron/agent-reconcile` therefore executes as production every minute, reads the shared production database, finds a preview-started task sitting in `running`, asks *production's* run store for it, receives `WorkflowRunNotFoundError`, and settles the task `failed` with `last_error_code = 'workflow_run_not_found'` (`src/lib/agent/durable/reconciler.ts:344-360`). The reconciler is behaving correctly: a run in another environment's store is indistinguishable from a run that was pruned, and treating pruning as terminal is what fixed the 17-day cron outage. The defect is that it has no way to tell "not mine" from "gone".

**3. Preview and production share one database.** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` each exist as a single Vercel entry spanning Preview and Production. A preview chat writes real rows into production, spends real credits, and can reach real client workspaces — and then dies.

**The evidence.** Task `ef9d6ab1-5072-463e-823d-4f340ee7b118` was created 2026-08-18 04:28:20Z and settled `failed` at 04:29:12.486Z with `workflow_run_not_found`. Its own workflow then wrote `agent_step_completed` events at 04:29:17 and 04:29:29 — the agent was alive and researching 17 seconds after production declared it dead. Eleven rows carry that error code overall: five are the July wedge (all settled in one batch on 2026-08-13 when the reconciler's getter bug was fixed), and six are fast deaths of 6s, 9.7s, 13.2s, 25.6s, 30.1s and 52.1s on 08-14, 08-16 (×3), 08-17 and 08-18. Production chat is healthy across the same period — on 2026-08-16, 25 turns completed and the 7 failures cluster entirely in the 18:47–18:49 preview window; every turn after 19:15, run on production, completed.

**A fourth mechanism, found while verifying.** Preview's `PUBLIC_BASE_URL` is set to `https://a47media.com` — the production domain. Any callback URL a preview deployment hands to a media provider therefore points at production, so a video job submitted from a preview would complete into production. This has been latent because nothing queue-backed was reachable from preview in the first place.

None of this is a local environment problem. `.env.local` points at production (`cfsktcwxalknmohpuocg`), which is correct for its purpose; changing it cannot affect what a deployed preview does.

### Key Decisions

- **Fix both the guard and the isolation, not one or the other.** (session-settled: user-directed — "whatever actually works", scope "everything the agent can do".) Database separation stops production's cron seeing preview tasks, but leaves preview defenceless the moment anyone points it back at production to reproduce a bug; the environment stamp is a permanent, cheap invariant. The stamp also lands days sooner than the full environment. Governs R1, R2.
- **Staging is the existing Supabase branch `staging` (`tizwxetsanhgrwuzldim`), made persistent — not a new project.** (session-settled: user-directed — "yes, that's the one"; cost accepted.) It is already parented off production, already holds a working schema, and is only lightly drifted. Creating a fresh project would mean rebuilding auth, storage buckets, RLS and 197 functions from scratch. Governs R2, R7.
- **Seed staging with a synthetic operator; never copy production data.** (session-settled: user-selected — "small seed script".) One test login, one workspace, one brand kit, credits. Repeatable, disposable, and no client content leaves production. Governs R4.
- **Drive the scheduled jobs with a script instead of trying to schedule them.** Vercel cannot run crons on a preview and `vercel crons run` only triggers jobs already deployed to production. The endpoints are ordinary authenticated GET routes and `CRON_SECRET` is already scoped to Preview, so a local driver reproduces the scheduler faithfully. Governs R5.
- **Social OAuth *connect* stays production-only.** `LINKEDIN_REDIRECT_URI` and `X_REDIRECT_URI` are registered with the providers as fixed production URLs and cannot be made per-deployment. Posting through an already-seeded connection is testable; establishing a new connection from a preview is not. Governs the R6 boundary.
- **A missing environment stamp means "mine".** Legacy rows and local development carry no stamp, so the guard must treat `NULL` as same-environment. This keeps production behaviour byte-identical to today and makes the change additive rather than a behaviour swap. Governs R1.

### Requirements

**Nobody else settles my work**

- R1. An agent task settled by a reconcile or reap job is only ever settled by the same Vercel environment that started it. Tasks with no recorded environment continue to be treated exactly as they are today.

**Preview has its own world**

- R2. Preview deployments read and write the `staging` Supabase branch. No preview deployment can reach the production database.
- R6. A preview deployment's self-referencing URLs — provider callbacks, internal fetches — resolve to that preview deployment, not to production.
- R7. The staging branch is persistent and cannot be reclaimed as a by-product of git branch cleanup.

**Staging is usable**

- R3. Staging's schema matches production for every table, column and function the agent workflow touches, and a drift check can be re-run on demand.
- R4. A repeatable seed script gives staging one synthetic operator: a login, a workspace, a brand kit, and enough credits to run a full generation. It copies no production rows.

**The scheduler stands in**

- R5. Every scheduled job in `vercel.json` can be triggered on demand against a named preview URL, individually or as a repeating sweep.

**It is written down**

- R8. A runbook states, in plain steps, how to smoke-test a branch on preview end to end, and what preview still cannot prove.

### Key Flows

- F1. **Pre-merge smoke test.**
  - **Trigger:** A branch touching generation is pushed and Vercel builds its preview.
  - **Steps:** The operator opens the preview URL, logs in as the seeded staging operator (per R4), and asks the agent for an article. The task is stamped `preview` (per R1) and written to staging (per R2). Production's reconciler sees nothing. The operator runs the cron driver (per R5) so queue-backed stages advance.
  - **Outcome:** The change is proven before merge; production holds no rows from the test.
  - **Covers R1, R2, R4, R5.**
- F2. **Media generation on preview.**
  - **Trigger:** The smoke test asks for an image or a video.
  - **Steps:** The job is submitted with a callback pointing at the preview deployment (per R6); the driver's sweep ticks the poll and drain endpoints until the job settles in staging.
  - **Outcome:** The full media path is exercised without a production callback and without a production credit charge.
  - **Covers R5, R6.**
- F3. **Someone points preview back at production.**
  - **Trigger:** A developer temporarily repoints Preview at production to reproduce a production-only bug.
  - **Steps:** The task is stamped `preview`; production's reconciler and reaper skip it (per R1).
  - **Outcome:** The 2026-08-16 failure mode cannot recur even without database isolation.
  - **Covers R1.**

### Acceptance Examples

- AE1. **Covers R1.** Given a task row stamped `preview` sitting in `running` with an unresolvable run id, when the reconciler runs as `production`, then the row is not loaded as a candidate and its status is unchanged.
- AE2. **Covers R1.** Given a task row with a `NULL` environment stamp in the same state, when the reconciler runs as `production`, then it is handled exactly as it is today (settled `failed` with `workflow_run_not_found`).
- AE3. **Covers R1.** Given a task stamped `preview` that has been stranded past the reaper's age threshold, when the reaper runs as `production`, then the task and its compute slot are left alone.
- AE4. **Covers R1.** Given a task stamped `preview`, when the reconciler runs *as preview* (driver-triggered against the preview URL), then it is a normal candidate and is reconciled.
- AE5. **Covers R2.** Given a deployed preview, when a chat turn completes, then `agent_tasks` in staging gains a row and `agent_tasks` in production gains none.
- AE6. **Covers R3.** Given the drift check, when it runs against staging and production, then it reports zero differences for the agent-critical table, column and function set, and names any differences it finds.
- AE7. **Covers R4.** Given an empty-of-test-data staging branch, when the seed script runs twice, then exactly one synthetic operator, workspace, brand kit and credit balance exist — the second run is a no-op, not a duplicate.
- AE8. **Covers R4.** Given the seed script pointed at production by mistake, when it runs, then it refuses and exits non-zero without writing.
- AE9. **Covers R5.** Given a preview URL and the shared `CRON_SECRET`, when the driver sweeps, then every path in `vercel.json` is called against that URL and each response status is reported; a wrong or missing secret surfaces as an explicit 401 line rather than a silent skip.
- AE10. **Covers R6.** Given a preview deployment, when the agent builds a callback URL, then it contains the preview deployment host and not `a47media.com`.
- AE11. **Covers R7.** Given the staging branch, when its persistence is queried, then it reports persistent.
- AE12. **Covers R2.** Given a preview deployment, when any server route resolves the Supabase service client, then the resolved project ref is the staging ref — asserted by a health probe, not by reading configuration.

### Success Criteria

- A generation change ships having been proven on a preview first, with the production `agent_tasks` table showing no rows from that test.
- Zero new `workflow_run_not_found` settlements attributable to cross-environment reconciliation after U1 lands (the six fast deaths between 08-14 and 08-18 are the baseline).
- The end-to-end smoke test in the runbook completes in under 15 minutes of operator time.

### Scope Boundaries

- **Establishing a new LinkedIn or X connection from a preview** — impossible without a per-deployment redirect URI registered with the provider; connections are seeded instead.
- **Real social publishing from preview** — reachable once a connection is seeded, but deliberately left behind the existing approval gate; this plan does not loosen it.
- **Making Vercel run crons on preview** — not a platform capability; U6 is the standing substitute.
- **Copying production content into staging** — explicitly rejected; the seed is synthetic.
- **Full schema parity between staging and production** — U3 closes the agent-critical set and adds a re-runnable check; total parity for the whole 98-table surface is not a ship gate.
- **Constraint enforcement behaviour on preview** — `CONSTRAINT_ENFORCEMENT_ENABLED` and `CONSTRAINT_ENFORCEMENT_WORKSPACES` are Production-scoped, so preview runs on `HOUSE_DEFAULT_CONSTRAINTS`. Deliberate and unchanged here; testing enforcement itself stays a production exercise.
- **Rotating the BytePlus webhook secret** — separate live P1, untouched.

### Dependencies / Assumptions

- The `staging` Supabase branch (`tizwxetsanhgrwuzldim`, parent `cfsktcwxalknmohpuocg`, created 2026-07-24) is real, `ACTIVE_HEALTHY`, and already populated: 96 public tables, 15 auth users, 68 `agent_tasks` rows. It is currently `persistent: false`, which is why U2 makes it persistent before anything depends on it.
- Verified drift, staging vs production (2026-08-20): missing table `publish_refusals`; missing columns `news.research_recency` and `brand_kits.watermark`; 190 vs 197 `public` functions; two stale extra `agent_runtime` tables (`agent_tool_calls`, `deliverables`) that production does not have. `agent_runtime.effects` and `agent_runtime.effect_operations` match production exactly, as do all 14 other agent-critical tables checked by column signature.
- Deployment protection is fully disabled on the project (password, SSO and trusted-IP all off), so preview URLs are directly reachable by the cron driver and by provider callbacks. If protection is ever enabled, U6 needs a bypass token.
- `CRON_SECRET` is already scoped to Development, Preview and Production, so the driver needs no new secret.
- The repo already has a staging-script convention using `SUPABASE_STAGING_URL` / `SUPABASE_STAGING_SERVICE_ROLE_KEY` read from `.env.local`, with production requiring an explicit opt-in flag (`scripts/seed-system-font-catalog.ts`, `scripts/seed-ilmu-voice-samples.ts`, `scripts/verify-ai-voice-migration.mjs`). U3 and U4 follow it rather than inventing a new one. These two variables are currently absent from `.env.local` and must be added.
- Supabase charges per running branch (order of a few dollars a month). Cost accepted by the user in this session.
- Chat dispatch is inline, not cron-driven (`src/app/api/agent/[workspaceId]/chat/route.ts:156` calls `dispatchAgentTask` directly), so chat itself needs no scheduler on preview — only the queue-backed stages do.

### Sources / Research

- Vendor: `node_modules/workflow/docs/deploying/world/vercel-world.mdx:31` (per-environment isolation); `node_modules/@workflow/core/dist/runtime/runs.js:20,59,131` (runs carry a `deploymentId`); Workflow DevKit 4.7.0.
- Vercel: cron jobs activate on production deployments only (`vercel.com/docs/cron-jobs/quickstart`, `vercel.com/docs/cli/crons` — `vercel crons run` triggers a job "already deployed to production").
- Code seams (verified 2026-08-20): reconcile cron `src/app/api/cron/agent-reconcile/route.ts`; candidate load and not-found branch `src/lib/agent/durable/reconciler.ts:255-276,344-360`; reaper `src/app/api/cron/reap-stranded-tasks/route.ts:170` (`agent_tasks`) and `:194,218,235,315,350` (`runs`); dispatch and run binding `src/lib/agent/durable/dispatcher.ts:58-88`; task creation via the `create_agent_turn` RPC `src/lib/agent/durable/task-store.ts:108-135`; chat route inline dispatch `src/app/api/agent/[workspaceId]/chat/route.ts:147-160`; base-URL resolution order `src/lib/net/public-base-url.ts:17-40` (`PUBLIC_BASE_URL` wins over `VERCEL_URL`); effects ledger schema access `src/lib/agent/durable/reconciler.ts:401` (`.schema('agent_runtime')`); the cron-on-preview note already written down at `src/app/api/cron/graphics-queue/route.ts:8`.
- Live evidence: production `agent_tasks` / `agent_task_events` queries run 2026-08-20 (11 `workflow_run_not_found` rows; the `ef9d6ab1` post-mortem event trail; the 14-day completed/failed profile); `vercel env ls`; `vercel env pull --environment=preview`; Vercel deployment list for 2026-08-16 showing a preview per hotfix branch; Supabase `list_branches` and cross-branch schema signature comparison.
- Institutional learnings applied: `preview-deployments-cannot-run-agent-chat` (the original observation, corrected and re-verified by this work); `a-read-site-is-not-a-live-caller` (U1 traces to callers, not reads); `two-test-trees-src-scoped-vitest-runs-skip-half` (U1/U6 test placement); `a-mocked-dep-can-silently-disable-a-new-gate` (U1's guard must be proven non-vacuous).

---

## Planning Contract

### Key Technical Decisions

- KTD1. **The environment stamp is a new nullable column on `agent_tasks`, written by the dispatcher, read by the two settling crons.** Task creation goes through the `create_agent_turn` SECURITY DEFINER RPC, so stamping at creation would mean changing a database function and its call contract. Binding is the better seam anyway: the environment that owns the *run* is the one that must reconcile it, and `dispatchAgentTask` already runs immediately after `start(...)` in the same request. One `ALTER TABLE ... ADD COLUMN origin_env text` plus a plain `.update()` in app code, with no RPC signature change. Cites R1.
- KTD2. **The guard is a filter on the candidate query, not a check inside the settle path.** Filtering at load means a foreign-environment task is never a candidate, never counted in the batch, and never bumps `updated_at` — so it cannot displace real work from the head of the 25-row queue. A check inside the settle path would leave the row cycling through every batch forever. The predicate is `origin_env is null or origin_env = <current VERCEL_ENV>`, with the `null` arm making production behaviour identical to today. Cites R1 (AE1, AE2, AE4).
- KTD3. **Environment separation is configuration, not code.** Preview gets its own `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` values by removing the Preview scope from the existing shared entries and adding Preview-only entries. No client factory changes, no branching on `VERCEL_ENV` in application code — a code-level branch would be a second place for the two environments to disagree. Cites R2.
- KTD4. **Preview stops overriding `PUBLIC_BASE_URL` so the existing `VERCEL_URL` fallback takes over.** `resolvePublicBaseUrl` already prefers `PUBLIC_BASE_URL`, then `NEXT_PUBLIC_APP_URL`, then `VERCEL_URL` (`src/lib/net/public-base-url.ts:17-40`). Deleting the Preview-scoped value is a one-line configuration change that makes every preview self-referencing automatically, with no code touched and no risk to production, which keeps its own value. Cites R6 (AE10).
- KTD5. **The drift check is a script that compares live catalogs, not a migration list.** This repo hand-runs DDL routinely, so `supabase_migrations` is not a reliable record of what is actually in either database. The check compares `information_schema` column signatures and `pg_proc` names between the two branches and prints the difference, so it stays true no matter how the DDL arrived. It is re-runnable and becomes the standing answer to "is staging still current?". Cites R3 (AE6).
- KTD6. **The seed script refuses production by default.** Following the repo convention, it targets staging unless `--target=main` is passed, and additionally asserts the resolved project ref is not the production ref before writing — belt and braces, because the failure it prevents is writing synthetic accounts into client data. It is idempotent on a stable synthetic id so repeated runs converge rather than duplicate. Cites R4 (AE7, AE8).
- KTD7. **The cron driver reads `vercel.json` rather than hardcoding a list.** Twenty-four cron paths exist today and the list changes; a hardcoded copy would silently stop covering new jobs. The driver takes a preview URL, reads the paths from `vercel.json`, sends `Authorization: Bearer $CRON_SECRET`, prints one line per job, and supports a repeating sweep so queue-backed work advances over several ticks the way it does in production. Cites R5 (AE9).
- KTD8. **A health route proves which database a deployment is actually talking to.** Configuration can be reviewed and still be wrong; AE12 requires the deployment itself to report the project ref it resolved through the real service-client path. This is the cheap check that catches an env var edited in the wrong scope. Cites R2 (AE12).

### High-Level Technical Design

Two independent barriers stand between a preview turn and production. Either one alone would have prevented the 2026-08-16 failure; both together survive a mistake in the other.

```mermaid
flowchart TB
  subgraph Preview deployment
    PC[Chat request] --> PD[dispatchAgentTask]
    PD --> PR[start workflow - preview run store]
    PD --> PS[stamp origin_env = preview]
  end
  PS --> SDB[(Staging Supabase branch)]
  PR --> PW[Workflow steps]
  PW --> SDB

  subgraph Production deployment
    CR[agent-reconcile cron - every minute] --> Q{Candidate filter}
    RP[reap-stranded-tasks cron] --> Q
  end
  Q --> PDB[(Production Supabase)]
  Q -.->|origin_env = preview: never a candidate| SKIP[Skipped]

  PDB -. no shared rows .- SDB
```

The scheduler that does not exist on preview is replaced by an operator-run driver:

```mermaid
flowchart TB
  OP[Operator: npm run preview:crons -- URL] --> RJ[Read cron paths from vercel.json]
  RJ --> LP[For each path: GET preview URL + Bearer CRON_SECRET]
  LP --> ST{Status}
  ST -->|200| OKL[Report ok + payload summary]
  ST -->|401| AUTH[Report auth failure explicitly - never a silent skip]
  ST -->|other| ERR[Report status and body]
  OKL --> RPT{--watch?}
  RPT -->|yes| WAIT[Sleep one tick, repeat] --> LP
  RPT -->|no| DONE[Exit with a summary table]
```

---

## Implementation Units

### U1. Environment stamp and the cross-environment guard

- **Goal:** No environment can settle another environment's agent task, and today's production behaviour is unchanged for unstamped rows.
- **Requirements:** R1 (AE1, AE2, AE3, AE4).
- **Dependencies:** none. Ships independently of everything else and is valuable on its own.
- **Files:** `src/lib/agent/durable/dispatcher.ts`, `src/lib/agent/durable/reconciler.ts` (candidate load), `src/app/api/cron/reap-stranded-tasks/route.ts` (the `agent_tasks` sweep at :170), `src/lib/agent/durable/__tests__/reconciler-default.test.ts`, plus a reaper test beside the route; one hand-run migration file under the repo's migration directory.
- **Approach:**
  1. DDL: `alter table public.agent_tasks add column if not exists origin_env text` — nullable, no default, no backfill. A default would misattribute the 546 existing rows.
  2. In `dispatchAgentTask`, after a won binding, write `origin_env` from `process.env.VERCEL_ENV` (omit the write entirely when it is unset, i.e. local development, so local rows stay `NULL`).
  3. In the reconciler's candidate load, add `origin_env` to the select and constrain with `.or('origin_env.is.null,origin_env.eq.<current>')`. Resolve `<current>` once, at the top of the deps factory.
  4. Apply the same constraint to the reaper's `agent_tasks` sweep. Leave the `runs` sweeps alone — `runs` rows are not bound to a workflow run store and, once U2 lands, never cross environments.
- **Patterns to follow:** the existing privacy-filter comment style at query sites; the reconciler's own habit of explaining *why* a predicate is shaped the way it is at the point of use.
- **Test scenarios:**
  - Covers AE1. A `preview`-stamped candidate is absent from the batch when the current environment is `production`.
  - Covers AE2. A `NULL`-stamped candidate in the identical state is present in the batch and settles exactly as today.
  - Covers AE4. A `preview`-stamped candidate is present when the current environment is `preview`.
  - Covers AE3. The reaper leaves a `preview`-stamped stranded task and its compute slot untouched when running as `production`.
  - Non-vacuity: mutating the guard to always-true makes at least one test fail (guard against a mocked dependency quietly disabling it).
  - `dispatchAgentTask` writes no `origin_env` when `VERCEL_ENV` is unset.
- **Execution note:** run the full `npm run test:run`; a `src/`-scoped vitest invocation skips the top-level `__tests__/` tree.
- **Verification:** apply the DDL to production by hand, probe the column exists, then confirm from live data that new production tasks carry `origin_env = 'production'` and that the reconcile cron's processed count is unchanged in shape.

### U2. Preview points at staging

- **Goal:** Preview deployments use the staging branch, and the branch cannot be reclaimed.
- **Requirements:** R2 (AE5, AE12), R7 (AE11).
- **Dependencies:** U3 should land first or same-day — pointing preview at a drifted schema produces confusing 400s rather than a clean signal.
- **Files:** Vercel project configuration (no repo files); `src/app/api/internal/env-health/route.ts` (new); a test beside it.
- **Approach:**
  1. Mark the `staging` Supabase branch persistent before anything depends on it.
  2. For each of `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`: remove the Preview scope from the existing shared entry, then add a Preview-only entry carrying the staging values. Use `printf '%s'` rather than `echo` when piping secrets, per the existing env-ops learning.
  3. Add a small authenticated health route that resolves the real service client and reports the project ref it is actually connected to, so AE12 is proven by the deployment rather than by reading configuration.
  4. Leave `AGENT_RUNTIME_DB_URL` scoped as it is — it has no reader in `src/` today; note it for cleanup rather than repointing it blind.
- **Test scenarios:**
  - The health route requires authentication and never returns a key or a DSN, only a ref.
  - The health route reports the ref derived from the live client, not from an environment variable read at module load.
- **Verification:** on the next preview build, the health route reports the staging ref while production reports the production ref; then AE5 — run one chat turn on preview and confirm a new `agent_tasks` row in staging and none in production.

### U3. Close the staging schema drift and make the check re-runnable

- **Goal:** Staging matches production everywhere the agent touches, and drift can be re-measured on demand.
- **Requirements:** R3 (AE6).
- **Dependencies:** none.
- **Files:** `scripts/check-staging-drift.ts` (new); one hand-run catch-up SQL file for staging.
- **Approach:**
  1. Write the drift checker first, so the catch-up is driven by measurement rather than by this document's snapshot: compare `information_schema.columns` signatures per table and `pg_proc` names between staging and production, print differences in both directions, exit non-zero when the agent-critical set differs.
  2. Apply the catch-up to staging: create `publish_refusals`, add `news.research_recency` and `brand_kits.watermark`, and port the seven missing `public` functions. Re-run the checker until the agent-critical set is clean.
  3. Drop the two stale `agent_runtime` tables (`agent_tool_calls`, `deliverables`) only after confirming they have no reader in `src/`; otherwise leave them and let the checker report them as staging-only extras.
- **Test scenarios:**
  - The checker reports a difference when given a table that exists in one branch only.
  - The checker distinguishes staging-only extras from production-only missing items rather than collapsing both into "differs".
  - The checker exits non-zero on an agent-critical difference and zero on a non-critical extra.
- **Verification:** `npx tsx scripts/check-staging-drift.ts` reports a clean agent-critical set.

### U4. Seed the synthetic operator

- **Goal:** One repeatable command gives staging everything needed to log in and run a full generation.
- **Requirements:** R4 (AE7, AE8).
- **Dependencies:** U3 (the seed writes columns the catch-up adds).
- **Files:** `scripts/seed-preview-operator.ts` (new); `package.json` script entry; `.env.example` gains `SUPABASE_STAGING_URL` and `SUPABASE_STAGING_SERVICE_ROLE_KEY`.
- **Approach:**
  1. Follow the existing convention exactly: staging by default from `SUPABASE_STAGING_*`, production only behind `--target=main`, and refuse outright if the resolved ref matches the production ref.
  2. Create, idempotently on a fixed synthetic id: an auth user with a known password, a publisher row, a client workspace with onboarding unlocked, a personal brand kit via `getOrCreatePersonalBrandKitId` (never a direct `brand_kits` write), and a credit balance large enough for a video run.
  3. Print the login credentials and the workspace id at the end; keep them non-secret by construction (a synthetic account in a disposable database).
- **Patterns to follow:** `scripts/seed-ilmu-voice-samples.ts` for the target-flag shape; `src/lib/brand/personal-brand-kit.ts` for brand-kit access.
- **Test scenarios:**
  - Covers AE7. Two consecutive runs leave exactly one operator, workspace, brand kit and credit row.
  - Covers AE8. A run resolving to the production ref refuses and exits non-zero without writing.
  - A run against a staging branch missing the U3 columns fails with a message naming the drift, rather than a raw 400.
- **Verification:** log in to a preview deployment as the seeded operator and reach the dashboard.

### U5. Preview stops impersonating production

- **Goal:** A preview deployment's callbacks come back to that preview.
- **Requirements:** R6 (AE10).
- **Dependencies:** none.
- **Files:** Vercel project configuration; a regression test beside `src/lib/net/__tests__/public-base-url.test.ts`.
- **Approach:** delete the Preview-scoped `PUBLIC_BASE_URL` entry so the existing `VERCEL_URL` fallback resolves. Production's own entry is untouched. Add a test pinning the intended precedence for the preview case so a future re-add is caught.
- **Test scenarios:**
  - Covers AE10. With `PUBLIC_BASE_URL` unset and `VERCEL_URL` set to a preview host, the resolved base URL is that preview host.
  - With both set, `PUBLIC_BASE_URL` still wins — the production case must not regress.
- **Verification:** on a preview build, a submitted media job carries a callback URL on the preview host.

### U6. The cron driver

- **Goal:** Every scheduled job is runnable on demand against a preview URL.
- **Requirements:** R5 (AE9).
- **Dependencies:** none, but only useful once U2 is live.
- **Files:** `scripts/drive-preview-crons.ts` (new); `package.json` script `preview:crons`.
- **Approach:** read the cron paths from `vercel.json`; take the preview URL as an argument; send `Authorization: Bearer ${CRON_SECRET}` from `.env.local`; report one line per job with status and a short payload summary; support `--watch` for a repeating sweep and `--only <path>` for a single job. Report a 401 as an explicit failure line — the failure mode to avoid is a sweep that appears to pass because every call was quietly rejected.
- **Test scenarios:**
  - Covers AE9. All paths present in `vercel.json` appear in the report; a path added to `vercel.json` appears without touching the script.
  - A 401 response produces an explicit failure line and a non-zero exit, not a skip.
  - A missing `CRON_SECRET` refuses to start rather than sending `Bearer undefined` — the same trap the cron routes already guard against.
- **Verification:** run the sweep against a live preview and observe a queued graphics job advance through `awaiting_image` to `rendering` to complete, entirely in staging.

### U7. The runbook

- **Goal:** Andre can run the smoke test without reconstructing any of this.
- **Requirements:** R8.
- **Dependencies:** U1–U6.
- **Files:** `docs/runbooks/preview-smoke-test.md` (new); a pointer line added to `docs/runbooks/agent-workflow-runtime.md`; the `preview-deployments-cannot-run-agent-chat` learning updated to point at the new capability rather than at the prohibition.
- **Approach:** numbered steps — push branch, wait for preview, log in as seeded operator, run the turn, run the driver, read the result from staging. Then a short "what preview still cannot prove" list: social OAuth connect, constraint enforcement, anything depending on real client data, and provider behaviour that is keyed to the production callback host.
- **Verification:** a full pass executed from the runbook alone, timed, to check the under-15-minutes success criterion.

---

## Verification Contract

| Gate | Command / check | Proves |
|---|---|---|
| Unit + integration tests | `npm run test:run` (full run — both test trees) | U1, U2, U5, U6 test scenarios |
| Build | `npm run build` | new route and scripts do not break the build |
| Migration | hand-apply `origin_env` to production, probe the column both ways | U1 DDL live |
| Drift | `npx tsx scripts/check-staging-drift.ts` exits zero on the agent-critical set | R3 / AE6 |
| Seed idempotency | run `seed-preview-operator` twice against staging, then count rows | R4 / AE7 |
| Seed safety | run it resolving to the production ref; expect refusal and non-zero exit | R4 / AE8 |
| Environment isolation | preview health route reports the staging ref; one preview chat turn writes to staging and not production | R2 / AE5, AE12 |
| Callback host | inspect a preview-submitted media job's callback URL | R6 / AE10 |
| Cron driver | sweep against a live preview; a queued job advances to completion in staging | R5 / AE9 |
| Branch persistence | query the branch and confirm persistent | R7 / AE11 |
| Regression baseline | after U1, no new cross-environment `workflow_run_not_found` settlements | Success criterion 2 |

Caveats: exclude any `.claude/worktrees/*` copies from grep-based checks (stale-worktree poisoning). A red `main` is a stop-the-line condition — compare failing test names against `main` before proceeding. GitHub Actions may be billing-blocked; merge on local runs and re-check status, which is known to flip-flop.

---

## Definition of Done

- U1 landed with its guard proven non-vacuous, the `origin_env` migration applied to production, and new production tasks observed carrying the stamp.
- The staging branch is persistent, and the drift checker reports a clean agent-critical set.
- Preview's health route reports the staging ref; one full chat turn run on a preview leaves zero rows in production.
- A media job submitted from a preview carries a preview callback host and is driven to completion in staging by the cron driver.
- The seed script is idempotent and refuses production, both demonstrated.
- `docs/runbooks/preview-smoke-test.md` exists and one full pass has been executed from it end to end.
- The `preview-deployments-cannot-run-agent-chat` learning is updated from "never do this" to the new procedure, keeping the mechanism explanation.
- Follow-ups filed rather than silently dropped: `AGENT_RUNTIME_DB_URL` has no reader in `src/` and should be removed or repointed; deployment protection being off is currently load-bearing for U6 and should be recorded as such.

# A47 Workbench — Resume State (after the Onboarding Lifecycle + Canonical Brand Doc + Chat Overhaul)

*Snapshot: 2026-07-17. **PR #354 is MERGED** to `main`, followed by **#356** (block client writes to the gate columns).*

> **This doc is the RECORD of what #354/#356 shipped — not the task queue.**
> The single handoff doc + canonical pending list is **`2026-07-15-002-run1-resume-state.md`**, and every
> open item is a GitHub issue. Read this one only for the detail of how the onboarding lifecycle works.

## Done — PR #354 (MERGED 2026-07-16) + #356

Implements the plan `docs/plans/2026-07-16-001-feat-client-onboarding-lifecycle-brand-doc-plan.md` (units O1–O8) plus a live-e2e-driven follow-up round. Commits: `67a633c8` (O1–O8), `d69db22a` (unblock e2e), `9a990f87` (409 copy), `aa0e7520` (library + brand cleanup), `f7ff2733` (chat overhaul), `955417fc` (token streaming).

- **Client lifecycle** — `client_workspaces.onboarding_status` (`onboarding`/`onboarded`) + `onboarded_at/by` + `content_language`. A client's life begins in **Mission Control → Add Client** (name only → `onboarding`, creator auto-assigned as AM). Approving the editorial guideline is a **hard gate**: it flips `onboarded`, stamps the approver (CAS), and unlocks the workspace.
- **The guideline is the deliverable; the lens is under the hood.** Generating the House Lens during onboarding **auto-promotes it to Definitive** (no manual lens/Definitive step). The operator only builds & approves the 23-section Editorial Guideline.
- **`rendered_markdown` on save + insert (O2)** — approval now actually reaches the agent (`loadBrandIdentity` reads only the current+approved version).
- **Canonical Brand tab (O3)** — `GET /api/w/[id]/brand-doc` + a rewritten `/w/[id]/brand`: Voice (lens) · the guideline editor (markers + inline edit + approve CAS) · Visual Identity · Brand Sources. Manual colours/guidelines/AI-avatar editors **removed** (colours derive from the scraped `visual_identity` palette, which drives image gen; the guideline supersedes freeform text).
- **Deep-research engine (O5)** — staff-triggered, cost-capped, poll-based (Vercel `after()` + `withAdvisoryLock`); reuses `research_topic` (Tavily/Grok) + revived `extractWebsiteBrand`; merges §17/§18/§19 as `INFERRED_NEEDS_VALIDATION`, **never clobbering a confirmed field**, and un-approves the guideline so re-approval is required. New `brand_research_runs` table.
- **Hard gate (O6)** — `requireOnboarded()` on agent-chat / automations / publish / social-post-generate + the `/w` layout redirect. `/dashboard/clients` retired to redirects (the `api/clients/**` engine untouched).
- **content_language (O7)** — injected into the agent prompt as a "WRITE IN X" directive.
- **Chat overhaul** — SSE anti-buffering headers + `force-dynamic` (fixes "only appears after refresh"); `done`-reconcile against persisted messages; **source citations** (research returns real `sources`; clickable chips; model prompted to cite); **markdown** replies; and **token-by-token streaming** (`streamAssistantTurn` streams content tokens live while reassembling fragmented tool-call deltas — 5 unit tests).
- **Content Library** — list/grid view toggle.

**Verified:** `npm run build` green; `npm run test:run` green (1608+ pass; the only failure is the pre-existing unrelated `compliance-intake` test); `tsc` clean (bar 4 pre-existing unrelated errors); live e2e Tests A–E passed by the operator; chat confirmed working.

**Migrations — APPLIED to prod 2026-07-16** (hand-run, verified): `20260716_client_onboarding_status.sql` (0 existing clients left non-onboarded; berita ks onboarded) and `20260716_brand_research_runs.sql` (RLS on; no TRUNCATE/INSERT for `authenticated`). Also a targeted `am_user_id = created_by` backfill for the in-flight test client `xyz`.

## Post-merge status (2026-07-17)

1. **Interim-window grandfather — RESOLVED, and the sweep is deliberately RETIRED.** #354 is merged and
   prod shows **0 clients stuck `onboarding`**, so the pre-deploy sweep was never needed. Its SQL has been
   **removed rather than left lying around**, on purpose:

   > **🚫 A blanket grandfather sweep is safe only BEFORE the deploy — never after.** Before it, every
   > `onboarding` row is by definition an old-code accident and flipping it is correct. After it,
   > `onboarding` is the **correct** state for a genuine in-progress Add Client, and a sweep would
   > silently unlock a half-onboarded client — handing its unreviewed guideline to the agent, which is
   > the exact bug this release exists to prevent. If a client is ever wrongly locked, **fix that one row
   > by id; never sweep.**

2. **Archive the `xyz` e2e throwaway** — **DONE 2026-07-17** (`0e4d45e6…`, `archived_at` set).
   berita ks `content_language='ms'` — **DONE 2026-07-17** (the #356 trigger permits the service-role write).
3. **Approve the live clients' guidelines** — still open, still the highest-value action left, and
   **bigger than it looked** → **#359**. berita ks / Myco Sports / South Era Network are all unapproved,
   so the agent reads **no** editorial guideline for any real client. But a prod audit (2026-07-17) found
   **zero `confirmed by AM` / `confirmed by interview` fields on all three** — approving today would
   publish ~122 unvalidated machine inferences per client to the agent under a named human approver.

   > **The gate worked; this is it working.** Two berita ks fields prove the point: `section_17.
   > differentiation` asserts a *"speed-first philosophy prioritizing breaking stories over complete
   > accuracy"* (an inferred value judgement), and `section_3.banned_beats` cites *"per client interview"*
   > under an `INFERRED_NEEDS_VALIDATION` marker on a guideline with no interview-confirmed fields
   > (fabricated provenance; isolated, not systemic). **Approve via the UI only** — `approveCurrentVersion`
   > renders `rendered_markdown` from `json_payload` and stamps the signed-in actor; a raw-SQL approve
   > forges attribution *and* leaves `rendered_markdown` NULL (agent reads nothing, row looks approved).
   > Full detail + path: `2026-07-15-002-run1-resume-state.md` §0.

## Pending work

**Tracked as GitHub issues; the canonical queue is `2026-07-15-002-run1-resume-state.md`.** Kept here only
as an index so this doc doesn't drift:

- **#359** — approve the live clients' guidelines (needs a human validation pass first — see above).
  ~~berita ks `content_language='ms'`~~ · ~~archive `xyz`~~ — both done 2026-07-17.
- **#360** — chat polish: citation dates · reconcile-merge-not-replace · "Thinking…" auto-clear ·
  resumable mid-stream retry (today's retry is pre-token only).
- **#361** — fold `requireOnboarded` into `resolveWorkspaceActor` (it's an opt-in second call today).
- **#362** — client-reviewer tier (`canApprove` is already a capability; gated behind #357).
- **#357** — `client_workspaces.owner_all` has no `is_staff` gate (surfaced by #356's review).
- **#315** — CI migration-replay + REVOKE probe self-skip → #354's migrations and #356's trigger are
  **not CI-verified**; the integration suite has never been run against them either.


## Security — confirm before anything else
- `brand_research_runs` (and any new SECURITY DEFINER RPC) MUST keep the full REVOKE footer (`sec-new-01`). Verified live: RLS on, `authenticated` has SELECT only (no TRUNCATE/INSERT), anon denied.
- **Column-level `REVOKE` is a NO-OP** when table-level UPDATE is granted — it is accepted silently and revokes nothing. #354 shipped exactly that mistake on the gate columns; **#356** replaced it with a BEFORE INSERT-OR-UPDATE trigger (service-role only). Use a trigger for server-managed columns, never a column REVOKE.
- Approve attribution is server-verified (`onboarded_by` / `approved_by` = the signed-in staff actor, never client-supplied).
- Research merge writes only `INFERRED/NEEDS_VALIDATION` targets and un-approves — it can never publish unvalidated content as approved.
- Open RLS hole: **#357** — `client_workspaces.owner_all` (the table's only policy) has no `is_staff` predicate, so any signup can create a client workspace. #356's trigger mitigates the forged-gate-column half, not the policy.

## How to resume
**Don't resume from this file — it's the record, not the queue.** Go to
`docs/plans/2026-07-15-002-run1-resume-state.md` (the canonical handoff + pending list) and pick an issue.
**#359** is what actually switches this release on — but read its §0 first: it needs a human validation
pass per client, not a click, and it cannot be scripted.

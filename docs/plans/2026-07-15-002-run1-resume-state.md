# A47 Workbench — Resume State

*Snapshot: 2026-07-17. Everything below is on a green `main`; production healthy.*

This is **the** single handoff doc for picking the work back up. In a new session, point me at this file
(or just say "continue the A47 workbench work") and I'll rebuild the task list from here.

**Every pending item below is tracked as a GitHub issue** — this doc is the map, the issues are the
queue. If you add work, file an issue and link it here.

## Done (for context)

**berita ks Run #1** walked the whole pipeline: onboard → scrape → visual identity → context-aware chat →
live web research → on-brand Malay post → preview → review → internal dry-run publish.
Merged: **#328–#335** (brand-kit per-client, agent reads visual_identity, format_specs content,
`research_topic`, `GROK_SEARCH_MODEL`, Tavily search, preview-before-review, Stage 3a imagery core).

**#338 — native brand graphics + workspace feed/chat redesign (MERGED).** Live testing killed the
Figma-template approach; graphics were reimagined as NATIVE generation and the workspace UX overhauled:
native carousel graphics (`render-native-graphic.ts` + `overlay-slide-text.ts`, Seedream conditioned on
brand refs + a brand-derived text layer, no Figma/`composeSlideServer`); per-slide retry + regenerate
with feedback; client masthead credit; direct brand-reference upload; feed live-updates + chat-scoped
feed (`runs.conversation_id`) + inline click-to-view; chat de-bloat (`TOOL_LABELS`); `/dashboard/library`
retired → per-workspace Content Library.

> **VERIFIED (live A/B):** brand refs DO influence Seedream output, but weakly — its `image` field is
> loose conditioning AND scraped assets are busy YouTube thumbnails (faces/text/logos), poor style refs.
> **The lever is reference QUALITY** → upload clean brand photos. The palette/style TEXT directive carries
> most of the brand look today.

**#340 — reference-quality ranking (MERGED).** `loadClientImageBranding` selects refs by quality: operator
UPLOADS preferred; otherwise scraped, YouTube thumbnails last. (Residual → #345.)

**#341 — unified `loadBrandIdentity` read layer (MERGED).** One `src/lib/brand/brand-identity.ts` is the
single source both the agent prompt and the native-graphics path read (lens + brand kit + visual identity
+ editorial guideline + palette + masthead; image branding opt-in). Byte-for-byte identical prompt. Voice
intentionally still deferred (→ #343).

**#354 — client onboarding lifecycle + canonical brand doc + chat overhaul (MERGED 2026-07-16).**
Full detail: `docs/plans/2026-07-16-002-onboarding-lifecycle-resume-state.md`. Headlines:
- **Client lifecycle** — `client_workspaces.onboarding_status` + `onboarded_at/by` + `content_language`.
  A client begins at **Mission Control → Add Client** (name only; creator auto-assigned AM). Approving the
  editorial guideline is a **hard gate** (CAS): it flips `onboarded`, stamps the approver, unlocks the
  workspace. Existing clients were **grandfathered** `onboarded` (verified: 0 locked).
- **The guideline is the deliverable; the lens is under the hood** — generating the House Lens during
  onboarding auto-promotes it to Definitive. `/dashboard/clients` retired to redirects (the
  `api/clients/**` engine untouched).
- **`rendered_markdown` on save + insert** — approval now actually reaches the agent.
- **Canonical Brand tab** — `GET /api/w/[id]/brand-doc`; Voice · guideline editor (markers, inline edit,
  approve CAS) · Visual Identity · Sources. Manual colours/guidelines/AI-avatar editors removed (colours
  derive from the scraped `visual_identity` palette, which is what actually drives image gen).
- **Deep-research engine** — staff-triggered, cost-capped, poll-based (`after()` + `withAdvisoryLock`);
  merges §17/§18/§19 as `INFERRED_NEEDS_VALIDATION`, never clobbering a confirmed field, and un-approves
  so re-approval is required. New `brand_research_runs` table.
- **Chat overhaul** — SSE anti-buffering + `force-dynamic` (fixed "only appears after refresh"),
  `done`-reconcile against persisted messages, **source citations**, markdown replies, and
  **token-by-token streaming** (`streamAssistantTurn` reassembles fragmented tool-call deltas).
- **Content Library** — list/grid toggle.

**#356 — block client writes to the onboarding gate columns (MERGED).** #354's column-level `REVOKE`
revoked **nothing** (table-level UPDATE implies every column). Replaced with a BEFORE INSERT-OR-UPDATE
trigger rejecting writes to `onboarding_status` / `onboarded_at` / `onboarded_by` / `content_language`
unless service-role. The first draft closed only the UPDATE half — `owner_all` is `client_workspaces`'
only policy (FOR ALL, `created_by = auth.uid()`, no `is_staff`), so any signed-in user could **INSERT** a
workspace born `'onboarded'` with a forged approver. The underlying policy gap is → **#357**.

## Pending work — resume points

### 0. 🔴 Live-client activation — needs a VALIDATION PASS, not a click  → **#359**
**The agent reads NO editorial guideline for any real client.** berita ks (v2), Myco Sports (v1) and
South Era Network (v2) are all `is_current` but **unapproved** with `rendered_markdown = null`; only the
`xyz` e2e throwaway is approved. `loadBrandIdentity` reads only the *current + approved* version, so the
entire #354 payoff is inert until someone approves.

**DONE 2026-07-17:** berita ks `content_language='ms'`; `xyz` archived.

> **⚠️ This was mis-scoped as "one click per client." It is not.** Prod audit 2026-07-17: **ZERO fields
> carry `confirmed by AM` / `confirmed by interview` on ANY of the three guidelines** — every field is
> machine-inferred, defaulted, or explicitly flagged unknown (berita ks: 44 `NEEDS_INTERVIEW` + 11
> `INFERRED_NEEDS_VALIDATION`; Myco: 23 + 17; South Era: 28 + 13). Approving publishes all of it to the
> agent as the client's rulebook, under a named human approver. Two fields found by inspection show why
> this is not a rubber stamp:
> - `section_17.differentiation` (berita ks) asserts a **"speed-first philosophy prioritizing breaking
>   stories over complete accuracy"** — an inferred *value judgement* no newsroom would sign.
> - `section_3.banned_beats` (berita ks) says Religion / Race / Royalty are avoided **"per client
>   interview"** while carrying an `INFERRED_NEEDS_VALIDATION` marker on a guideline with zero
>   interview-confirmed fields — **a fabricated provenance citation** (the content is likely right; 3R is
>   standard Malaysian practice, which is probably how the model knew it). Isolated, not systemic.
>
> **The gate did its job — don't route around it.** Approve only via the UI (`POST …/approve` renders
> `rendered_markdown` from `json_payload` at Step 2 and stamps the signed-in staff actor). A raw-SQL
> approve is doubly wrong: it forges the approver attribution AND leaves `rendered_markdown` NULL, so
> `loadBrandIdentity` returns null and the agent reads nothing while the row *looks* approved.
>
> **Path:** fix the two bad fields inline (an AM edit transitions the marker to `confirmed by AM`), spot-
> check the other `INFERRED_NEEDS_VALIDATION` fields, then Approve per client. Deep research (O5) targets
> §17/§18/§19 — it can re-source `competitors`/`differentiation` with citations, but a values claim needs
> the client, not a search engine.

### 1. Native-graphics follow-ups  *(from #338)*
- **Reference quality — vision-scoring** → **#345**. #340 prefers uploads + de-ranks YouTube, but busy
  *Instagram* posts still slip through; tag each `brand_kit_assets` row "usable as style ref" at ingest.
- **Infographic still on Gemini** (no refs) → **#346**. Swap to the native Seedream+refs path.
- **Overlay typography polish + transient-failure telemetry** → **#347**.
- **Realtime for automation/background content** → **#348**. Feed refresh is chat-driven; cron content
  still needs a manual refresh.

### 2. Consolidate the client "Brand Identity" + retire the legacy per-user brand kit  *(the north-star)*
Phase 1 upload SHIPPED (#338) · read layer SHIPPED (#341) · canonical Brand doc surface SHIPPED (#354).
Remaining = the WRITE/retirement half + voice:
- **Retire the legacy per-user `brand_kits` path** → **#344**. ~15 `.eq('publisher_id', user.id).single()`
  readers + RLS rewrite. The big, risky part (self-serve implications); needs its own plan.
- **Voice re-key** → **#343**. `resolveAutomationVoice` reads the cloned voice by `publisher_id`, so a
  client run uses whoever-triggered-it's personal voice. Needs a workspace-scoped voice link (migration),
  then fold `voice` into `loadBrandIdentity`.
- **Lens-version filter** → **#349**. The lens query has no `is_current`/`is_definitive` filter and no
  order → `firstOrSelf` picks an arbitrary version (pre-existing; preserved for byte-for-byte in #341).

### 3. Agent quality: robust article search  → **#349**
`executeSearchArticles` does a literal `.ilike('title','%keywords%')`. Lower priority now that the agent
prefers `research_topic` (live web).

### 4. Content-feed publish legacy fallback  → **#350**
The legacy path queries `runs` by the content_output id (should be its `run_id`) → always 403s.

### 5. Slice 6 — the durable agent runtime  *(the last big infra piece)*  → **#316**
Trigger.dev v4 on the isolated project `proj_wmimxjbhngdsmpegozmx`; fix its six known P0s. Deep research
is intentionally Vercel async/poll for now, NOT the durable runtime. See memory
`pr310-agent-runtime-not-mergeable` + `trigger-project-collision`. Plan: `docs/plans/2026-07-14-003-…`.

### 6. CI: the migration replay + its REVOKE probe have never run  → **#315**
They self-skip on a filename gate and report SUCCESS (memory `ci-fresh-replay-silent-pass`). **Now more
urgent:** #354's two migrations and #356's trigger are therefore **not CI-verified** (their grants were
verified by hand against prod). The integration suite (`npm run test:integration`, needs a local Postgres
+ `TEST_DATABASE_URL`) has also never been run against them, though both migrations ARE registered in
`__tests__/integration/global-setup.ts`.

### 7. Chat polish  *(from #354)*  → **#360**
Per-source citation dates · reconcile-on-done should merge not replace (kills the "✅ Content ready" note
+ a micro-flicker) · "Thinking…" should auto-clear on the first token · mid-stream retry is only partial
(pre-token 429/502/503 only; a hiccup mid-reply still shows partial text + an error).

### 8. Gate ergonomics — fold `requireOnboarded` into the shared authorizer  → **#361**
It's an opt-in *second* call after `resolveWorkspaceActor`; a future side-effecting route can forget it
and nothing fails. Below CLAUDE.md's "one predicate, every workspace surface gates on it" altitude.
(#356 hardened the DB layer; the route gate is still manual.)

### 9. Client-reviewer tier  *(designed-for, not built)*  → **#362**
`canApprove` is already a capability (today `is_staff`) so the role drops in without a route rewrite.
Approvals must stay server-verified — never a client-held token. Gated behind #357.

### 10. RLS: `client_workspaces.owner_all` has no `is_staff` gate  → **#357**
Any signup can create a client workspace. Surfaced by #356's review; #356's trigger mitigates the forged
gate-column half, not the policy itself.

### 11. (Optional) berita ks video-style profile  → **#352**

## Security — confirm before anything else
- **Rotate** `TRIGGER_SECRET_KEY` + the password inside `AGENT_RUNTIME_DB_URL` → **#351** (both were
  pasted in chat; the Trigger secret was reportedly updated on Vercel — confirm the DB password too).
- **#357** — `owner_all` has no `is_staff` predicate. Treat as the open RLS hole.
- Any new table / SECURITY DEFINER RPC MUST keep the full REVOKE footer (`sec-new-01`). **Column-level
  REVOKE is a no-op** when table-level UPDATE is granted — use a trigger (the #356 learning).
- Approve attribution is server-verified (`onboarded_by` / `approved_by` = the signed-in staff actor).
- Deep research writes only `INFERRED/NEEDS_VALIDATION` targets and un-approves — it can never publish
  unvalidated content as approved.

## How to resume
Open a new session in this repo (memory `berita-ks-run-and-stage3` auto-loads). Point me at this file, or
say **"continue the A47 workbench work"**. **#359** is what switches the #354 release on — but it needs a
human validation pass over each guideline first (see §0; it is *not* a 3-click job, and it is not
automatable: the whole point of the gate is that a person vouches for the content). Smallest next wins:
#360 (chat polish) and #361 (gate fold-in).

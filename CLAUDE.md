# A47 Media

*Last Updated: August 20, 2026*

The **agentic newsroom for digital publishers**: six AI agents run a publisher's content operation — source to verified, on-brand, multi-format story, in the masthead's voice via the "House Lens" system, no editors in the loop.

**Stack**: Next.js 16 (App Router) · React 19 · TypeScript · Supabase · OpenRouter (Claude Sonnet 4.5)

> **Docs**: [Design](DESIGN.md) · [Architecture](docs/ARCHITECTURE.md) · [Workspaces](docs/WORKSPACE-MODEL.md) · [Agent](docs/AGENT-ARCHITECTURE.md) · [Tool catalog](docs/TOOL-CATALOG.md) · [Agent Runtime](docs/runbooks/agent-workflow-runtime.md) · [Source Fidelity](docs/SOURCE-FIDELITY.md) · [Constraints](docs/CONSTRAINT-ENFORCEMENT.md) · [AI Videos](docs/AI-VIDEOS.md) · [Social](docs/SOCIAL-POSTING.md) · [History](docs/HISTORY.md). [Story Studio](docs/STORY-STUDIO.md) and [Reels](docs/UGC-REELS.md) are legacy removal references only.
> **[`docs/solutions/`](docs/solutions/)** — past problem writeups; **grep before debugging**. Vocabulary: [`CONCEPTS.md`](CONCEPTS.md).
>
> ⚠ **`docs/` IS LOCAL-ONLY as of 2026-08-25 — every link above resolves only on a machine that has
> it.** The tree was untracked deliberately (see the `.gitignore` block); the files still exist on
> Andre's machine and are still the authority when you are working there, but a fresh clone has just
> two of them: `docs/reference/compliance-rulebooks.md` and
> `docs/analysis/2026-08-09-eng274-blind-read-labels.json`, kept because code reads them.
>
> What that means in practice: **do not assume a `docs/` path is missing because it is absent from
> git** — check the working tree first. And if you add code that reads a `docs/` file, add its
> `.gitignore` exception in the same commit, or CI fails on a clone while passing for you.

> **RETIRED AND UNSUPPORTED — August 20, 2026:** Story Studio, Reels/Paper Explainer, and AI Avatars are outside the product even though their code, routes, jobs, tables, and provider integrations remain. Do not extend, market, onboard, or route new work to them. Only incident containment, data preservation, security, and safe removal are authorized. Preserve their safety invariants until the corresponding code and data are removed.

## How to talk to Andre (ALWAYS ON — every response)

Andre is **not technical** and reads with ADHD. Apply the **`/i-have-adhd:i-have-adhd` skill** (full output shape) to every explanation and status update; it never lapses mid-session. Off only on "stop adhd mode".

- **Plain English** — gloss every technical term on first use: "migration (a one-off script that changes the database's shape)".
- **First line = the next action.** No preamble, no recap, no closers; suppress tangents; end with ONE next action.
- **Number multi-step work** (cap 5) and **restate state every turn**: "Step 3 of 5 done: … Next: …". Give concrete time estimates and a testable win.

## Quick Start

```bash
npm run dev      # :3000 — --webpack + 8GB heap (Turbopack OOMs on Figma/Konva deps)
npm run build    # `prebuild` fetches the manifest from GitHub first
npm run test:run # Vitest — one file: npx vitest run path/to/file.test.ts
```

**Signup credits**: 30. Current package and generation pricing: [`docs/reference/credit-pricing.md`](docs/reference/credit-pricing.md).

## Critical Gotchas

> **16 convention rules were deliberately REMOVED on 2026-08-09** (naming, `Array.from`, `queryInChunks`, `withAdvisoryLock`, `createServiceClient`, the OpenRouter/Grok rules, carousel tokens, the Next 16 route export, `sharp`, body-size limits, and the rest). Each was cold-tested — Opus 5 derived all 16 from the code alone, usually from a comment at the point of use. **Do not re-add a rule here without first checking whether the code already says it**; if it doesn't, write the comment in the code instead. Method + results: [`docs/analysis/2026-08-09-opus5-cold-tests.md`](docs/analysis/2026-08-09-opus5-cold-tests.md).
>
> **TRIAL RUNNING until 2026-08-23.** When Andre says **"that was a stumble"**, append an entry to [`docs/opus5-trial-log.md`](docs/opus5-trial-log.md) — which rule, what broke, strike number. A rule returns only on its **second** strike, and returns as a code comment at the point of use, not to this file.

### Database ([Architecture](docs/ARCHITECTURE.md))
- **brand_kits: never query the table directly.** Go through `resolvePersonalBrandKit` (read) / `getOrCreatePersonalBrandKitId` (write) in `src/lib/brand/personal-brand-kit.ts` — service client, workspace-first with a legacy `publisher_id` fallback. #344 nulls `publisher_id`, which breaks a direct `.eq('publisher_id', …)` **by filter alone**, independent of RLS.
- **Articles privacy filter**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` — **app-code only; RLS does not enforce it** (`news` SELECT policy is `USING (true)`), so a missed call site has no backstop: `prepareRun`'s was missed until #597. Which reads skip it deliberately: `docs/NEWS-TABLE.md` §6.
- **Cursor pagination**: validate ISO timestamp + UUID before interpolating (injection).
- **`credits` is in `supabase_realtime`** — every column ships to the browser; no sensitive columns.
- **The writer reads the CURRENT SAVED editorial guideline, not the last approved one** (ENG-404, 2026-08-25). Approval is a recorded milestone, not a switch. Do NOT re-add an `is_approved` filter to the guideline read — it made every post-approval edit reach no model at all, silently. "Unapproved and live" is a real, surfaced state.
- **A master-lens save carries ALL FIFTEEN writer-constraint columns forward**, not just `writer_target_article_words` (ENG-404 / KD19, prod 2026-08-25). Carrying only the target made every ordinary lens edit revert that client to `HOUSE_DEFAULT_CONSTRAINTS` — the resolver keys on the attestation, so a dropped `writer_constraints_confirmed_at` reads as "confirmed nothing". The carry-forward lives inside `save_master_lens_version`'s body; a mocked saver cannot see it, which is why `__tests__/integration/lens-review-attestation-carry.test.ts` is an integration test.
- **Brand visual identity comes from `brand_kits.visual_identity`** — never guess colours/fonts. ENG-194's `loadResolvedVisualSystem()` is UNWIRED and now throws (it reads a §16 that ENG-241 deleted); do not wire it as-is — see `docs/ARCHITECTURE.md`.

### Authorization & publishing ([Workspaces](docs/WORKSPACE-MODEL.md) · [Social](docs/SOCIAL-POSTING.md))
- **ONE predicate**: `created_by = actor OR is_staff(actor)` via `resolveWorkspaceActor()`. Tool executors re-verify it per side-effecting call, acting as `agent_tasks.triggered_by` — never the service identity.
- **Clients-section `SECURITY DEFINER` RPCs**: `REVOKE … FROM authenticated, PUBLIC` + `GRANT TO service_role` only, else `p_user_id` audit forgery.
- **SIX publish surfaces, all gated**: `social/post`, `linkedin/post-{text,image,multi-image}`, `x/post`, `social/wordpress/publish` (the missed one). Each calls `blockedByApprovalGate` on server-owned `output.client_workspace_id`, never a request field.
- **Onboarding gate**: read `onboarding_status` ONLY via `isWorkspaceUnlocked()` (fails CLOSED); sole writer `markMasterDefinitive`. **`publish_content` is OFF by default** (enforced twice). **LinkedIn OAuth**: confidential-client only. **Social status truth**: `content_output_posts`.

### Source fidelity — the publish gates (**[full details](docs/SOURCE-FIDELITY.md)**)
- **The writer reads the string the gate judges** (ENG-170): `sv.excerpt`, never a second fetch. `selectCitedSurvivors` runs ONCE and feeds both the writer and `news.sources` — never re-filter or re-cap one side.
- **A pasted URL IS the source** (ENG-176): an unreadable one yields **no content at all**. Do NOT restore a search fallback — the run still looks successful while citing an invented query.
- **The social-host exemption is adapter-gated, not trust-gated**: only X has a reader. Widen by adding an adapter, never a host. Social-only cited set → `factual_unverified`, never `creative`.
- **`ClaimCheckResult.overridable` is true ONLY for a COMPLETED adverse verdict** — never a judge failure or skip. The agent may never self-acknowledge; the server recomputes `body_hash`. Judge is **Opus 5**, whose 60s timeout means every calling surface declares a larger `maxDuration`. Detection is ~98.5%, **not 100%**.

### Constraint enforcement — LIVE on all workspaces (**[full details](docs/CONSTRAINT-ENFORCEMENT.md)**)
- Wired at the **writer ARTICLE seam ONLY**, via the whole-piece annotation loop — **never** the Haiku span-rewriter. `SHIPPED_SLOP_CONFIG.detectOnly` holds all 31; do NOT narrow it.
- **The switch is a CONJUNCTION, both halves fail closed**: `CONSTRAINT_ENFORCEMENT_ENABLED === 'true'` AND `CONSTRAINT_ENFORCEMENT_WORKSPACES` names the workspace (prod = `'*'`, a deployed config, not a code default).
- **Every decline writes a record** (ENG-269) — do NOT re-add a call-site gate. `declarationLoadFailed` is an explicit flag, never inferred from `declaration === undefined`.
- **Unconfirmed workspaces get `HOUSE_DEFAULT_CONSTRAINTS`** (both `forbid*` FALSE) — never hold a client to a rule it never agreed to.
- **The fidelity comparator must not fire on a sentence split** (ENG-270) — that is the loop's own repair. Do NOT restore either comparator arm to its broad form.

### Durable agent runtime ([runbook](docs/runbooks/agent-workflow-runtime.md) · [agent](docs/AGENT-ARCHITECTURE.md))
- **Vercel Workflow DevKit, NOT Trigger.dev** — zero `@trigger.dev` imports here. WorkflowAgent is the ONLY chat runtime; do NOT reintroduce a request-bound loop or a runtime flag.
- **Side-effecting work goes through the durable effect ledger.** `indeterminate` is NOT `failed` — the cron escalates for a human and never refunds.
- **`idempotencyKey` ≠ exactly-once**, and **no remaining-budget gate exists**: `registration.timeoutMs` binds only the isolated-executor HTTP path, not the default embedded one.
- **Routing reuses the EXISTING generators** (ENG-186) — never add parallel ones, never store chain-of-thought.

### Media pipelines (AI Videos/Voice supported; retired media remains safety-critical until removal)
- **New provider = SSRF allowlist + `media-src` + `connect-src`** — a miss fails silently. New model = manual widening migration or inserts 500; never hardcode model IDs.
- **Credits**: upfront `deduct_credits` → refund on failure; webhook + poll claim via CAS `processing → downloading`. **Always the model-specific refund RPC** (`refund_credits` / `refund_avatar_credits` / `refund_voice_credits`) — each hardcodes a different table in its idempotency guard, so reuse silently no-ops.
- **Kling**: **HTTP 200 with a non-zero body `code` is a failure**; over-limit re-queues with the charge held, NEVER refunds. Always `klingSubmitOptionsFromStored()`. The webhook leg is **unproven**.
- **Retired Story Studio/Reels/Avatars**: do not add features or restore exposure. Existing safety rules still apply during incident containment and removal: all `story_*` DDL is manual-run (probe `pg_proc` first); Story Studio delete = ARCHIVE; re-render must null `video_generation_id` on **both** paths or the reconciler silently re-charges; use the generation-type-specific refund RPC.
- **AI Voice**: bill server-side via `billableCharacters` → `calculateVoiceCreditCost` (1 credit per model `charsPerCredit`, min 1). `countWords` is display/analytics ONLY — it must never reach a charge, and the character measure is what closes the CJK/spaceless bypass that used to drain the shared prepaid pool. Rates: [`docs/reference/credit-pricing.md`](docs/reference/credit-pricing.md).

### TypeScript / build
- No `next/dynamic` with `{ ssr: false }` in Server Components.
- **n8n**: `/api/webhook/n8n-images` must `await` the response; `imageUrls`/`sourceImageUrls` MUST be JSON arrays; `sourceImageUrls` needs `/public/`.
- **Manifest** lives in `S-W-Leong/a47-10x-team-plugins`, never the `a47-10x-team` alias (404s). Vercel's `GITHUB_TOKEN` expires ~90d and breaks all builds.

### Git / merge safety
- After pulling upstream, `git diff HEAD~1 HEAD --stat`; never "accept mine" wholesale (recovery: `git show HEAD~1:<file>`).
- **A red `main` is a stop-the-line condition.** Proving "I didn't cause this" answers ownership, not safety — compare failing test **names** against `main`, then file or fix untracked reds. Path filters omitting `src/**` on suites that import `src/` turn gates into silent skips.

## AI Models

All LLM/vision/search via OpenRouter. Full roster: [ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Design System

All visual decisions follow [DESIGN.md](DESIGN.md); voice/strategy in [PRODUCT.md](PRODUCT.md). Benchmark: `a47media.com`.

## Deployment

**Vercel** team `a47-media`, project `a47-newsroom-platform-andre`; push to `main` auto-deploys. **Node 24.x**.

## Active Issues

- **BytePlus webhook secret (P1)**: leaked via stored row `options` on 6,715 rows — **still needs rotating**.
- **DashScope webhook gap (P2)**: Wan completion relies on 60s polling; prefer Seedance at scale.
- **API timeout (P2)**: `src/app/api/runs/[id]/storyboard/route.ts` lacks a `maxDuration` export.

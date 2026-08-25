---
title: Client Voice & Identity Chain — Audit of PRs #511–#534
type: audit
date: 2026-08-07
topic: client-voice-identity-chain
plan_under_audit: docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md
successor_plan: docs/plans/2026-08-07-001-refactor-client-voice-identity-chain-v2-plan.md
---

# Client Voice & Identity Chain — Audit of PRs #511–#534

**Question asked:** across the 24 PRs merged 2026-08-05 → 2026-08-06, are we building the
right thing — generated output based on and faithful to the client's House Lens — and are we
building it the right way, given the plan was not always followed canonically?

**Method:** five parallel deep audits of `main` @ `91e71a11` (merge integrity via git/GitHub;
lens delivery path; unlock gate; enforcement + measurement; guideline state), plus read-only
production probes (schema, triggers, indexes, row counts). Findings below carry file:line or
prod-probe evidence; nothing is taken from PR bodies, which this repo has twice measured to be
wrong about migration status in both directions.

---

## Verdict

**Right thing: yes.** The plan's decomposition — deliver the whole approved voice to every
model, guard the identity chain at the database, then enforce and measure — is the correct
shape for the objective, and every major deviation from the canonical plan was
measurement-driven and correct:

- Cutting U4/U5 (the per-client projection) was validated by the 120-trial spike: per-client
  *values* were inert (p=0.79); the block's existence and heading were the levers.
- Reshaping U6 into the constant block, then #529's operator-confirmed provenance, is a
  sound answer to the spike's "the heading claim is the lever but must not lie" bind.
- The podcast retirement (#524) was reverted by business direction, not engineering failure,
  and the containment fix it displaced was re-landed correctly as #533.

**Right way: mostly — with one systemic gap.** Merge integrity is clean: **zero clobbered
changes** across all 24 PRs (details below). The database controls are live and md5-verified
on prod. But the audit confirms what the board reconciliation suspected: **a growing set of
capabilities is shipped and inert at the same time.** Delivery landed; *nothing that judges
or repairs output acts*, and the machinery that would let it act is disconnected at four
independent points (§4). The objective — output *faithful* to the lens — is therefore about
half-achieved: the model now reads the right voice, and nothing checks what it writes.

**The user-visible bottom line:** the writer went from reading 59% of the approved lens to
reading 100% of it, contained and budget-checked, across every text path; the workspace goes
live on the lens, guarded at the DB; and the measured path to enforcement exists on paper
with strong evidence — but today, zero pieces are validated, zero clients have confirmed
constraints, and three of the four "enforcement" rules cannot fire even if switched on.

---

## 1. What shipped vs. what the plan intended

| Plan unit | Status on main | Shipped via | Notes |
|---|---|---|---|
| U1 guard + uniqueness | ✅ done, prod-verified | #511 | trigger md5 `a176ea…` (post-#529 version), unique index, `lenses` gate guard all live |
| U2 shared assembly | ✅ done for text paths | #511 | derived budget (19,392 × 1.5), throws over cap; **non-text paths never converged** (§3.2) |
| U3 one approved-lens definition | ✅ mostly | #511 | `resolveApprovedLensVersion` definitive-first; **4 readers still diverge** (§3.1) |
| U4/U5 projection | ✂️ cut on evidence | #514 | correct call; spike figures reproduced from committed doc |
| U6 constraints block | ✅ shipped + extended | #526, #529 | block-then-prose at both writer branches; provenance headings; **0/126 versions confirmed → confirmed arm has never rendered in prod** |
| U6a fidelity containment | ✅ done | #512 | fixed-point strip, in-place wrap, display path, R14 tag registered |
| U7 podcast containment | ✅ done | #533 (after #524 revert) | shared assembly, no payload serialisation; **but route trusts a client-supplied version id** (§3.1) |
| U8 guideline reduction | ⬜ not built | — | premises decayed; re-scoped in v2 plan (§6) |
| U9 unlock gate | ✅ done | #515, #517, #519 | cleanest unit of the set; 6 minor residuals (§5) |
| U10 house defaults | ⬜ not built | — | deferred with U8 (§6) |
| A4 enforcement (deferred item) | 🟡 detect-only | #532 | all 31 rules in `detectOnly`; the annotation-loop spike (2026-08-06) supplies the measured design |
| — (unplanned) | ✅ publish-gate hardening | #525, #534 | all six publish surfaces now gate on server-owned `output.client_workspace_id` |

Linear numbering note: branch/PR ENG numbers are wrong from #512 onward — two point at CUT
issues. Board titles are authoritative (see memory `linear-board-unit-numbering-drift`;
reconciled on the board 2026-08-07).

## 2. Merge integrity — the "were they merged properly?" question

**No unintentional loss anywhere.** Every load-bearing hunk of #511, #512, #515, #517, #519,
#525, #526, #528, #529, #532, #533, #534 is present at HEAD. Specifics:

- **#524 (podcast retirement) is REVERTED — sanctioned.** `d69b52c3` ("Per team direction…")
  rode in through #523's merge, which resolved the modify/delete conflicts as a *correct
  evil-merge*: it restored the 8 deleted files **and kept #524's `ALL_SEAMS` hardening**
  (`satisfies Record<SeamId, 1>`) with the `podcast-script` seam re-added. #533 then closed
  the restored route's lens leak. Residue is documentation only: `README.md:55` and
  `docs/ARCHITECTURE.md:137,303` still claim the podcast surface is deleted; the "seven
  seams" comment at `src/lib/content/slop/seam.ts:208` undercounts (there are eight).
- **#523 (teammate deslop sweep) is behavior-neutral** in every sensitive directory,
  verified hunk-by-hunk: console.log deletions, unused-param renames, `catch (e: unknown)`
  narrowing. It touched nothing under `src/lib/lens`, `src/lib/brand`, or `src/lib/social`.
- **The #529 rebase trap resolved clean**: `3edada1f`'s content (`CONSTRAINTS_HEADING`
  export, provenance branch) survived the squash; the one unbroken `VERSION_COLUMNS` select
  literal carries all seven `writer_*` columns.
- No direct pushes to main touched a sensitive directory in the window; docs-only.

## 3. Defect register (forward-fix; ordered by severity)

### 3.1 Correctness / trust boundary (P1)

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| D1 | **Podcast route trusts a client-supplied `lensVersionId`**, read with the service client, no ownership/workspace check, no resolver | `src/app/api/podcasts/generate/route.ts:26-29,97,181-185` | can generate against a superseded — or another tenant's — lens version, whose full document is rendered into the script |
| D2 | **Agent media-bridge pins runs to newest `is_current`**, not the approved version | `src/lib/agent/media-bridge.ts:112-121,203-208` | after a re-generate, agent media runs (and every downstream reader of the pinned version) run on an **unapproved draft** — the exact defect U3 closed for the other two readers |
| D3 | **Three surfaces still query `is_current AND is_definitive`** — the conjunction `approved-lens.ts:11-13` documents as matching zero rows post-regenerate | guideline `generate/route.ts:88-93`, `generate-questions/route.ts:113-119`, onboarding badge `onboard/[workspaceId]/page.tsx:84-91` | a live workspace that re-generated its lens **cannot seed an Editorial Guideline** (`no_definitive_master_lens`), and the Definitive badge/date silently blanks |
| D4 | **The claim-check parity comparator is sign-blind** (folds −5% onto 5%; four extractor sites incl. `claim-check-parity.test.ts`) — documented, not fixed | recorded in #532's merge commit; latent only while nothing edits | the guard whose job is proving enforcement preserves figures cannot see a sign flip — a **P1 the moment `detectOnly` narrows** |

### 3.2 Requirement gaps — R12 / KTD12 family (P2)

| # | Defect | Evidence |
|---|---|---|
| D5 | **R12 is unimplemented**: no image, video, or graphic path receives the constraints block; `buildLensPromptBlock` has exactly two call sites, both prose writers | `pipeline.ts:777,911` are the only callers |
| D6 | **The pre-U2 defect survives in the carousel imagery path**: a hand-rolled four-field reconstruction from raw payload | `src/lib/content/render-native-graphic.ts:105-114,167-168` |
| D7 | **Agent video storyboard sends a lens fragment sliced to a fixed 800 chars** — the truncation shape KTD12 forbids | `src/lib/agent/video/build-storyboard.ts:179` via `brand-brief.ts:134-148` |
| D8 | **Two onboarding paths still slice the lens at a literal 20,000 via `sanitizeForPrompt`** (3% over the longest live document, whitespace-collapsing) | `editorial-guideline-seeder.ts:52,102-106`; `editorial-guideline-question-generator.ts:37,69-73`; `interview-question-generator.ts:73-80` has no budget at all |
| D9 | **The bare-interpolation structural guard scans only `src/lib/automation`** — the podcast site sits one directory over, uncovered | `__tests__/lib/lens/writer-constraints.test.ts:777-786` vs `podcasts/generate/route.ts:206` |

### 3.3 Shipped-but-inert (the systemic finding)

Four independent disconnections, each individually sufficient to keep enforcement dead:

1. `SHIPPED_SLOP_CONFIG.detectOnly` covers **all 31 rules** (`config.ts:89`).
2. **No production caller passes `lensConstraints`** — `SeamContext` has no field for it
   (`seam.ts:47-72`); repo-wide grep outside `src/lib/content/slop/`: zero hits.
3. **Two of the four rules are inert at house defaults** (`forbid*` both `false`), and
   **`lens-paragraph-too-long` is structurally unroutable** through
   `selectSentencesToRewrite`/`sentenceFor` (whole-paragraph span can never be contained in
   one sentence span — pinned by its own test).
4. **0 of 126 lens versions carry operator-confirmed constraints** (prod probe), so even
   with 1–3 fixed, every client runs on `HOUSE_DEFAULT_CONSTRAINTS` and the
   "derived from this lens" heading has never rendered in production.

This is not an accident of one PR — #532's review *correctly* withdrew enforcement because
of these — but the net state is a board that reads "done" over a capability that is not
live. The v2 plan makes each disconnection a named unit with an acting definition of done.

### 3.4 Gate residuals (P3, from the U9 audit — none security-relevant)

`?locked=master_lens` written by two redirects, read by nobody; no brand-setup affordance on
the roster card (R33's roster half); one un-normalized `=== 'onboarding'` literal failing
open in dead code (`WorkspaceBrandGuideline.tsx:140`); client-confirmation write still has
no CAS (accepted residual, mitigations read-side); R34 banner renders above the step, not on
it (justified in-code); the unlock write re-derives R17 inline while its header claims the
shared predicate is the only question askable.

### 3.5 Stale documentation

`README.md:55`, `docs/ARCHITECTURE.md:137,303` (podcast "deleted"); `seam.ts:208` ("seven
seams"); `editorial-guideline-schema.ts:106,1312` ("19 entries" — spec has 23);
`EditorialGuidelineStep.tsx:144` ("19 sections") vs `brand/page.tsx:21,125` ("23-section").

## 4. Production state (probed 2026-08-07, read-only)

- Guard triggers live and hash-verified: `lens_versions_block_client_definitive_writes`
  (md5 `a176ea465c4087264da45bee25136099`, the #529 version), `lenses_block_client_gate_writes`,
  `client_workspaces_block_client_writes`. Partial unique index
  `lens_versions_one_definitive_per_lens (lens_id) WHERE is_definitive` live.
- All 12 new `lens_versions` columns present (5 client-confirmation + 7 writer-constraint).
- 14 active workspaces: 11 `onboarded` (10 with a Definitive master; "Ken — Personal"
  grandfathered without), 3 `onboarding` (Arabian hills, Aurum Media, Uzair — each needs a
  lens generated + promoted to go live under the new gate). Unlock invariant holds: no
  workspace holds a Definitive master lens while not `onboarded`.
- **0/126** versions with confirmed writer constraints; **1** client confirmation (a test);
  **0** learning rules; 6 of 11 active onboarded workspaces have an approved guideline.
- 50 of 67 current `qa` versions have no full document → the R10 reconstruction fallback is
  a routinely-exercised path, not an edge case.
- Housekeeping: `ZZ Gate Test 5 Aug` and `ZZ U9b Test` smoke workspaces are still active.

## 5. The measured evidence that shapes v2

- **Delivery alone does not close the gap** (A4 was right): 0 of 120 spike pieces satisfied
  all four constraints; the best delivery arm still averaged 3.97 violations/piece.
- **The enforcement design is already measured**: `docs/analysis/2026-08-06-enforcement-annotation-spike.md`
  — the annotate + preserve loop (arm F3: whole-piece, numeric limits in prompt, explicit
  preservation instruction, Sonnet 4.5) took 6.77 → **1.03** violations/piece, 14/30 clean,
  `cleanSurvival` 1.000, **0/30 damaged**; a second pass reached 0.13 violations / 87% clean;
  ≈$0.021 and ≈9.4s per piece. The blind-revise arm deleted the newsletter CTA in 30/30
  pieces; the Haiku arm added violations and lost content. Its recommendation is explicit:
  *build the enforcement loop; do not ship "annotate" as a column.* The shipped span-rewriter
  (Haiku, no numeric limit, no re-score, right-to-left budget) is **not** that loop.
- **The fidelity baseline must run before anything edits prose**: branch
  `spike/voice-fidelity-baseline` (docs only, design complete, RUN NOT STARTED) pre-registers
  a forced-choice discrimination test (5 clients × 4 pairs, length-matched ±15%, planted
  anchor, two rounds, kappa ≥ 0.20 or void, ≤$12). Its decision rule branches directly into
  enforcement: p ≤ 60% → proceed without a per-rewrite fidelity guard; 60–80% → enforcement
  must carry one; ≥ 80% → a product finding that outranks the enforcement gaps. Once a
  rewriter touches client prose, the un-edited baseline is gone permanently.

## 6. U8/U10 decision (audit-directed): re-scope U8, defer the rest

Evidence moved against the unit as scoped:

- **Both live consumers are insulated from the schema shape.** The chat agent reads the
  approval-time `rendered_markdown` snapshot; the anti-slop declaration reads a top-level
  `slop_filter` key. A 117→12 reduction changes generation behavior only at the *next
  re-approval* — and what it mainly buys there is already available more cheaply (below).
- **Costs are higher than planned.** The saver silently drops unknown keys with a 200 —
  after reduction, **105 of 117 field keys** would accept edits and persist nothing. Four
  surfaces are missing from U8's file list (`docs/config_seeder_prompt.md`'s independent
  section enumeration, the brand-research route, the OnboardingFlow §17/§18 copy, the dead
  §13 NEEDS_TECH machinery), plus ~8 test files pinning the current shape. R28 as written
  guts a live, staff-triggered deep-research onboarding panel.
- **#529 built the better home for the constraint fields** — operator-confirmed,
  version-pinned columns on the lens with provenance. U10's "defaults marked as defaults,
  never overwriting a confirmed value" mechanism now exists, on the lens, for the four
  fields that matter to generation. Building a second parallel defaults+marker mechanism
  inside the guideline duplicates it.
- **The one live fidelity risk the guideline still poses** is narrower than U8: the chat
  agent's brand document renders all 117 fields, including §6 voice/style entries (e.g.
  `max_sentence_length` default 30) that can contradict the lens constraints block (house
  default 20) inside one system prompt. That is fixable by changing **what approval renders
  for generation** (a 12-field generation view), without schema surgery, saver hazards, or
  touching the research panel.

**Decision carried into v2:** build the *generation view* (v2 unit U16); defer the schema
reduction and U10's house defaults to a follow-up plan once rejection-harvesting (KD8's
accretion path) exists to give the 12 fields real per-client content.

## 7. Answers to the three questions asked

1. **Were the PRs merged properly?** Yes. Zero clobbered changes; the one revert was
   sanctioned and cleanly executed; the known rebase traps (#526→#529 squash base) resolved
   with content intact; the teammate deslop sweep modified none of the audited hunks.
2. **Are we building the right thing?** Yes — and the deviations from the canonical plan
   were the right calls, each backed by a committed measurement. The gap is not direction
   but **completion**: R12 and the R26 tail were dropped at the edges, and everything that
   *acts* on output is still disconnected at four points.
3. **Are we building it the right way?** The review discipline (probe prod, mutation-test
   guards, compare failing test names) demonstrably worked — it caught the unsatisfiable
   auto-promote gate, the vacuous guards, the comparator blindness. The one process defect
   to carry forward: **capabilities were declared shipped while inert by data** (0
   confirmations, detect-only, no caller). v2 units therefore define done as *acting in
   production*, with adoption and activation as named steps, not afterthoughts.

**Successor plan:** `docs/plans/2026-08-07-001-refactor-client-voice-identity-chain-v2-plan.md`.

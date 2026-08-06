---
title: Client Voice and Identity Chain v2 - Plan
type: refactor
date: 2026-08-07
topic: client-voice-identity-chain-v2
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md
audit_basis: docs/analysis/2026-08-07-client-voice-identity-chain-audit.md
execution: code
---

# Client Voice and Identity Chain v2 — Plan

## Goal Capsule

- **Objective.** Finish what the 2026-08-05 plan started and close the half it deferred:
  every generated output — text, audio, image, video, graphic — is based on the client's
  approved Master Lens, **and** the finished piece is validated against the lens's
  machine-checkable constraints, repaired when it violates them, and the whole claim
  ("output sounds like the client") is *measured*, not argued.
- **Baseline.** Current `main` (`91e71a11`). Forward-only: no reverts of merged work. The
  v1 plan's shipped units (U1–U3, U6/U6a, U7, U9) are the floor this plan stands on.
- **Scope decision (user-directed, 2026-08-07).** Enforcement AND measurement are in scope —
  the v1 plan's "delivery only" boundary is deliberately removed. The guideline reduction
  (v1 U8/U10) is re-scoped to a generation view and the rest deferred (audit §6).
- **Stop conditions.** Stop and re-plan if the voice-fidelity baseline reads p ≥ 80%
  (the judge reliably tells our output from the client's — a product finding that outranks
  every unit below), or if the enforcement loop cannot hold `cleanSurvival = 1.0` on the
  re-measured spike corpus.
- **The one systemic rule of this plan.** A unit is done when the capability **acts in
  production**, not when its code merges. Every unit below names its activation evidence.

---

## Status of the v1 contract (what this plan inherits)

| v1 item | State | v2 disposition |
|---|---|---|
| U1, U2, U3, U6a, U6(+#529), U7, U9 | shipped, merge-verified, prod-probed | inherit; correctness tail closed by U12/U13 |
| U4, U5 | cut on evidence (#514) | stays cut |
| U8, U10 | not built | U8 re-scoped → U16; schema reduction + U10 deferred to follow-up |
| A4 deferred enforcement | detect-only (#532) | becomes U14, the centerpiece |
| R12 | **unimplemented** | U13 |
| R26 | partial (4 divergent readers) | U12 |
| Voice-fidelity metric (v1 scope boundary) | excluded in v1 | U11, now in scope |

Requirement numbering continues the v1 contract (R37+); key technical decisions continue at
KTD15+. Unit numbering continues at U11 so no id ever refers to two different things.

---

## Product Contract (delta over v1)

### New Key Decisions

- **KD15. Enforcement is the measured annotation loop, not the shipped span-rewriter.**
  (audit-directed.) `docs/analysis/2026-08-06-enforcement-annotation-spike.md` measured
  `score → annotate → constrained whole-piece rewrite → re-score` (arm F3: numeric limits in
  the prompt, explicit preservation instruction, Sonnet 4.5, ≤2 passes) at 6.77 → 1.03
  violations/piece, 14/30 clean, `cleanSurvival` 1.000, 0/30 damaged, ≈$0.021 and ≈9.4s per
  piece — and its recommendation is explicit. The span-rewriter (Haiku, no limit in prompt,
  no re-score, right-to-left budget) stays as-is for the 27 classifying rules' eventual use;
  the four lens constraints do not route through it. This also dissolves the
  `lens-paragraph-too-long` routability problem: the loop annotates the whole piece, so
  `selectSentencesToRewrite` containment never applies. Governs R42.
- **KD16. The voice-fidelity baseline runs before anything edits client prose.** Once a
  rewriter touches generated client prose, the un-edited baseline is gone permanently; the
  prereg's decision rule (p ≤ 60% / 60–80% / ≥ 80%) chooses whether U14 ships with a
  per-rewrite fidelity guard or stops the plan. Governs R37; sequences U11 before U14.
- **KD17. Enforcement thresholds come only from `resolveWriterConstraints`.** The regex
  derivation (`deriveConstraintsFromLens`, wrong on 24/45 realistic lines) remains a
  pre-fill for a human and never reaches a prompt or the filter. Re-affirms v1's #529
  decision against the shortcut that would undo it. Governs R43.
- **KD18. Activation is product work with a number on it.** 0/126 lens versions carry
  confirmed constraints, so the provenance heading and both `forbid*` rules are inert *by
  data*. Confirming constraints for live clients is a unit (U15) with an adoption count in
  its definition of done — not an assumed side effect. Governs R45.
- **KD19. The guideline's generation exposure shrinks to the asserted rules; the schema
  does not shrink yet.** The chat agent's brand document is the only generation surface the
  guideline reaches, via the approval-time snapshot. Approval gains a second, 12-field
  generation view consumed by the brand document; the editor, research panel, and stored
  payloads are untouched. Schema reduction and house defaults follow in a later plan once
  rejection-harvesting exists. Governs R46, R47.

### New Requirements

**Measurement**

- R37. A pre-registered voice-fidelity baseline (forced-choice discrimination, per
  `spike/voice-fidelity-baseline`) is executed and written up before any unit that edits
  generated prose ships. Its decision rule is binding on U14's shape.

**Approved-lens spine (completing v1's R26)**

- R38. No reader of "the approved lens" queries `is_current AND is_definitive`. Every
  reader resolves through `resolveApprovedLensVersion` or the run's pinned version.
- R39. The podcast path resolves its lens server-side from the workspace. A request cannot
  choose a lens version, and a version outside the caller's workspace is refused.
- R40. Agent media runs pin `runs.lens_version_id` to the version the resolver returns,
  never to the newest current row.

**Non-text delivery (completing v1's R12/KTD12)**

- R41. Every model-facing consumer of lens material receives it through the shared assembly
  or the constraints block. No fixed-length slice of lens material exists anywhere:
  the carousel imagery brand voice, the agent video brand-voice slot, and the guideline
  seeder/question-generator inputs all move onto assembly-derived, budget-checked forms.

**Enforcement**

- R42. The four machine-checkable constraints are validated against the finished writer
  piece; violations are repaired by the annotation loop (KD15); the repaired piece is
  re-scored; a repair that cannot converge in two passes ships the original with the
  violations recorded, never a damaged piece. Repairs never change facts, links, or
  attributions — the parity backstop runs with a sign-correct comparator.
- R43. Enforcement thresholds come only from `resolveWriterConstraints(row).constraints`.
- R44. Enforcement acts first on the writer text seam only. Spoken, graphic, and carousel
  seams stay detect-only until enabled by an explicit later decision (the audience-class
  question of GAP 9 is decided then, not silently).

**Activation**

- R45. Every live client workspace with a Definitive master lens either has
  operator-confirmed writer constraints or a visible, dated "not yet confirmed" state on
  the roster; the go-live flow asks for confirmation at promotion time.

**Guideline generation view**

- R46. The chat agent's brand document carries the guideline's asserted business rules
  (the v1 R1 twelve) and not its voice/style sections. Voice guidance reaches the agent
  through the lens only.
- R47. A guideline save that drops unknown keys reports the dropped keys in its response;
  silent-200-and-discard is retired.

**Hygiene (no formal requirement ids; tracked as U17's checklist)** — stale podcast
retirement claims in README/ARCHITECTURE; seam-count comment; schema-count comments/copy;
`?locked=master_lens` read or removed; roster brand-setup affordance (v1 R33's second
half); the un-normalized `WorkspaceBrandGuideline` literal; archive the two ZZ smoke
workspaces (ops, not code).

### New Key Technical Decisions

- **KTD15. The loop lives beside the slop filter, not inside the span-rewrite path.** A new
  module (working name `src/lib/content/slop/enforce-constraints.ts`) consumes the existing
  scan (`filterText`'s deterministic stage supplies flags and spans), builds the F3
  annotation prompt from the flags + numeric limits, calls the rewrite, re-runs the scan on
  the result, and returns piece + record. `filterText`'s detect-and-record behavior is
  unchanged for all 31 rules; `detectOnly` semantics are not overloaded. The loop's caller
  is the pipeline text seam (`pipeline.ts:1003` neighborhood), gated by a config flag
  (`CONSTRAINT_ENFORCEMENT_ENABLED`, default ON in code but a kill switch, mirroring
  `CLAIM_CHECK_ENABLED`'s convention).
- **KTD16. The sign-blind comparator is fixed before any edit ships.** Four extractor sites
  fold `−5%` onto `5%` (including `claim-check-parity.test.ts`, the guard that certifies
  preservation). Fix, then re-run the parity measurement on the F3 loop's output, then
  enable. A guard that cannot see sign flips licenses the exact damage it exists to refuse.
- **KTD17. Close the false-positive-shaped gaps before the loop can act**: the trailing
  carve-out becomes per-rule (questions exempt in the closing block; sentence length is
  not), which also fixes the single-paragraph-field case that scans a CTA today. The
  under-count gaps (masked-copy word counts, fence suppression) are documented bounds, not
  blockers — they suppress enforcement, never cause a wrong edit.
- **KTD18. `lensConstraints` threads through `SeamContext`.** Add the field to
  `SeamContext`, forward it in the one `FilterInput` literal (`seam.ts:135-149`); the
  pipeline text seam supplies `resolveWriterConstraints(lensVersion).constraints` from the
  value already computed once per artifact at `pipeline.ts:537`. Other seams pass nothing
  and keep house defaults — consistent with R44.
- **KTD19. The generation view is a second approval-time snapshot.** A nullable
  `rendered_generation_markdown` column on `editorial_guideline_versions`, written by the
  approve path from the twelve asserted fields; `loadApprovedEditorialGuideline` prefers
  it and falls back to `rendered_markdown` for pre-existing approvals (falling back is the
  compatibility path, not a quality judgement). Hand-run migration, probe-verified, like
  every DDL in this repo.
- **KTD20. Podcast lens resolution reuses the run/actor pattern.** The route resolves the
  workspace actor first, then `resolveApprovedLensVersion` on the workspace's master lens —
  the request may choose the *articles*, never the *voice*. The structural
  bare-interpolation guard widens its scan roots to cover `src/app/api/podcasts/`.

### Risks

- **Fidelity risk of enforcement edits.** Bounded by KD16 (baseline first, branch on its
  rule) and by R42's convergence rule (ship original + record over shipping damage).
- **Latency/cost at the text seam.** ≈9.4s and ≈$0.02 per enforced piece (measured);
  bounded by the 2-pass cap and the kill switch. The seam already tolerates model calls of
  this order.
- **Adoption may stall (U15).** If operators do not confirm constraints, U14 still acts on
  house defaults (sentence/paragraph rules), so value does not gate on U15 — but the
  `forbid*` rules and the provenance heading stay dormant until it lands. That is stated
  in U15's DoD as a number, not hidden.
- **The generation view changes agent behavior for approved-guideline workspaces** (6 of 11
  active). The change is the *intended* removal of contradictory style guidance; the
  before/after regression check in the global DoD covers the chat path explicitly.

---

## Sequencing

```
U12 (spine correctness)  ──────────────┐
U11 (fidelity baseline, no code) ──────┼──→ U14 (enforcement loop)
                                       │
U13 (non-text delivery)  ──────────────┘        U15 (activation)  — parallel, any time after U12
U16 (generation view)    — after U14 lands (keeps review bandwidth on the centerpiece)
U17 (hygiene)            — anytime; good first-PR filler between reviews
```

1. **U12 first** — smallest, highest-severity correctness set (one trust-boundary hole).
2. **U11 immediately and in parallel** — measurement only, no production code; must
   complete before U14 merges anything that edits prose.
3. **U14** — the centerpiece. Its own internal order: comparator fix (KTD16) → gap closures
   (KTD17) → threading (KTD18) → loop → re-measured parity → narrow `detectOnly` for the
   four ids at the text seam → kill-switch verified.
4. **U13** — independent of U14; can interleave.
5. **U15** — product/ops + small UI; start once U12 merges (the roster state rides it).
6. **U16, U17** — tail.

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U11 | Run the voice-fidelity baseline | `spike/voice-fidelity-baseline` docs; new harness script; result doc on main | — |
| U12 | Approved-lens spine: podcast trust, media-bridge pin, conjunction retirement | `src/app/api/podcasts/generate/route.ts`, `src/lib/agent/media-bridge.ts`, guideline generate/question routes, `onboard/[workspaceId]/page.tsx`, `__tests__/lib/lens/writer-constraints.test.ts` | — |
| U13 | Non-text surfaces read the lens through the assembly | `src/lib/content/render-native-graphic.ts`, `src/lib/brand/brand-brief.ts`, `src/lib/agent/video/build-storyboard.ts`, `editorial-guideline-seeder.ts`, `editorial-guideline-question-generator.ts`, `interview-question-generator.ts` | — |
| U14 | Enforcement: the annotation loop acts at the writer seam | `src/lib/content/slop/{enforce-constraints.ts (new), config.ts, seam.ts, lens-constraints-rules.ts, filter.ts}`, `src/lib/automation/pipeline.ts`, parity comparator sites | U11, U12 |
| U15 | Writer-constraint confirmation adoption | `WriterConstraintsCard` flow, `ClientRoster.tsx`, promotion flow copy; ops runbook | U12 |
| U16 | Guideline generation view + loud saver | approve path, `editorial-guideline-saver.ts`, `brand-identity.ts`, one migration | — |
| U17 | Hygiene and copy truth | docs + 5 small code sites | — |

### U11. Run the voice-fidelity baseline

- **Goal:** Execute the pre-registered forced-choice baseline exactly as designed; land the
  result doc on main. No production code.
- **Requirements:** R37.
- **Approach:** Follow `docs/analysis/2026-08-07-voice-fidelity-RUNBOOK.md` (on the spike
  branch) to the letter: re-pull the 5-client / 35-sample corpus with the committed SQL,
  re-run the contamination screen (recorded expectation: 0/35 dropped — a different count
  means the corpus moved), generate 20 length-matched pieces (±15%, hard throw outside
  0.85–1.18), planted anchor (throws if missed), two judge rounds (kappa < 0.20 voids),
  write `docs/analysis/2026-08-07-voice-fidelity-baseline.md` naming which decision branch
  fired. Budget ≤ $12; abort and report rather than exceed. The generation+judge harness
  does not exist and must be written (the branch is docs-only) — keep it in `scripts/`,
  no production imports.
- **Verification:** result doc reproduces the decision rule verbatim; both void gates
  demonstrably armed (anchor test, kappa gate); raw pairing key sealed until round 1 scored.

### U12. Approved-lens spine correctness

- **Goal:** Every reader of the approved lens resolves the same version; no request can
  choose a lens version; the known-zero-rows conjunction is retired.
- **Requirements:** R38, R39, R40.
- **Approach:**
  1. Podcast route: resolve the workspace actor, drop the `lensVersionId` request field
     (or ignore-and-refuse when present), resolve via `resolveApprovedLensVersion` per
     KTD20. Keep the audio-branch parity: no constraints block (matches writer audio arms).
  2. Media-bridge: replace the newest-`is_current` read with the resolver; pin
     `runs.lens_version_id` from its result. Preserve the personal-workspace arm (sample/qa
     lenses resolve by `newest_current` — the resolver already handles this).
  3. Replace the three `is_current AND is_definitive` sites with the resolver (guideline
     generate, question generator, onboarding badge). The badge distinguishes
     `awaiting_promotion` from absent, so a re-generate no longer blanks it.
  4. Widen the bare-interpolation structural guard's scan roots to include
     `src/app/api/podcasts/` (KTD20), with a positive control on the route's current form.
- **Test scenarios:** a request carrying a foreign `lensVersionId` is refused; a
  post-regenerate workspace can seed a guideline; the badge survives a re-generate; agent
  media on a post-regenerate workspace pins the Definitive version, not the draft; the
  widened guard turns red on a planted bare interpolation in the podcast route.
- **Verification:** unit suite green (compare failing names to main's inherited set);
  `npx tsc --noEmit` no new errors.

### U13. Non-text surfaces read the lens through the assembly

- **Goal:** Kill the last reconstruction, the last fixed slices, and give structured
  consumers the constraints block (v1 R12, finally).
- **Requirements:** R41 (and closes v1 R12/KTD12).
- **Approach:**
  1. `render-native-graphic.ts`: replace the hand-rolled four-field brand voice with a
     bounded brief derived from the assembly (`assembleLensText` output → the existing
     `buildBrandVoiceBrief` pattern) plus the constraints block where the image model can
     use it; no raw payload key reads. A lens missing the old four keys must yield a
     non-empty voice rather than silence.
  2. Agent video: replace the 800-char slice with a derived budget (measured framing, same
     convention as `LENS_DOCUMENT_MAX_CHARS`) or the block + brief; no flat literal.
  3. Guideline seeder + question generator: move off `wrapUserContent`'s 20k
     `sanitizeForPrompt` slice onto the assembly's budget-checked document (these consume
     the *master* lens as input to drafting — same corpus rule as ENG-170: the drafter
     reads the string the system stores). `interview-question-generator` gains the same
     budget treatment for `sample_lens_md`.
- **Test scenarios:** no `json_payload` field access remains in the graphic brand-voice
  builder (structural guard keyed on schema names, not local variables); the longest live
  lens survives the seeder path un-sliced with structure intact; an over-budget document
  throws loudly on every converted path; the agent video brand slot carries no
  `.slice(0, <literal>)`.
- **Verification:** unit suite green; one carousel + one agent-video generation in the
  instrumented workspace before/after, outputs read side by side (regression check, not a
  score).

### U14. Enforcement: the annotation loop acts at the writer seam

- **Goal:** The four lens constraints are enforced on writer text output in production,
  fail-safe, kill-switched, with parity proven by a comparator that can see sign flips.
- **Requirements:** R42, R43, R44.
- **Dependencies:** U11 (binding decision rule), U12.
- **Approach (internal order is the KTD sequence):**
  1. **KTD16**: fix the four sign-blind extractor sites; add negative-figure fixtures that
     fail against the old comparator (one mutation per conjunct, per the #529 lesson).
  2. **KTD17**: per-rule trailing carve-out; single-paragraph-field CTA case; keep GAPs
     3/4/10 as documented under-count bounds.
  3. **KTD18**: thread `lensConstraints` through `SeamContext` from the pipeline text seam
     only.
  4. **KTD15**: build `enforce-constraints.ts` (scan → annotate with numeric limits and
     measured values → constrained whole-piece rewrite with the F3 preservation
     instruction, Sonnet 4.5 → re-scan; ≤2 passes; converge-or-ship-original). Wire at the
     pipeline text seam behind `CONSTRAINT_ENFORCEMENT_ENABLED`. Record
     violations-before/after and pass count in the seam's existing record shape.
  5. Re-run the parity measurement (claim-check parity, corrected comparator) over the
     loop's output on the spike corpus; pre-register the acceptance bound before running.
  6. Narrow `detectOnly` for the four ids **at the text seam's config only** — the shipped
     global config keeps all 31 for the other seams (R44). Update the pinning tests
     deliberately.
  7. If U11 returned 60% < p < 80%: add the per-rewrite fidelity check the prereg
     specifies before step 6. If p ≥ 80%: stop; the plan's stop condition fires.
- **Test scenarios:** a piece with 6+ violations keeps its lead (the right-to-left budget
  problem does not apply to the loop, prove it); a non-converging piece ships original +
  record; facts/links/attributions byte-stable across a repaired corpus (sign-flip fixtures
  included); kill switch verified OFF-path; spoken seams still never edit (planted
  violation on a narration seam stays detect-only); thresholds provably from
  `resolveWriterConstraints` (mutation: swap in `deriveConstraintsFromLens`, a test dies).
- **Verification:** re-measured spike corpus through the shipped loop reports ≥ the F3
  effect direction with `cleanSurvival` 1.0; unit suite green; one live story in the
  instrumented workspace with before/after outputs and per-run counts recorded (global DoD).

### U15. Writer-constraint confirmation adoption

- **Goal:** Confirmed constraints stop being a 0-of-126 feature.
- **Requirements:** R45.
- **Approach:** Add the confirmation ask to the promotion moment (the go-live flow already
  has a completion banner — the card is one click away; link it), a "constraints:
  house defaults" indicator on the roster row, and an ops runbook pass over the ~10 live
  client workspaces with Definitive lenses (pre-fill card exists; a human confirms values
  per client). No new mechanism — the #529 card is the mechanism.
- **DoD is a number:** ≥ 8 of the 10 live client workspaces confirmed (excluding
  personal/test), roster shows the state for the rest, and the confirmed arm of the
  provenance heading has rendered at least once in production (verifiable from a live
  writer prompt record).

### U16. Guideline generation view + loud saver

- **Goal:** The agent's brand document stops carrying guideline style guidance that can
  contradict the lens; guideline saves stop silently discarding keys.
- **Requirements:** R46, R47.
- **Approach:** KTD19 migration (hand-run, probe-verified) + approve path writes the
  12-field generation view; `loadApprovedEditorialGuideline` prefers it; saver returns
  `droppedKeys` in the response envelope and the editor surfaces them. Schema untouched.
- **Test scenarios:** an approved-guideline workspace's brand document contains the twelve
  asserted fields and none of §6's style entries; a pre-existing approval (no generation
  view) still loads via fallback; a patch with an unknown key gets a response naming it.
- **Verification:** unit suite green; one chat-path brand document diffed before/after for
  an approved-guideline workspace.

### U17. Hygiene and copy truth

Checklist unit, one small PR: README/ARCHITECTURE podcast-retirement claims; `seam.ts`
seam-count comment; schema-count comments and the "19 sections"/"23-section" copy pair;
`?locked=master_lens` — read it on the onboarding page (one-line explanation banner) or
delete the param and the false comment; roster brand-setup affordance (v1 R33 second half);
`WorkspaceBrandGuideline.tsx:140` literal → pre-normalized prop or `isWorkspaceUnlocked`;
`master-lens-definitive.ts` header vs inline-predicate mismatch (update the header, or call
the predicate). Ops (not code): archive `ZZ Gate Test 5 Aug` and `ZZ U9b Test`; generate +
promote lenses for Arabian hills / Aurum Media / Uzair or archive them.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit and route suite | `npm run test:run` | all units |
| Single file | `npx vitest run <path>` | all units |
| Real-database suite | `npm run test:integration` | U12 (podcast/actor), U16 (migration) |
| Type check | `npx tsc --noEmit -p tsconfig.json` | all units |

Baselines: compare failing test *names* against `main`, never counts (three agent-effects
failures inherited; sharp/encode tests flake under load; `rpc-trycatch-guard` reds every
run including main). Vercel build is the honest CI signal. A mocked database call proves
nothing for U16's migration — probe prod.

## Definition of Done (global)

- Every R37–R47 implemented or explicitly moved to the follow-up plan by name.
- **The activation ledger reads non-zero:** enforcement records on live pieces, ≥1
  production render of the confirmed provenance heading, confirmed-constraints count
  published in U15.
- One story generated in the instrumented workspace before and after U13 and U14, outputs
  read side by side, per-run anti-slop counts and enforcement records kept. A visibly worse
  output blocks the merge (same regression bar as v1).
- The fidelity baseline result doc is on main and its decision branch is named in U14's PR.
- No new reader of `is_current AND is_definitive`; no new fixed-length lens slice; grep
  guards for both extended where they already exist.
- CLAUDE.md and CONCEPTS.md corrected where this plan changes what a term means
  (enforcement is no longer "detect-only by design"; the guideline's generation role).

## Linear issues (filed 2026-08-07 under epic ENG-233 — titles carry the U-number; board titles win over branch names, per the recorded numbering-drift lesson)

1. **ENG-255** `U11 — Run the voice-fidelity baseline (blocks enforcement edits)`
2. **ENG-256** `U12 — Approved-lens spine: podcast version trust, media-bridge pin, retire the dead conjunction`
3. **ENG-257** `U13 — Non-text surfaces read the lens through the shared assembly (R12/KTD12 completion)`
4. **ENG-250** `U14 — Enforcement: the annotation loop acts at the writer text seam` (converted in place from the reconciliation's enforcement placeholder; blocked by ENG-255 + ENG-256)
5. **ENG-251** `U15 — Writer-constraint confirmation adoption for live clients (DoD: ≥8/10 confirmed)` (converted in place; blocked by ENG-256)
6. **ENG-258** `U16 — Guideline generation view + loud unknown-key saver`
7. **ENG-259** `U17 — Hygiene: stale docs, locked param, roster affordance, literals, ZZ workspaces`

ENG-241 (U8) and ENG-243 (U10) carry dated deferral notes pointing here.

Deferred follow-up (file as backlog, not in this plan): guideline schema reduction to the
twelve fields + house-default refusals (v1 U8/U10), gated on rejection-harvesting existing;
enforcement on spoken/graphic seams (the R44 boundary); the span-rewriter's future for the
27 classifying rules (gated on R28's human corpus, unchanged).

## Sources

- Audit: `docs/analysis/2026-08-07-client-voice-identity-chain-audit.md` (this plan's
  evidence base; five parallel audits + prod probes, 2026-08-07).
- Enforcement design: `docs/analysis/2026-08-06-enforcement-annotation-spike.md` (F3 arm).
- Delivery/projection evidence: `docs/analysis/2026-08-05-projection-delivery-spike.md`,
  `docs/analysis/2026-08-05-lens-delivery-before-after.md`.
- Fidelity baseline design: `spike/voice-fidelity-baseline` branch (prereg + runbook).
- Parity instrument history: `docs/analysis/2026-08-06-claim-check-parity-prereg.md` and
  the #532 merge-commit record of the comparator correction.

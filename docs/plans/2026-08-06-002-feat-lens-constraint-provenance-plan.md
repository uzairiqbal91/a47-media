---
title: Lens Constraint Provenance - Plan
type: feat
date: 2026-08-06
topic: lens-constraint-provenance
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Lens Constraint Provenance

## Goal Capsule

- **Objective:** Make a client's four writing constraints something an operator confirmed, so the values are safe for `docs/plans/2026-08-06-001-feat-lens-constraint-enforcement-plan.md` to rewrite copy against. Confirmed values live on the lens version row and reach both consumers through one resolver.
- **Product authority:** Where the constraint values come from, what the writer block may claim about them, and what happens when nobody confirms. The enforcement rules themselves are that plan's scope, not this one's.
- **Open blockers:** None. The two questions the brainstorm deferred are resolved — storage and the auto-promotion path — and the remainder are implementation-level layout calls.

---

## Product Contract

### Summary

The four per-client writing constraints become values an operator confirms from the client's onboarding page, pre-filled by best-effort extraction and editable. What the operator confirms is what both the writer prompt and the enforcement filter use. Confirming stays optional; a lens promoted without it runs on house defaults. (Today the block makes no provenance statement either way — the claim was withdrawn entirely, and this work re-introduces it against confirmation.)

### Problem Frame

`deriveConstraintsFromLens` recovers four numbers from a client's lens by matching regexes against LLM-written prose. Four review rounds on PR #526 failed to make that work. Rounds 2, 3 and 4 each re-opened the previous round's defect — a clause split added to stop a rejection cue eating a rule beside it turned out to cut `10–20` mid-token, and removing it restored the original defect. Of 45 realistic lens lines, 24 produce a wrong answer. Five of those print a hard limit the client never stated, under a heading asserting the client's own lens stated it. The root cause is not a missing pattern: a regex lexicon is being asked to decide scope — whether a cue governs a particular number — which regexes cannot express.

That was tolerable while the values had no detectable effect on delivery. An arm carrying the winning arm's numbers under a generic heading scored 5.65, an arm carrying LOOSER numbers scored 5.77, p=0.79; only the heading's claim of derivation moved the result, to 4.25. Read that as "no detectable benefit", never as "inert" — the analysis doc says so itself, because the null is underpowered and the contrast was correct-vs-looser. It never tested a wrong-TIGHTER value, which is the direction the surviving extraction defects produce, and the scorer counts violations of the true ceiling, so a model obeying a wrongly-tight cap scores zero and looks better than correct. The writer prompt now carries house defaults for every client for exactly this reason.

The enforcement plan removes that tolerance. It adds four counting rules to the existing slop filter and takes them out of `detectOnly`, so they may edit. Its first draft sourced their per-client thresholds from `deriveConstraintsFromLens`; that plan now forbids it outright, and this plan is where the values come from instead. A `max_sentence_words: 8` recovered from a headline rule stops being a bad suggestion and becomes an instruction to rewrite every sentence in that client's copy to eight words. The failure is silent, because the piece simply reads differently.

Nothing stores these values today. `client_workspaces` has no such column, and the lens payload is six free-text prose fields.

### Key Decisions

- KD1. **Per-client thresholds are a requirement, not a refinement.** Enforcement rewrites copy, so the numbers must be trustworthy enough to act on. (session-settled: user-directed — chosen over shipping enforcement on fixed house thresholds: a terse social brand and a long-form analysis client should not be held to one sentence cap.) Governs R1, R8.
- KD2. **An operator confirms; a machine proposes.** Human confirmation is the only mechanism where a confidently-wrong value is structurally impossible rather than merely unlikely, and at ten workspaces it is a one-time cost. (session-settled: user-directed — chosen over model-based extraction: the client count does not justify automating a judgement we cannot yet measure.) Governs R1, R2, R5.
- KD3. **Unconfirmed clients get house defaults, and the filter still edits them.** Coverage now beats per-client caution. (session-settled: user-directed — chosen over detect-only or skipping the rules for unconfirmed clients.) Governs R6, R9.
- KD4. **Confirming is not a gate.** The constraints appear at approval but never block promotion to Definitive, so nothing new sits on the path to a client going live. (session-settled: user-directed — chosen over making confirmation mandatory: the promotion gate already blocks go-live and should not gain a second reason to.) Governs R3.
- KD5. **The heading's claim follows provenance, not parsing.** The block may say the constraints came from this publication only when a person confirmed them for it. Governs R7.

### Requirements

**Where the numbers come from**

- R1. The four constraints — maximum words per sentence, maximum sentences per paragraph, whether rhetorical questions are allowed in body text, whether exclamation points are — are values an operator confirmed for a client, not values recovered from prose at prompt-assembly time.
- R2. A persistent surface on the client's onboarding page presents the four constraints pre-filled from best-effort extraction, and the operator may edit any of them before confirming. It is reachable whenever the operator opens that client, not only while promoting.
- R3. An operator may promote a Master Lens to Definitive without confirming the constraints.
- R4. Confirmed constraints persist against the lens version they were confirmed for, so re-generating a lens does not silently carry forward values confirmed against different prose.
- R5. Best-effort extraction is a pre-fill only. Its accuracy affects how much correcting an operator does; it never determines what any downstream consumer receives.

**What consumers get**

- R6. A client with no confirmed constraints resolves to house defaults, and every consumer treats that as a real answer rather than an error state.
- R7. The writer's constraints block claims the values came from this publication's lens only when they were confirmed for this publication; otherwise it presents them as house limits. The claim is currently withdrawn entirely — the block presents house limits for every client — so this work re-introduces it against confirmation rather than relaxing an existing conditional.
- R8. Enforcement receives the same `DerivedConstraints` shape whatever the source, so the enforcement plan's factory does not change with this work.

**Existing clients**

- R9. The ten workspaces that already hold a Definitive lens run on house defaults until someone confirms their constraints, and shipping does not wait on a backfill.

### Key Flows

- F1. Operator confirms constraints during approval
  - **Trigger:** Operator opens the client's onboarding page, at any point before or after promotion.
  - **Actors:** Operator; the constraints card.
  - **Steps:** The four constraints appear pre-filled from extraction; the operator corrects what is wrong; the operator confirms. Promotion is unaffected either way.
  - **Outcome:** The lens version carries confirmed constraints. The writer block claims this publication's lens, and enforcement counts against the confirmed numbers.
  - **Covers R1, R2, R4, R7, R8.**

- F2. Operator promotes without confirming
  - **Trigger:** A lens reaches Definitive with nothing confirmed — the ordinary case, since generate auto-promotes workspaces that are not live yet without rendering any dialog.
  - **Actors:** Operator; the generate route.
  - **Steps:** The lens is promoted; the card still shows the values as unconfirmed and remains actionable afterwards.
  - **Outcome:** No confirmed constraints exist for that lens version. Both consumers resolve house defaults, and the writer block presents them as house limits.
  - **Covers R3, R6, R7, R9.**

- F3. Enforcement edits a piece
  - **Trigger:** A generation seam runs the slop filter over a produced piece.
  - **Actors:** The filter; the four counting rules.
  - **Steps:** The seam resolves the client's constraints once per artifact; the counting rules receive them and flag violating spans; flagged spans are rewritten.
  - **Outcome:** The piece satisfies the numbers a person confirmed, or the house numbers when nobody did.
  - **Covers R6, R8.**

### Acceptance Examples

- AE1. **Covers R7.** Given a lens whose constraints were never confirmed, when the writer prompt is assembled, then the constraints block presents house limits and makes no claim about this publication's lens.
- AE2. **Covers R7.** Given a lens whose constraints were confirmed, when the writer prompt is assembled, then the block states the constraints came from this publication's lens.
- AE3. **Covers R4.** Given a lens version with confirmed constraints, when a new Master Lens version is generated, then the new version has no confirmed constraints until someone confirms them against its prose.
- AE4. **Covers R2, R5.** Given extraction recovers a wrong value from a lens, when the operator reviews the approval surface, then the wrong value is visible and correctable before anything consumes it.
- AE5. **Covers R6, R9.** Given one of the ten existing Definitive lenses with nothing confirmed, when a piece is generated for it, then enforcement counts against house defaults and edits accordingly.

### Scope Boundaries

**Deferred for later**

- Having the lens synthesiser emit the four constraints as structured fields at generation time, so the pre-fill is exact and the operator's job becomes a rubber stamp. This is the intended follow-on, and it is worth naming that it revives U4/U5, which was cut. The recorded reason for cutting it was that the derived values do not move delivery outcomes — true, and no longer the relevant test, because enforcement consumes the values to edit copy. Reviving it needs that argument made explicitly, not assumed.
- Model-based extraction of the constraints. The right mechanism at a much larger client count; at ten workspaces it automates a judgement whose accuracy we cannot yet measure.
- Backfilling confirmed constraints for the ten existing lenses ahead of shipping. R9 makes this optional rather than blocking.

**Outside this work**

- The four counting rules, their position-awareness, and the `detectOnly` change. Those belong to `docs/plans/2026-08-06-001-feat-lens-constraint-enforcement-plan.md`.
- Turning the other thirty slop rules editable. That plan ring-fences it as a separate decision needing its own evidence.
- Any change to what promotion to Definitive does to `onboarding_status`.

### Dependencies / Assumptions

- The enforcement plan consumes a `DerivedConstraints`-shaped value on the seam context. This work changes where that value comes from and preserves the shape, so the two can land in either order; enforcement running first simply means every client is on house defaults until confirmations arrive.
- Assumption: ten workspaces currently hold a Definitive lens, and that count is the basis for choosing operator confirmation over automated extraction. If the client count grows by an order of magnitude, KD2 should be revisited rather than inherited.
- Assumption: an operator reviewing a lens closely enough to promote it is well placed to confirm four values about it. Untested — nobody has done this task yet.

### Outstanding Questions

Both questions the brainstorm deferred are resolved — storage by KTD1, the auto-promotion path by KTD2 and the R2 amendment.

**Deferred to Implementation**

- Whether the four values render as one card or fold into the existing client-confirmation card. Both sit in the same place; the split is a layout call best made against the rendered page.
- Whether unconfirmed clients need a roster-level signal in Mission Control. Held out of scope deliberately: per-client visibility is what this plan delivers, and a roster signal is its own surface with its own noise budget.

### Sources / Research

- `docs/plans/2026-08-06-001-feat-lens-constraint-enforcement-plan.md` — the consumer. Its threshold source, its house-default fallback, and its `makeLensConstraintRules` factory are what R6 and R8 are written against.
- `docs/analysis/2026-08-05-projection-delivery-spike.md` — the measurement establishing that the derivation claim is the lever and the values showed no detectable per-client benefit. Read its Limits section before quoting any number from it.
- `src/lib/lens/writer-constraints.ts` — the current extraction, and its own account of why a stored constraints projection was cut.
- `src/lib/clients/lens-client-confirmation.ts` and `src/components/clients/ClientConfirmationCard.tsx` — the operator-confirmed-against-a-version stack this work copies, including the three-way read state and the reason the card lives outside the lens step.
- `supabase/migrations/20260806_lens_client_confirmation_columns.sql` — the template for the columns and the guard-trigger replacement, including its INSERT/UPDATE arm asymmetry.
- `src/lib/content/slop/config.ts` — records that `detectOnly` covering every pattern is a measured outcome rather than a placeholder, which is why the enforcement plan treats the four new rules as a separate decision.
- PR #526 review rounds 1-4 — the reproductions behind the Problem Frame, including the 24-of-45 figure.

---

## Planning Contract

**Product Contract preservation:** changed — R2. The brainstorm placed the surface at "the Master Lens approval surface". Research found that surface usually does not render: `generate/route.ts` auto-promotes workspaces that are not live yet, and neither caller shows a dialog, so the ordinary onboarding journey reaches Definitive without one. R2 now names a persistent surface on the client's onboarding page; F1 and F2 follow it. The intent — an operator confirms, optionally, without gating go-live — is unchanged. All other requirements and IDs are untouched.

### Key Technical Decisions

- KTD1. **Confirmed values are columns on the lens version row, not a `json_payload` field.** Forced by the saver, not preferred: `master-lens-saver` builds a fresh payload and names each preserved key individually, so an unnamed key is dropped on every lens edit — and adding a preserve line would carry values onto prose they were never confirmed against. Those are R4's two failure directions, and they are the bidirectional divergence ENG-173 removed from this same table. Columns give R4 by construction: an edit inserts a new version whose columns are NULL. Governs R4.
- KTD2. **The card lives in the onboarding flow, beside the existing client-confirmation card — not in the lens step or the promote dialog.** (session-settled: user-directed — chosen over the promote dialog: auto-promotion means that dialog usually never renders.) Two further reasons are recorded in the codebase already: a card hung off the lens step disappears when the operator navigates away, because the accordion renders a step's content only while active — and that "come back later" visit is the whole use case; and `PipelineStepper` is being restructured concurrently by the three-step onboarding work on a sibling branch. Governs R2, R3.
- KTD3. **The guard trigger is required and does not protect the app path.** New columns on `lens_versions` need a migration that `CREATE OR REPLACE`s the existing guard, because the table carries a blanket grant and its update policy has a `USING` with no `WITH CHECK` — every column is client-writable unless a trigger names it. But staff sessions run as `service_role`, so the trigger never fires for our own routes. Review the write path as if the trigger did not exist: the control is the workspace → lens → version scoping inside the helper. Governs R1.
- KTD4. **One read path, shared by both consumers.** The writer prompt and the enforcement filter resolve confirmed values through the same function against the same columns. Two stores is the shape that made an approval-void a complete no-op elsewhere in this codebase, and a test mocking one consumer's read proved nothing about the other. Governs R6, R8.
- KTD5. **Reads are pinned to the version, never the lens.** "Confirmed values exist for a version of this lens" must not clear a question about *this* version. The same distinction already governs how definitive-ness is read. Governs R4, R7.
- KTD6. **Resolve the values before any write in the approval flow, never by re-querying after one.** A promotion-time guard here previously queried state the same request had already changed, so it was permanently false and every re-generate silently re-promoted live clients — with no error. Any check that confirmed values exist must read state pinned before the mutating call. Governs R3.
- KTD7. **Unconfirmed and read-failed are different answers.** House defaults are a real answer for an unconfirmed client (R6); a failed read is not, and must not be rendered as "not confirmed" beside an action whose write would overwrite a real record. The existing confirmation card carries this three-way state for exactly this reason, and pairs the failure with a deduped ops alert. Governs R6.

### High-Level Technical Design

```mermaid
flowchart TB
  subgraph capture["Capture — U1..U4"]
    L[lens version prose] --> E[extraction: pre-fill only]
    E --> C[constraints card on the onboarding page]
    C -->|operator edits, confirms| R[route]
    R --> COL[(four columns on the lens version row)]
  end
  subgraph consume["Consume — U5, U6"]
    COL --> RES[one resolver, version-pinned]
    RES -->|confirmed| W[writer block: claims this publication]
    RES -->|absent| H[writer block: house limits]
    RES --> SEAM[seam context, for the enforcement plan]
  end
  E -.->|never| RES
```

The dotted edge is the point of the design: extraction reaches the operator, never the consumers.

### Assumptions

- The migration template's header says NOT APPLIED, but a sibling migration in this family carrying the same header was already live on prod. Verify by comparing `md5(prosrc)` against `pg_proc` rather than trusting the header.
- Ten workspaces hold a Definitive lens. If that grows by an order of magnitude, KD2 (human confirmation over model extraction) should be revisited rather than inherited.

---

## Implementation Units

### U1. Columns and guard trigger

- **Goal:** Four nullable columns on `lens_versions` holding confirmed values, plus attribution, with the guard trigger extended to cover them.
- **Requirements:** R1, R4. Covers KTD1, KTD3.
- **Dependencies:** none.
- **Files:** `supabase/prepared/<date>_lens_writer_constraints_columns.sql` (staged, hand-run, then graduated into `supabase/migrations/`).
- **Approach:**
  1. Add the four value columns plus `constraints_confirmed_at` and a recorded-by pair, all nullable with no default — so a row that omits them has claimed nothing.
  2. `CREATE OR REPLACE` `lens_versions_block_client_definitive_writes()`, reproducing the existing arms verbatim and adding the new columns. Diff the reproduced arms against the current function before applying.
  3. Keep the revoke/grant footer.
- **Patterns to follow:** `supabase/migrations/20260806_lens_client_confirmation_columns.sql` — including its arm asymmetry: the INSERT arm tests `IS NOT NULL` (claiming), the UPDATE arm tests `IS DISTINCT FROM` in both directions (writing is forgery, clearing is erasure).
- **Execution note:** Probe prod for the guard's actual state before writing the replacement; do not trust the header of any migration in this family.
- **Test scenarios:**
  - A client-role INSERT setting any confirmed column is rejected.
  - A client-role UPDATE writing a confirmed value is rejected.
  - A client-role UPDATE *clearing* a confirmed value is rejected.
  - A `service_role` write succeeds — documenting that the trigger does not police our own routes.
  - An unrelated client-role UPDATE (lens prose) still succeeds — the guard must not brick legitimate edits.
- **Verification:** The guard exists on prod with the new columns named, verified by reading `pg_proc`, not by the migration's header.

### U2. Read and write module

- **Goal:** One module owning both directions, so the two consumers cannot drift.
- **Requirements:** R1, R4, R6. Covers KTD4, KTD5, KTD7.
- **Dependencies:** U1.
- **Files:** `src/lib/clients/lens-writer-constraints.ts`, `src/lib/clients/__tests__/lens-writer-constraints.test.ts`.
- **Approach:**
  1. A shared column-list constant used by both read and write, so a widened write cannot outrun the read.
  2. `recordConfirmedConstraints` — server-derives every attribution field; the operator supplies only the four values. Scope the write by workspace → lens → version and re-pin that scoping on the UPDATE itself.
  3. `loadConfirmedConstraints` — version-pinned, returning a three-way result: confirmed values, explicitly unconfirmed, or read-failed.
  4. A resolver returning a `DerivedConstraints` for the consumers: confirmed values when present, house defaults when absent.
- **Patterns to follow:** `src/lib/clients/lens-client-confirmation.ts` — the shared-columns constant, the server-derived attribution, and the no-currency-filter read.
- **Test scenarios:**
  - Confirmed values round-trip and come back pinned to the version they were written against.
  - A version with nothing confirmed returns the unconfirmed state, and the resolver returns house defaults.
  - A read failure returns the failed state — distinct from unconfirmed, asserted on the discriminant, not on the values.
  - The write refuses a version belonging to a different workspace.
  - The write refuses a version whose lens type is not master.
  - The shared column constant covers every column the write sets — a test that fails if the write names a column the read does not select.
- **Verification:** Both directions exercised against a real Postgres fixture, not only mocks, since the scoping predicate is the control KTD3 leaves standing.

### U3. Confirmation route

- **Goal:** An authenticated, workspace-scoped endpoint the card posts to.
- **Requirements:** R1, R2.
- **Dependencies:** U2.
- **Files:** `src/app/api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints/route.ts`, `__tests__/api/clients/master-lens/writer-constraints.test.ts`.
- **Approach:** Mirror the client-confirmation route: auth → staff workspace session → validate the body → assert the lens belongs to this workspace → delegate to U2. Validate each value against a plausibility band and reject out-of-band input rather than storing it.
- **Patterns to follow:** `src/app/api/clients/[workspaceId]/master-lens/[lensId]/client-confirmation/route.ts`.
- **Test scenarios:**
  - Unauthenticated request is refused.
  - A non-staff actor on someone else's workspace is refused.
  - A lens id belonging to another workspace is refused, and nothing is written.
  - Out-of-band values are refused with a message naming the bound.
  - A valid confirmation persists and returns the stored values.
- **Verification:** The refusal cases assert that no write occurred, not merely that the status was non-200.

### U4. The constraints card

- **Goal:** A persistent surface showing the four values pre-filled, editable, and confirmable, with unconfirmed and read-failed visibly different.
- **Requirements:** R2, R3, R5. Covers KTD2, KTD7.
- **Dependencies:** U3.
- **Files:** `src/components/clients/WriterConstraintsCard.tsx`, `src/app/mission-control/onboard/[workspaceId]/page.tsx`, `src/components/mission-control/OnboardingFlow.tsx`, `__tests__/components/clients/WriterConstraintsCard.test.tsx`.
- **Approach:**
  1. Render beside the existing client-confirmation card in the onboarding flow — not inside the lens step.
  2. The page loader returns the three-way state and never throws the page; a read failure raises a deduped ops alert.
  3. Pre-fill from extraction when nothing is confirmed, labelled as a suggestion. Numeric inputs keep the raw string while typing so a half-typed value is not destroyed.
  4. Promotion is untouched — no code path gains a dependency on this card.
- **Patterns to follow:** `ClientConfirmationCard.tsx` for the three-way state and placement; `EditorialGuidelineFieldControl.tsx` for the numeric input behaviour.
- **Execution note:** Any local state seeded from a version prop must re-sync when the version changes. That failure has recurred three times in this component family.
- **Test scenarios:**
  - Unconfirmed renders the pre-filled suggestion and an action to confirm.
  - Read-failed renders distinctly and offers no write action.
  - Confirmed renders the stored values and which version they belong to.
  - Re-generating the lens re-syncs the card to the new version rather than showing the previous version's state.
  - Confirming posts exactly the four values and nothing derived client-side.
  - The card is reachable with the lens already Definitive — the ordinary auto-promoted case.
- **Verification:** The re-sync scenario is the one that must fail before the fix; write it first.

### U5. Confirmed values reach generation

- **Goal:** The writer and the seam context receive resolved constraints, version-pinned.
- **Requirements:** R6, R8. Covers KTD4, KTD5.
- **Dependencies:** U2.
- **Files:** `src/lib/automation/pipeline.ts`, `src/lib/lens/approved-lens.ts`, `src/lib/automation/orchestrator.ts`, `src/lib/lens/writer-constraints.ts`, `__tests__/lib/lens/writer-constraints.test.ts`.
- **Approach:**
  1. Widen the version selects so the confirmed columns come back with the row already being loaded — three sites in `pipeline.ts` and the shared column list in `approved-lens.ts`.
  2. Resolve once per artifact where the lens text is already resolved, and pass the result down rather than re-querying.
  3. `buildLensPromptBlock` takes resolved constraints instead of deriving from text.
- **Execution note:** The structural tests pinning eight lens sites and the two-constrained/six-plain split match the literal call expression and will break on the signature change. They are deliberate pins with measurement behind them — update them, do not delete them.
- **Test scenarios:**
  - A confirmed client's values appear in the built prompt.
  - An unconfirmed client's prompt carries house defaults.
  - The resolver is called once per artifact, not once per field.
  - The structural site-count pins still hold after the signature change.
  - A confirmed value on a superseded version does not reach a prompt built from the current version.
- **Verification:** The last scenario is KTD5 stated as a test; it must fail if the read is keyed on lens rather than version.

### U6. Re-introduce the provenance claim, keyed on confirmation

- **Goal:** The block may say the limits came from this publication — and only when a person confirmed them for it.
- **Requirements:** R7. Covers KTD5.
- **Dependencies:** U5.
- **Files:** `src/lib/lens/writer-constraints.ts`, `__tests__/lib/lens/writer-constraints.test.ts`.
- **Approach:** The heading branches on confirmation, not on whether extraction matched. The current frame is pinned literally by a test written when the claim was withdrawn; that pin becomes two — one per branch.
- **Test scenarios:**
  - Confirmed values produce the claiming heading.
  - Unconfirmed produces the house heading.
  - Extraction matching every field does NOT produce the claiming heading — the withdrawal's guarantee must survive the re-introduction.
  - Both frames are pinned literally, so a provenance sentence added anywhere in either body fails.
- **Verification:** Mutation — make the heading branch on `derivedFields` again; the third scenario must go red.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit and component suites | `npm run test:run` | U2-U6 |
| Type check | `npx tsc --noEmit` — 8 pre-existing errors, none in touched files | all |
| Guard on prod | Read `pg_proc` and compare `md5(prosrc)` | U1 |
| Real-Postgres integration | The existing integration suite | U1, U2 |

Two rules this plan inherits from the repo's own history. Assert against the persisted value, never against the derivation that produced it — deriving one thing from another proves they are linked, not that either is right. And build each negative fixture so it isolates the branch under test; a fixture that trips some other refusal first will pass whether or not the branch works.

## Definition of Done

- An operator can confirm four values for a client from the onboarding page, correct a wrong pre-fill, and see what they confirmed on returning.
- Confirming is never required to promote a lens, and no promotion path gained a dependency on it.
- Editing a lens leaves the new version unconfirmed, with the previous version's confirmation still attached to the version it was made against.
- The writer receives confirmed values for a confirmed client and house defaults otherwise, resolved through one path shared with the enforcement filter.
- The block claims this publication's lens only when a person confirmed it.
- Unconfirmed and read-failed are visibly different, and a failed read raises an ops alert rather than offering a write that would overwrite a real record.
- The guard trigger names the new columns on prod, verified by reading `pg_proc`.
- The ten existing clients continue to publish, on house defaults, with no backfill required.

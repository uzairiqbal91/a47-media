---
title: Client Voice and Identity Chain - Plan
type: refactor
date: 2026-08-05
topic: client-voice-identity-chain
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Client Voice and Identity Chain - Plan

## Goal Capsule

- **Objective.** Make every generated content output carry the client's full voice and identity: the Master Lens becomes the single source of voice and the workspace unlock gate, and the Editorial Guideline keeps only the business rules that writing samples can never reveal.
- **Product authority.** The Master Lens owns voice and, on reaching Definitive, unlocks the workspace without a human approval step. The Editorial Guideline owns asserted business rules and keeps its approval step. Product behavior is owned by the R-IDs; implementation mechanism by the KTDs.
- **Stop conditions.** Stop and ask if the definitive-flag guard cannot admit all four legitimate service-role writers, or if the derived lens budget cannot fit the longest live lens inside the shipping prompt.
- **Execution profile.** U1 ships alone and first. U2–U7 are lens delivery. U8 and U10 are the guideline. U9 moves the unlock gate and follows U1. Prove the guard against a real database, never a mock.
- **Tail ownership.** Per-unit verification below; the plan does not own branch or PR strategy.

**Product Contract preservation:** changed — R3 (approval retained; only the unlock trigger moves), R17 (rewritten: its staff-ownership invariant was false against production), AE2 (corrected: the load path refuses before the render fallback is reachable). R21–R29, KD10–KD13 added. All other requirements and IDs unchanged.

---

## Status and Amendments (2026-08-05)

| Unit | Status |
|---|---|
| U1, U2, U3 | **SHIPPED** — PR #511, merged `ffdcf815`. The U1 migration is applied to production. |
| U6a (R13, R14) | **SHIPPED** — PR #512. Split out of U6; see A2. |
| U4, U5 | **CUT** on measured evidence; see A3. |
| U6 (R8, R11, R12) | **RESHAPED** into a constant block; see A3. |
| U7 | Outstanding; dependency retargeted from U6 to U6a (shipped). |
| U8, U9, U10 | Unchanged and outstanding. |

**A1. U1–U3 closed the measured deficit.** Lens text reaching the writer went 7,807 → 11,794
characters on the same story; anti-slop instances 37 → 20. The unlock gate did not move — U9 still
owns that.

**A2. R13/R14 were split out of U6 as U6a and shipped early, because U2 changed their urgency.**
Before U2 the Voice Fidelity Sample reached no model at all; whole-document delivery put it in the
writer's prompt as ordinary prose, and 6 of the 15 live master lenses carry a percentage or a
million/billion figure inside it. Neither requirement needs the projection, so neither needed U4.
Containment landed in the **shared assembly** rather than at the writer call site the unit named:
with U2 shipped, the writer is one of four consumers, and containing it at one would leave the
sample raw in the other three.

**A3. U4 and U5 are cut. Per-client derivation shows no detectable benefit, and the machinery those
units build exists only to serve it.**
Measured over 120 trials, pre-registered before any model call, against the production free-form-text
writer prompt minus three arm-invariant blocks — full method, limits and reproduction in
[`docs/analysis/2026-08-05-projection-delivery-spike.md`](../analysis/2026-08-05-projection-delivery-spike.md).

Delivering the constraints as a structured block halves violations (7.60 → 3.97 per piece). Deriving
them per client shows nothing measurable: an arm carrying the derived arm's exact values under a
generic heading scored the same as an arm carrying *looser* values (5.65 vs 5.77, p=0.79), and an arm
holding only the derived heading over a generic body reproduced the full effect (4.25 vs 3.97,
p=0.62). A model cannot see whether text was derived; it sees the block.

Three qualifications the analysis carries and this amendment inherits:

- **The nulls are underpowered, not zero.** At n≈20–30 the smallest detectable effect is ~1.3–1.6
  violations and the confidence intervals admit up to ~1.0–1.4. This is "no detectable per-client
  benefit", not "inert". Cutting U4/U5 is a cost-benefit call under that uncertainty.
- **The replacement is worth ~50% of the gap (95% CI 25–76%), not ~89%.** The 39% heading step was
  produced by the wording *"derived from this lens"* — which R8 below forbids a hardcoded block from
  claiming. The only honest comparator is arm C (house-default values, generic heading): −1.83, 50%.
  Arm D is not usable — it carries the per-client values R8 forbids *and* was handed the exact
  thresholds the scorer measures against. No arm tested the heading R8 actually mandates.
- **A truthful attribution is the untested arm worth running.** If "derived from this lens" is
  genuinely worth 1.40 violations, a *truthful* version of that heading is the cheap experiment — and
  it needs one honest sentence, not a synthesiser, a payload, a regeneration lifecycle, a staleness
  marker and three drift defences. What the spike does settle for U4/U5 as scoped is that the
  per-client **values** those units keep fresh bought nothing measurable (3%, n.s.).

Consequences for the contract:

- **R4, R5, R6, R7, R23 are withdrawn.** They describe emitting, persisting, regenerating and
  surfacing a per-version projection. Nothing measurable depends on the projection being per-version,
  so the lifecycle that keeps it fresh has nothing to keep fresh. KD5, KD6, KTD1, KTD2, KTD6 and
  KTD11 fall with them.
- **R8 survives in reduced form, and its owning unit moves from U4 to U6.** The constraints still
  reach the writer in machine-checkable form — as a constant block with house-default values,
  honestly framed as binding for the publication, not as a derived artifact. It must not claim a
  derivation that did not happen, which is also why its measured value is arm C's ~50% (CI 25–76%)
  rather than the ~89% first reported.
- **R11 and R12 survive**, satisfied by that constant block rather than by a projection. U6 shrinks
  to inserting it plus pointing the structured-only consumers at it.
- **KD4 (derived and asserted data never share an artifact) is no longer load-bearing here** — there
  is no derived artifact left in the lens payload.

**A4. The deferred enforcement item is now the highest-value remaining work in this plan.** Zero of
120 generated pieces satisfied all four constraints; the best arm still averaged 3.97 violations.
Delivery halves the problem and nothing validates the finished piece. That was already listed under
*Deferred to Follow-Up Work*, on the argument that R8 "gives them a checkable form and delivers them
to the writer". The measurement shows delivery alone does not close it.

**A5. Read A3 with its limits.** Sentence length is ~95% of all violations recorded; the other three
constraints had floor effects in every arm including the control, so this is effectively a
one-constraint experiment on one client with one article and one model. Two of the five arms were
added after the first run to break a confound and carry no multiple-comparison protection. The
pre-registered decision rule, applied literally to the three original arms, fires "build U4/U5"; it
is overridden deliberately because the contrast it rested on conflated framing with values, and the
values were the half with no detectable effect.

Two further limits were added to the analysis after this amendment was first written, and both bear
on A3.

First, the study is **underpowered** to call the per-client nulls zero — the smallest reliably
detectable effect is ~1.3–1.6 violations, so "no detectable per-client benefit" is the claim, and
cutting U4/U5 is a cost-benefit call under that uncertainty rather than a measurement of zero.

Second, **four scoring defects** were found in the harness after the run; three are fixed and one is
still present. Do not read them as harmless. Each is a constant *procedure*, but its magnitude on a
given piece depends on that piece's formatting — and formatting is exactly what a block instructing
the model on sentence and paragraph structure may change. So **how far the Δ survive is not
established**: the analysis says so in terms, and one of the four is labelled differential there.
Treat the absolute rates in A4 as wrong — "zero of 120" means "no piece came close", not a count —
and the Δ this amendment rests on as probably-but-not-provably intact. The check that would settle it
is named in the analysis and has not been run.

---

## Product Contract

### Summary

The Master Lens becomes the sole source of brand voice and the workspace unlock gate. All generation paths send the whole approved lens through one shared assembly, and the writer additionally receives a constant block of machine-checkable constraints ahead of the prose. *(Amended 2026-08-05, A3: this sentence originally promised a **derived** per-version projection; that was cut.)* The Editorial Guideline shrinks to 12 asserted business rules and keeps its approval step, which no longer unlocks the workspace.

### Problem Frame

An instrumented trace of 73 model calls across five live generations in the `xyz-2` workspace established what each stage of production actually receives.

The writer reads 59% of the approved Master Lens. Every generation path renders the lens through a helper that reconstructs markdown from six structured fields; the approved document sits unread in the same row. Across the ten workspaces with a Definitive lens, 33.7%–43.0% of approved voice guidance never reaches any model — including the Voice Fidelity Sample, the paragraph written to let a client confirm the lens sounds like them.

The Editorial Guideline reaches no generation seam. Of its 122 fields, 74 carry a value and zero appear in any prompt from those five runs.

The redundancy has three shapes, each with a different owner. Fields duplicate the lens — a closing convention lives in both, and the generated article followed the lens copy. Fields duplicate a workspace column — the guideline's review threshold reads `0.85` against a column validated 0–100, so the copy is not merely redundant but in the wrong unit. Fields duplicate a code constant — the guideline's banned-word list repeats terms the anti-slop catalogue already carries.

The fields only the guideline can hold — commercial, legal, and escalation policy — are 23% filled, because filling them needs an operational interview the guideline's own appendix describes and nobody runs.

The cost is not theoretical at every layer. The guideline sets sentence case for headlines; the anti-slop filter detected five title-case headings in the generated article with exact offsets; all five shipped. Three mechanisms knew the rule and none acted.

### Key Decisions

- KD1. **The Editorial Guideline serves generation first, not human readers.** (session-settled: user-directed — chosen over a client-facing document, an AM working document, or an approval artifact: duplication with the lens becomes cost rather than helpful context.) Governs R1, R2.
- KD2. **The Master Lens becomes the client-approved artifact and the workspace unlock gate.** (session-settled: user-directed — chosen over rendering a human view from the config, splitting into a third artifact, or dropping the client-facing document.) Governs R15, R17.
- KD3. **The lens owns everything derivable from the client's own writing, including stylistic refusals; the guideline owns only what samples cannot reveal.** (session-settled: user-directed — chosen over keeping structured copies for enforceability: the lens already carries its own "words and framings to avoid".) Governs R1, R2, R8.
- KD4. *(NO LONGER LOAD-BEARING HERE, A3 — no derived artifact remains in the lens payload.)* **Derived and asserted data never share an artifact.** (session-settled: user-directed — chosen over one config with per-field provenance markers: a derived artifact can be regenerated at will only if it holds nothing a human asserted.) Governs R2, R4, R5.
- ~~KD5.~~ **(WITHDRAWN, A3.)** ~~The synthesiser emits the projection at generation; a narrow extraction pass regenerates it on edit.~~ (session-settled: user-approved — amended from "synthesiser only, never an extraction pass" once review established the two cannot coexist: the synthesiser rewrites the whole document from the sample and Q&A lenses, so running it on a save would destroy the operator's edit. The original intent — prose and structure born together — is preserved at generation, which is the only moment it can hold.) Governs R4, R6.
- ~~KD6.~~ **(WITHDRAWN, A3.)** ~~The projection regenerates on every lens save.~~ (session-settled: user-directed — chosen over hash-stamped fallback, block-promotion-until-rebuilt, or read-only prose.) Governs R6, R7.
- KD7. **The Voice Fidelity Sample ships wrapped and labelled rather than stripped.** (session-settled: user-directed — chosen over removing it from the writer prompt.) Governs R13, R14, R27.
- KD8. **House-default refusals now, rejection-harvesting as the accretion path, operational interview only on demand.** (session-settled: user-directed — chosen over committing to the interview up front.) Governs R18. Rejection-harvesting is deferred to follow-up work.
- KD9. **Migration lands before house defaults.** (session-settled: user-directed — chosen over defaults-first or same-release: nothing reads these fields today, so a sparse window is cosmetic.) Governs R20.
- KD10. **Guideline approval is retained; only the unlock trigger moves to the lens.** (session-settled: user-directed — chosen over removing approval: the approve step is the sole writer of the snapshot the agent's brand document reads, and the sole gate on the anti-slop per-masthead declaration, so removing it would switch both off silently.) Governs R3, R21.
- KD11. **Automatic promotion to Definitive during onboarding is retained.** (session-settled: user-directed — chosen over making promotion an explicit human act.) The gate therefore certifies that a Definitive master lens exists for the workspace, not that a human read it, and workspaces unlock one step earlier than today. This makes the database guard (R16, R30) and the workspace-scoped predicate (R17) the only remaining controls on the gate. Governs R15, R16.
- KD12. **Brand research retargets to the surviving competitors field.** (session-settled: user-directed — chosen over retiring the feature or widening the field cut.) Governs R28.
- KD13. **The guideline step becomes optional post-launch configuration, presented outside the numbered steps.** (session-settled: user-directed — chosen over keeping approval as the onboarding completion ceremony, and over leaving it as a permanently-optional step 4 that would read as unfinished work on every client.) Governs R29, R36.
- KD14. **Promotion carries its own completion state; the client confirmation is recorded but never gates.** (session-settled: user-directed — chosen over keeping guideline approval as the ceremony, over no explicit signal at all, and over making the client's confirmation block go-live, which would reverse KD11.) Onboarding keeps one visible finish line and the Voice Fidelity Sample keeps the purpose it was built for, without adding a wait to any onboarding. Governs R34, R35.

### Requirements

**Editorial Guideline reduction**

- R1. The Editorial Guideline schema carries exactly twelve fields: `banned_beats`, `ignore_regions`, `competitors`, `min_independent_sources`, `anonymous_source_policy`, `correction_policy`, `sponsor_sensitive_topics`, `political_alignment`, `coi_disclosures`, `review_named_entities`, `review_keywords`, `red_lines`.
- R2. A field qualifies for the guideline only when a human must assert it and no amount of client writing could reveal it. Commercial relationships, legal policy, and escalation routing qualify; anything about how the client writes does not.
- R3. Approving the Editorial Guideline no longer unlocks a workspace. The approval step, its snapshot write, and its consumers are otherwise unchanged.
- R21. Both consumers of the approved guideline — the chat agent's brand document and the anti-slop per-masthead declaration — behave after the reduction exactly as they do today for a workspace whose guideline is approved. For a workspace that never approves one, both are inert, and that is a defined steady state rather than a transient onboarding phase.
- R28. The brand-research pass writes only to the surviving competitors field.

**Derived lens projection** *(A3: mostly withdrawn — see the note below)*

> **WITHDRAWN 2026-08-05 (A3), except R8.** R4, R5, R6, R7 and R23 describe emitting, persisting,
> regenerating and surfacing a per-version projection. No such artifact will exist. They are kept
> here struck rather than deleted so the amendment's reasoning stays auditable.

- ~~R4. The Master Lens synthesiser emits a structured projection alongside the prose in the same generation, from the same input.~~ **(withdrawn, A3)**
- ~~R5. The projection is derived, never authored. No surface allows a human to edit it independently of the prose it derives from.~~ **(withdrawn, A3)**
- ~~R6. Saving an edited lens regenerates the projection.~~ **(withdrawn, A3)**
- ~~R7. A failed regeneration does not fail the save; the projection is marked stale, and a stale projection is treated as absent by every consumer.~~ **(withdrawn, A3)**
- R8. **(SURVIVES, reduced — now owned by U6.)** The constraints that have a machine-checkable form reach the writer as a structured block — at minimum headline length bounds, headline case, maximum sentence length, and maximum paragraph length. The block is a **constant** carrying house-default values, framed as binding for the publication. It must not claim a derivation that did not happen.
- ~~R23. An operator can see that a lens's projection is stale, and can retry the regeneration.~~ **(withdrawn, A3)**

**Lens delivery to generation**

- R9. Every generation path sends the whole approved lens document rather than a reconstruction from its structured fields.
- R10. A lens version with no full document falls back to the six-field reconstruction. The fallback is keyed on the document's absence, never on its length or quality.
- R11. The writer receives the constraints block first and the full lens prose below it. *(A3: "projection" here is now R8's constant block.)*
- R12. Consumers that need only structured values read the constraints block and never the prose. *(A3: same.)*
- R13. The Voice Fidelity Sample reaches a model inside a delimiter marking it a style demonstration and not source material, with an instruction to match its rhythm and never its content.
- R14. The delimiter tag used by R13 is in the stripped-tag list, so a lens cannot close its own wrapper and escape containment.
- R24. One shared assembly produces the lens text for every generation consumer, so the call sites cannot drift apart. The print and export paths, which serve humans rather than models, are out of scope per Scope Boundaries.
- R25. The chat path receives the same brand voice as the automation path at every stage, including angle selection.
- R26. Every reader of "the approved lens" resolves to the same version, including in the window after a re-generate when the Definitive version is no longer the newest.
- R27. The podcast path applies R13's containment and sends no internal payload key the writer path does not send.

**Unlock gate**

- R30. The columns the unlock predicate reads — a lens version's type, and its lens row's type and owning workspace — are guarded at the database boundary alongside the definitive flag, so no token-bearing writer can make a lens satisfy the gate by retyping or rescoping it.
- R31. No workspace that is unlocked before this change becomes locked by it.
- R32. A failed promotion surfaces to the operator rather than leaving the workspace silently locked.
- R33. An operator can reach the Editorial Guideline for a workspace that is already unlocked.
- R34. Promotion renders a persistent completion state on the Master Lens step, naming the workspace as live and dated, so onboarding has one visible finish line.
- R35. An operator can record that the client confirmed the Master Lens sounds like them — who confirmed, when, and against which version. The record displays on the lens and never gates promotion or unlock.
- R36. The Editorial Guideline is presented outside the numbered onboarding steps, so the required steps can all read complete.

- R15. The workspace unlock gate keys off the Master Lens reaching Definitive rather than off guideline approval.
- R16. The definitive flag on a lens version is guarded at the database boundary so no token-bearing writer can set it. The guard admits the service identity, whose four legitimate writes are the always-false insert, the carry-forward insert that preserves Definitive across an edit, the sibling-demote update, and the promotion routine's set-to-true update. This ships ahead of or with R15, never after.
- R17. The unlock gate is satisfied only by a Definitive version of a **master** lens whose lens row belongs to **this** workspace. A definitive sample or Q&A version, or a definitive version of a lens not scoped to the workspace, does not unlock it.
- R22. At most one version of a lens is Definitive at a time, enforced by the database rather than by convention.
- R29. Every operator-facing surface states that the workspace unlocks automatically once the Master Lens reaches Definitive, and that the Editorial Guideline is optional configuration afterwards that switches on the agent's brand document and the per-masthead anti-slop declaration. The surfaces are the workspace-locked refusal text, the onboarding flow page, the guideline step, the pipeline stepper, the workspace layout, the workspace brand tab, and the Mission Control roster.

**Population and migration**

- R18. Platform-default refusals populate the twelve fields, marked as defaults and never as a client's own word.
- R20. The ten live guidelines keep their stored payloads through the reduction; house defaults follow in a later release.

### Key Flows

- F1. Lens generation *(A3: the projection half is withdrawn)*
  - **Trigger:** Staff generates or regenerates a Master Lens.
  - **Steps:** The synthesiser produces the prose; the version persists; during onboarding the version is auto-promoted to Definitive. *(A3: the projection half is withdrawn.)*
  - **Outcome:** An approved lens version, and an unlocked workspace.
  - **Covers R15.** ~~R4, R5~~ withdrawn (A3).

- ~~F2. Hand-edit and regeneration~~ — **WITHDRAWN (A3).** The whole flow existed to keep a projection
  fresh. With no projection there is nothing to regenerate; a save is just a save.
  - ~~**Covers R6, R7, R23.**~~

- F3. Generation
  - **Trigger:** The agent or an automation starts a content run.
  - **Steps:** Angles, angle selection, storyboard, and the writer each receive the whole lens through one shared assembly; the writer additionally receives the constant constraints block first; image and video paths take that block alone. *(A3: "projection" here is now the constant block of R8.)*
  - **Outcome:** Every stage reads the same approved voice, in the form it can act on.
  - **Covers R9, R10, R11, R12, R24, R25, R26.**

### Acceptance Examples

- ~~AE1. Stale projection is never read~~ — **WITHDRAWN (A3): nothing can be stale.**
  - ~~**Covers R7.**~~
  - ~~**Given** a lens whose prose was edited and whose projection regeneration failed.~~
  - ~~**When** a content run starts.~~
  - ~~**Then** the writer uses the lens prose, and the image and video paths run without projection constraints exactly as they do today — neither acts on the pre-edit projection.~~

- AE2. A lens without a full document still generates
  - **Covers R10.**
  - **Given** a workspace whose Definitive version is a lens carrying no full document.
  - **When** a content run starts.
  - **Then** generation proceeds on the six-field reconstruction, rather than receiving an empty brand voice or refusing to load.

- AE3. Fidelity sample content does not surface
  - **Covers R13, R27.**
  - **Given** a lens whose Voice Fidelity Sample contains invented figures on a topic close to the story being written.
  - **When** the writer or the podcast path produces a piece.
  - **Then** no figure appearing only in the fidelity sample appears in the output.

- AE4. Guideline approval no longer unlocks
  - **Covers R3, R15.**
  - **Given** a workspace with no Definitive master lens.
  - **When** its Editorial Guideline is approved.
  - **Then** the workspace stays locked, and the guideline's own consumers still receive it.

- AE5. Direct writes to the definitive flag are refused
  - **Covers R16.**
  - **Given** a token-bearing caller who owns the lens.
  - **When** they set the definitive flag on a lens version directly rather than through the promotion path.
  - **Then** the write is refused at the database boundary, and the three legitimate service-role writes still succeed.

- AE6. A foreign definitive lens does not unlock
  - **Covers R17.**
  - **Given** a workspace whose lens reference points at a lens not scoped to that workspace, whose current version is a definitive Q&A lens.
  - **When** the unlock gate is evaluated.
  - **Then** the workspace stays locked.

- AE7. The full lens survives the prompt budget
  - **Covers R9.**
  - **Given** the longest live lens document.
  - **When** it is assembled for the writer.
  - **Then** the assembled text contains the document's final section, and the budget check fails loudly rather than truncating.

### Scope Boundaries

- A voice-fidelity metric. Nothing scores whether output sounds like the client, so these changes ship on the argument that the machine should receive documents it already holds, not on measured improvement.
- Rebalancing the storyboard against the voice in the writer's prompt.
- Building the operational interview.
- The print and export paths, which serve humans rather than models. Their prefer-then-fallback shape covers sample and Q&A lenses only — it has no master arm, so R10's master fallback is new work rather than a mirror.
- Wiring the carousel style profile stored on the brand kit, which has no reader anywhere in the repository.

#### Deferred to Follow-Up Work

- Harvesting operator rejections into guideline refusals through the learning-rule approval path. Until it exists the twelve fields carry house defaults only, with no per-client divergence.
- Enforcing R8's constraints against generated output. R8 gives them a checkable form and delivers them to the writer; nothing validates a finished piece against them, so the Problem Frame's title-case headings remain evidence of non-delivery rather than a defect this plan closes.

- ~~Reconciling the resolved-visual-system modules against the project instructions describing them as mandatory for generation code, given they have no production caller. U8 makes them tolerate the deleted section; whether they should be consumed at all is deferred.~~ **DECIDED by ENG-241 (PRs #562/#563, merged 2026-08-09).** Two corrections to the line above: U8 did **not** make them tolerate the deleted section — `resolveApprovedVisualSystem` still throws `'Approved guideline is missing section_16'`, and now does so for every guideline written since the cut. And the project instruction was not merely reconciled but found false: `CLAUDE.md` asserted generation "must consume `loadResolvedVisualSystem()`" when nothing ever had, so it was corrected to name `brand_kits.visual_identity` as the live source. They should not be consumed as written; a successor re-sources the provenance model from the brand kit. See `docs/ARCHITECTURE.md` § Resolved Visual System and `docs/solutions/conventions/a-read-site-is-not-a-live-caller.md`.
- Retiring the guideline's approval-era audit enum value if approval is ever removed.

### Dependencies / Assumptions

- Removing fields from the guideline spec is non-breaking for stored payloads: the validator reports unknown keys and never invalidates on them. Adding a field is the breaking direction.
- The guardrail fields' value is unevidenced. No incident was available where a missing refusal cost anything, which argues for house defaults over an interview and means R18's defaults should be reviewed once real rejections exist.
- Three workspaces are mid-onboarding at cutover. All three are at step zero with no lens, no versions, and no guideline, so none is stranded.

### Outstanding Questions

**Deferred to Planning**

- Whether the partial unique index keys on the lens reference alone or on lens-and-type. One lens carries up to three current versions across types, so the narrower key holds only while non-master versions are never definitive.

---

## Planning Contract

### Key Technical Decisions

- ~~KTD1.~~ **(WITHDRAWN, A3.)** ~~The projection lives inside the lens version's payload, on the version row it derives from.~~ Concurrent section saves are supported by design, so a per-lens projection would let the second save leave a projection describing a version that no longer exists. The payload is also the only place the current reader already selects. Governs R4, R5, R6.
- ~~KTD2.~~ **(WITHDRAWN, A3.)** ~~Regeneration runs after the version insert and patches the row.~~ Running it first puts a model call inside the request that owns the operator's edit, so a platform timeout loses the edit — which R7 forbids. The save route gains a declared duration ceiling in the same change; it is the only AI-touching route in its family without one. Governs R6, R7.
- KTD3. **The lens budget is derived from the live documents and asserted by a test, never written as a literal.** Every live lens exceeds the default prompt input cap, and the existing explicit cap has three percent headroom over the longest. A literal fails silently the first time a lens outgrows it. Governs R9.
- KTD4. **The definitive-flag guard is a before-insert-or-update trigger that exempts the service identity.** The insert arm is required because the row is reachable by a direct insert from an owner, not only by update. The exemption is required because the carry-forward insert legitimately writes true. Follow the onboarding-status guard as the template, and wrap function, trigger drop and create, and the revoke footer in one transaction. Governs R16.
- KTD5. **One-definitive-per-lens becomes a partial unique index, and the saver demotes before it inserts.** Today it is held by a best-effort sibling demote that swallows its own error and runs *after* the carry-forward insert — so two rows hold the flag transiently and the index would reject every save of a Definitive lens. The promotion routine already clears before it sets; the saver must match. A failed demote aborts rather than logging. Governs R22.
- ~~KTD6.~~ **(WITHDRAWN, A3.)** ~~Both payload builders write the projection and the stale marker.~~ The generator and the saver build the payload independently, and the saver rebuilds rather than spreads — so a field added to one silently disappears on the first hand-edit. This is the same shape as the payload key deleted for diverging from its column, in the same file that fixed it. Governs R4, R6, R7.
- KTD7. **The reduction ships as a spec change with no data migration.** The validator tolerates orphaned keys, and this repository has no precedent for reshaping a large stored config. The stored payloads keep their keys and nothing reads them. Governs R1, R20.
- KTD8. **The unlock gate reuses the existing definitive-lens predicate rather than re-deriving one.** A prior gate query re-derived its own predicate, referenced a column that does not exist, and silently filtered every workspace out because the error was never checked. Governs R15, R17.
- KTD9. **The approved-lens definition resolves on the definitive version, falling back to the newest current version only for lenses that can never have one.** The two current readers disagree in the window after a re-generate: one refuses to load, the other serves an unapproved draft. Personal workspaces run on sample and Q&A lenses that are never promoted, so a definitive-only rule would blank their brand voice entirely. Governs R26.
- KTD10. **The shared assembly is one helper the call sites use, not several edited sites.** This repository has a recorded case of one transformation copy-pasted across three sites that had to stay identical. Governs R24.
- ~~KTD11.~~ **(WITHDRAWN, A3.)** ~~Save-time regeneration is a narrow extraction over the saved prose, not a re-run of the synthesiser.~~ The synthesiser rewrites the whole document from the sample and Q&A lenses, so re-running it on a save would replace the operator's edit. The extraction reads the edited document and emits only the projection. Its timeout is the source of the save route's declared ceiling, the way the generate route derives its own. Governs R6, R7.
- KTD12. **The full lens document bypasses the prompt sanitiser.** That helper slices at a fixed ceiling every live lens already exceeds, and collapses runs of whitespace — which flattens indented lists, paragraph breaks, and table padding in a markdown document. Both are silent. The assembly's derived budget throws above its cap instead. Governs R9.
- KTD13. **The fidelity sample is replaced in place inside the assembled document, never appended as a second copy.** It is a required section of the lens document, so whole-document delivery already carries it; adding a wrapped copy would put it in the prompt twice, once outside any delimiter, and the raw copy is what leaks. Governs R13.
- KTD14. **The onboarding flip lands in the shared promotion helper, not in either promotion route.** Two routes promote — the automatic one during generation and the manual one — and both already call the same helper. Wiring one route leaves lenses promoted through the other permanently locked. Governs R15, R32.

### High-Level Technical Design

Where the brand voice comes from, and who reads which form of it.

> **AMENDED 2026-08-05 (A3).** The diagram below is the original design, **annotated** — its cut nodes
> are labelled `- CUT` rather than removed, so it is a marked-up record, not a verbatim one.
> The whole right-hand lifecycle — `regenerate projection`, `mark stale`, and the per-version `PROJ`
> node — is **cut**. In the shipped shape, `CONST` is a constant block in the writer prompt that is
> not derived from the lens row at all, so no regeneration, staleness or drift path exists:
>
> ```mermaid
> flowchart TB
>   PROSE["prose document<br/>client-approved"] --> ASM["shared lens assembly<br/>derived budget"]
>   ASM --> WRITER["writer: constant block, then prose"]
>   ASM --> ANGLES["angles, angle selection, storyboard"]
>   CONST["constant constraints block<br/>house defaults, not derived"] --> WRITER
>   CONST --> IMG["image and video"]
> ```

```mermaid
flowchart TB
  subgraph Source["Master Lens version - one row (ORIGINAL DESIGN, projection half CUT)"]
    PROSE["prose document<br/>client-approved"]
    PROJ["projection<br/>derived, regenerated - CUT"]
  end

  SAVE["operator edits a card"] --> INS["write new version"]
  INS --> PROSE
  INS --> REGEN["regenerate projection - CUT"]
  REGEN --> PROJ
  REGEN -->|failure| STALE["mark stale - CUT"]

  PROSE --> ASM["shared lens assembly<br/>derived budget"]
  ASM --> WRITER["writer: projection, then prose"]
  ASM --> ANGLES["angles, angle selection, storyboard"]
  PROJ --> WRITER
  PROJ --> IMG["image and video"]
  STALE -.->|treated as absent| WRITER
  STALE -.->|treated as absent| IMG

  GUIDE["Editorial Guideline<br/>12 asserted rules, approved"] --> AGENT["chat agent brand document"]
  GUIDE --> SLOP["anti-slop declaration"]

  DEF["definitive flag<br/>guarded, one per lens"] --> GATE["workspace unlock"]
```

The gate and the guard, in sequence.

```mermaid
sequenceDiagram
  participant AM as Operator
  participant API as Master lens generate
  participant DB as Database
  AM->>API: Generate House Lens
  API->>DB: insert version
  API->>DB: promote to Definitive as service identity
  DB-->>DB: guard admits service, index enforces one per lens
  API-->>AM: Step 3, workspace unlocked
  Note over DB: a token-bearing writer setting the flag is refused
```

### Assumptions

- The constraints block's field set is the machine-checkable subset named in R8. Anything without a checkable form stays in prose. *(A3: constant, not derived per client.)*
- House-default refusals are identical for every client at first pass; per-client divergence arrives through R19.

### System-Wide Impact

R15 moves an authorization boundary. The onboarding gate is enforced in one predicate consumed by roughly twenty call sites — agent chat, agent tasks and streams, workspace automations, workspace video mutations, the social and site publishing routes, and the content-feed publish route. None of them changes, but all of them start opening at a different moment in a client's lifecycle.

Combined with KD11, that moment is earlier: a workspace unlocks when its lens is generated rather than when a human approves the guideline. The blast radius is therefore every gated capability becoming available one onboarding step sooner. The publishing surfaces retain their own approval gates, so this widens who can *start* work in a workspace, not what can ship from it unreviewed.

The gate is enforced closed on the server and open on the client — the client-side check treats any value other than the in-progress one as unlocked. U9's execution note owns the rule that both must move together.

A workspace now unlocks before any Editorial Guideline is approved, and under KD13 approval may never happen. For those workspaces the agent's brand document carries no guideline section and the per-masthead anti-slop declaration is absent — permanently, not transiently. R21 states that as a defined steady state and R29 requires the guideline surface to say which capabilities it switches on.

### Risks & Dependencies

- **The gate stops certifying human review.** KD11 keeps automatic promotion, so the gate certifies that a Definitive master lens exists, not that anyone read it. The database guard (R16) and the workspace-scoped predicate (R17) become the only controls left on it. If either is weak, the gate is decorative.
- ~~**The projection can drift from its prose.**~~ **MOOT (A3)** — there is no projection to drift. The three defences (KTD1, KTD6, R7) fall with it. A constant block cannot drift from prose it was never derived from; the risk it replaces is that the constant's values silently contradict a client's own approved lens text sitting in the same prompt section, which U6 must check.
- ~~**Regeneration cost scales with editing, not with clients.**~~ **MOOT (A3)** — with U5 cut and KD6 withdrawn, no save triggers a model call. A save is just a save.
- **The guideline reduction is the least-evidenced unit and the riskiest by-key change.** R20 and R21 require no observable behaviour change, so its only proof is that nothing broke — while it touches a module that refuses outright on the deleted section, a prompt text no type check sees, and a saver that returns success on writes to deleted keys.
- **The full lens grows the agent's system prompt on every turn.** The agent brand document currently carries a six-field reconstruction; after U2 it carries the whole document. No current-cost baseline was available to size this.
- **Depends on nothing external.** No new services, vendors, or dependencies. The one infrastructure change is a database migration applied by hand in this project, verified by probe rather than by the migration history.

### Sequencing

> **SUPERSEDED by the revision below (A2/A3).** Kept for the record. ~~U1 ships alone and first — it is a prerequisite for U9 and stands on its own merits. U2 is independent of the projection work and can land alongside U4; U3 follows U2. U5 depends on U4. U6 depends on U2 and U4. U7 depends on U6. U9 depends on U1. U10 depends on U8.~~

Current dependency set: U9 depends on U1 (merged). **U6 depends on U2 only** — its U4 dependency is gone with U4. U7 depends on U6a (shipped). U10 depends on U8.

U1–U3 form the first landable increment. Together they close the measured deficit — the writer reading 59% of the approved lens — without the projection lifecycle or the guideline reduction, so the team can stop or re-prioritise after them without renegotiating the plan.

**Revised after A2 and A3 (2026-08-05).** U1–U3 and U6a have shipped; U4 and U5 are cut. What
remains, in order:

1. **U9** — the gate move. Its only dependency, U1, is merged and its migration is on production.
   The unit is unchanged. It is the largest remaining piece and the one with an authorization
   boundary, a hand-run migration for R34/R35's new state, and a deploy-time reconciliation.
2. **U6 (reduced)** — insert the constant constraints block; point the structured-only consumers at
   it. Depends on U2 only, now that no projection exists.
3. **U7** — podcast containment. Depends on U6a, which has shipped. `fidelity-sample.test.ts` holds
   a test asserting the podcast route still bypasses the shared assembly; it goes red when U7 closes
   the gap, which is the signal to delete it and assert the opposite.
4. **U8 → U10** — the guideline reduction and house defaults. Last, per the original risk note.

The deferred enforcement item (A4) now outranks items 2 and 3 on measured value, and should be
scoped before U8.

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Guard and uniqueness for the definitive flag | `supabase/migrations/`, `src/lib/clients/master-lens-saver.ts`, `__tests__/integration/` | — |
| U2 | One shared lens assembly with a derived budget | `src/lib/lens/`, `src/lib/automation/`, `src/lib/brand/` | — |
| U3 | One definition of the approved lens; agent path threaded | `src/lib/automation/orchestrator.ts`, `src/lib/brand/brand-identity.ts`, `src/lib/agent/effects/handlers/content.ts` | U2 |
| ~~U4~~ **CUT (A3)** | ~~Synthesiser emits the projection; both builders write it~~ | `docs/master-lens-sysprompt.md`, `src/lib/ai/master-lens-prompt-loader.ts`, `src/lib/clients/master-lens-generator.ts`, `master-lens-saver.ts`, `master-lens-parser.ts` | — |
| ~~U5~~ **CUT (A3)** | ~~Regenerate on save, ordering, staleness, operator badge~~ | `src/app/api/clients/[workspaceId]/master-lens/[lensId]/save/route.ts`, `src/lib/clients/master-lens-saver.ts`, `src/components/clients/MasterLensStep.tsx` | U4 |
| U6 | Writer receives the constant constraints block then prose | `src/lib/automation/pipeline.ts`, `src/lib/ai/prompt-safety.ts`, `src/lib/content/render-native-graphic.ts` | U2 |
| U7 | Podcast path containment | `src/app/api/podcasts/generate/route.ts` | U6a (shipped) |
| U8 | Guideline spec reduction and by-key blast radius | `src/lib/clients/editorial-guideline-schema.ts`, `guideline-research.ts`, `src/lib/ai/config-seeder-prompt-loader.ts`, `src/lib/brand/resolved-visual-system.ts`, `src/lib/brand/load-resolved-visual-system.ts` | — |
| U9 | Unlock gate moves to the lens; operator copy rewritten | `src/lib/clients/master-lens-definitive.ts`, `.../editorial-guideline/[guidelineId]/approve/route.ts`, `src/lib/workspace/resolve-workspace-actor.ts`, `src/components/mission-control/`, `src/components/workspace/`, `src/components/clients/` | U1 |
| U10 | House-default refusals | `src/lib/clients/` | U8 |

### U1. Guard and uniqueness for the definitive flag

- **Goal:** Make the definitive flag on a lens version writable only by the service identity, and make one-Definitive-per-lens a database fact.
- **Requirements:** R16, R22.
- **Dependencies:** none.
- **Files:** a new migration in `supabase/migrations/`; `src/lib/clients/master-lens-saver.ts`; a new test in `__tests__/integration/`.
- **Approach:**
  1. Add a before-insert-or-update trigger function per KTD4, branching on the operation because the insert arm has no prior row to compare against.
  2. Exempt the service identity; refuse any token-bearing writer that changes the flag.
  3. Guard the predicate's other inputs per R30 — a version's type, and its lens row's type and owning workspace — so the gate cannot be satisfied by retyping or rescoping a lens.
  4. Reorder the saver to demote before it inserts, per KTD5, and make a failed demote abort rather than log.
  5. Probe production for lenses already carrying more than one definitive version, and demote all but the current one in the same transaction, before the index is created.
  6. Add the partial unique index on the lens reference where the flag is true.
  7. Wrap the function, the trigger drop and create, the dedupe, the index, and the revoke footer in one transaction so a failed replay cannot leave the table unguarded.
- **Execution note:** Write the probe before the migration and watch it fail for the right reason. A probe that sets a role without a subject claim reports a working guard as broken, because the row is filtered out before the trigger runs.
- **Patterns to follow:** the onboarding-status guard migration and its later boolean-flag extension; the transaction-wrapping pattern from the conversations-archive migration; the role helpers in the integration test suite.
- **Test scenarios:**
  - A token-bearing owner setting the flag true on update is refused. Covers AE5.
  - A token-bearing owner inserting a row with the flag already true is refused.
  - The service identity's always-false insert succeeds.
  - The service identity's carry-forward insert preserving a true flag succeeds. Covers AE5.
  - The service identity's sibling-demote update succeeds.
  - The service identity's carry-forward insert succeeds while a prior version of the same lens is still Definitive — the case a real save always presents.
  - The promotion routine, called against a real database, leaves its target version Definitive.
  - A token-bearing owner cannot retype a version to master, nor rescope its lens to another workspace. Covers R30.
  - A lens seeded with two definitive rows is remediated to one rather than failing the migration.
  - A second version of the same lens cannot be set definitive once the index exists.
  - The guard function carries its revoke footer, so the repository's grant probe passes.
- **Verification:** the real-database suite passes, proving both directions inside a rolled-back block.

### U2. One shared lens assembly with a derived budget

- **Goal:** Produce the lens text for every consumer from one helper, sending the whole approved document within a budget derived from the live documents.
- **Requirements:** R9, R10, R24.
- **Dependencies:** none.
- **Files:** a new helper under `src/lib/lens/`; `src/lib/automation/orchestrator.ts`; `src/lib/automation/pipeline.ts`; `src/lib/brand/brand-identity.ts`; tests alongside.
- **Approach:**
  1. Add the helper: prefer the full document, fall back to the six-field reconstruction on the document's absence only, per R10.
  2. Derive the budget per KTD3 from the longest live document plus measured framing. The framing is budget the document cannot spend.
  3. Converge the generation call sites on the helper. Widen the reads that omit the lens type, since the full-document accessor requires it.
  4. Leave the print path alone; it already implements this fallback and serves humans.
- **Patterns to follow:** the print path's prefer-then-fallback shape, which covers sample and Q&A only — the master arm is new work; the source-budget module's derived-cap convention.
- **Test scenarios:**
  - A master lens with a full document yields the full document.
  - A lens with no full document yields the six-field reconstruction. Covers AE2.
  - A lens with a short but present document yields the document, not the reconstruction — the fallback is absence-keyed.
  - The longest live document survives assembly with its final section intact. Covers AE7.
  - The budget check fails when handed a document longer than the derived cap. Covers AE7.
  - Every converged call site returns output identical to the helper for the same input.
- **Verification:** unit suite green; a frozen replica of the pre-change builder proves the reconstruction path is byte-identical.

### U3. One definition of the approved lens; agent path threaded

- **Goal:** Make every reader resolve the same version, and give the chat path the brand voice it currently lacks.
- **Requirements:** R25, R26.
- **Dependencies:** U2 — this unit threads the assembled lens U2 creates, and both edit the same two files.
- **Files:** `src/lib/automation/orchestrator.ts`; `src/lib/brand/brand-identity.ts`; `src/lib/agent/effects/handlers/content.ts`.
- **Approach:**
  1. Resolve on the definitive version rather than the newest, per KTD9, so a re-generate no longer makes one reader refuse and another serve an unapproved draft.
  2. Thread the assembled lens through the effect capability into angle selection, which is the only pipeline operation that consumes the passed value.
- **Patterns to follow:** the export routes, which already resolve this way and document why the currency filter must be excluded.
- **Test scenarios:**
  - After a re-generate, both readers return the definitive version rather than the newer draft.
  - After a re-generate, the automation path loads rather than refusing.
  - Angle selection on the chat path receives non-empty lens text.
  - A personal workspace, whose lens can never be promoted, still receives non-empty lens text after the change.
- **Verification:** unit suite green; a chat-path run shows lens text present at angle selection.

### U4. Synthesiser emits the projection; both builders write it

> **CUT 2026-08-05 (A3). Do not build.** Retained for the record only. R8 moves to U6; R4 and R5 are
> withdrawn. Everything below is superseded.

- **Goal:** Produce the structured projection with the prose, in one generation, and persist it from both payload builders.
- **Requirements:** ~~R4, R5~~ (withdrawn), ~~R8~~ (moved to U6).
- **Dependencies:** none.
- **Files:** `docs/master-lens-sysprompt.md`; `src/lib/ai/master-lens-prompt-loader.ts`; `src/lib/clients/master-lens-generator.ts`; `src/lib/clients/master-lens-saver.ts`; `src/lib/clients/master-lens-parser.ts`; tests alongside.
- **Approach:**
  1. Extend the synthesis output contract with the machine-checkable fields named in R8. The prompt is a document read from disk, not code, so append the runtime contract in the loader rather than editing the reviewable prose — the seeder's loader already establishes this pattern.
  1a. Strip the projection off the model output before structural validation and before the prose is persisted, so it never lands inside the document the writer reads.
  2. Write the projection into the payload from both builders per KTD6, since the saver rebuilds the payload explicitly rather than spreading it.
  3. Expose no edit surface for the projection.
- **Execution note:** Add a guard that fails when a payload builder omits the projection, keyed off the payload's own keys rather than a hardcoded list, so a field added later is covered the day it appears.
- **Test scenarios:**
  - Generation writes prose and projection on the same version.
  - A hand-edit save preserves the projection rather than dropping it.
  - The projection carries each machine-checkable field named in R8.
  - A parser that cannot find a constraint omits the field rather than inventing a default.
  - The sentinel guard fails when one builder omits the projection.
- **Verification:** unit suite green; a generated lens and an edited lens both carry a projection.

### U5. Regenerate on save, ordering, staleness, operator badge

> **CUT 2026-08-05 (A3). Do not build.** Retained for the record only. R6, R7 and R23 are withdrawn.
> Everything below is superseded.

- **Goal:** Keep the projection current on every save without risking the operator's edit, and show the operator when it is not current.
- **Requirements:** ~~R6, R7, R23~~ (all withdrawn, A3).
- **Dependencies:** ~~U4~~ (cut).
- **Files:** `src/app/api/clients/[workspaceId]/master-lens/[lensId]/save/route.ts`; `src/lib/clients/master-lens-saver.ts`; `src/components/clients/MasterLensStep.tsx`.
- **Approach:**
  1. Insert the version, then regenerate and patch, per KTD2.
  2. Regenerate by extraction over the saved prose, per KTD11 — never by re-running the synthesiser, which would replace the operator's edit.
  3. Derive the save route's declared ceiling from the extraction's timeout, the way the generate route derives its own.
  3. On regeneration failure, mark the projection stale and return success for the save.
  4. Surface staleness to the operator in plain language naming what is affected — not the internal term — with a retry, and a failed-retry state reusing the step's existing error banner. Staff-facing only; it does not appear on the client-facing brand tab.
- **Patterns to follow:** the guideline's existing stale-input badge; the declared ceilings on the sibling routes.
- **Test scenarios:**
  - A successful save leaves prose and projection matched.
  - A regeneration failure leaves the save committed and the projection marked stale. Covers AE1.
  - A stale projection is treated as absent by a consumer. Covers AE1.
  - Two concurrent saves to different cards each leave a projection matching their own version.
  - The operator sees the stale state and can retry it.
- **Verification:** unit suite green; a forced regeneration failure preserves the edit.

### U6. Writer receives the constant constraints block then prose

> **RESHAPED 2026-08-05 (A3).** No projection exists. U6 now inserts a **constant** constraints block
> carrying house-default values, framed as binding for the publication and claiming no derivation.
> R13/R14 shipped early as U6a (A2). Sizing: worth ~50% of the measured control-to-best gap (CI 25–76%).

- **Goal:** Give the writer the constant structured constraints first and the full prose below.
- **Requirements:** R8, R11, R12. *(R13, R14 shipped as U6a — see A2.)*
- **Dependencies:** U2.
- **Files:** `src/lib/automation/pipeline.ts`; `src/lib/ai/prompt-safety.ts`; `src/lib/content/render-native-graphic.ts`.
- **Approach:**
  1. Insert the constant constraints block at the head of the existing brand block, prose below. Leave the storyboard block's position and length untouched — rebalancing it is out of scope. **Check that the block's house-default values do not contradict the client's own approved lens text rendered immediately below it** — two different ceilings for the same constraint in one prompt section is the failure this replaces drift with.
  2. ~~Replace the fidelity sample's section body in place inside the assembled document with the delimited, instructed block, per KTD13.~~ **SHIPPED as U6a (A2).**
  2a. ~~Emit the full lens through the assembly's own delimiter with no sanitiser pass, per KTD12.~~ **SHIPPED as U6a (A2).**
  3. ~~Add that delimiter to the stripped-tag list per R14.~~ **SHIPPED as U6a (A2).**
  4. Point the structured-only consumers at the constant block.
- **Test scenarios:**
  - The writer's prompt carries the constant constraints block before the prose.
  - The fidelity sample appears inside its delimiter with its instruction. Covers AE3.
  - A lens whose prose contains the delimiter's closing tag cannot escape containment. Covers AE3.
  - The assembled prompt contains the fidelity sample text exactly once. Covers AE3.
  - A lens document longer than the derived budget fails the check rather than being silently sliced, and its markdown structure is preserved. Covers AE7.
  - A structured-only consumer receives no prose.
  - *(Removed, A3: no lens can carry a projection.)*
- **Verification:** unit suite green; an assembled writer prompt shows the ordering and the containment.

### U7. Podcast path containment

- **Goal:** Stop the podcast path sending the whole internal payload, and apply the same containment as the writer.
- **Requirements:** R27.
- **Dependencies:** U6a (shipped; the containment landed in the shared assembly — see A2).
- **Files:** `src/app/api/podcasts/generate/route.ts`.
- **Approach:** Replace the whole-payload serialisation with the shared assembly from U2 and the containment from U6a (shipped).
- **Test scenarios:**
  - The podcast prompt carries no internal payload key the writer path does not send.
  - The fidelity sample appears contained rather than raw. Covers AE3.
  - A multi-article podcast still receives the lens once.
- **Verification:** unit suite green.

### U8. Guideline spec reduction and by-key blast radius

- **Goal:** Reduce the spec to twelve fields without breaking the modules that read deleted sections by key.
- **Requirements:** R1, R2, R20, R21, R28.
- **Dependencies:** none.
- **Files:** `src/lib/clients/editorial-guideline-schema.ts`; `src/lib/clients/guideline-research.ts`; `src/lib/ai/config-seeder-prompt-loader.ts`; `src/lib/brand/resolved-visual-system.ts`; `src/lib/brand/load-resolved-visual-system.ts`; `src/components/clients/EditorialGuidelineStep.tsx`; `src/components/mission-control/OnboardingFlow.tsx`; `src/app/w/[workspaceId]/brand/page.tsx`.
- **Approach:**
  1. Reduce the spec. The generic consumers — validator, renderer, saver, markers, and the seeder's field catalogue — need no change.
  2. Retarget brand research to the surviving competitors field per KD12, and stop it writing the deleted sections.
  3. Update the seeder's prompt text, which enumerates the old section list independently of the spec and is invisible to type checking.
  4. Make the two visual-system modules tolerate the deleted section, without changing whether they are consumed.
  5. Update the operator-facing copy that states a section count the spec no longer carries.
  5. Change nothing about approval, its snapshot write, or its consumers, per R3.
- **Execution note:** The saver discards patch keys it does not recognise with only a console warning, so after the reduction a write to a legacy key returns success and does nothing. Decide whether that stays silent or starts failing loudly.
- **Test scenarios:**
  - The spec carries exactly the twelve fields named in R1.
  - A stored payload carrying deleted keys still validates. Covers R20.
  - The chat agent's brand document is unchanged for an approved guideline. Covers R21.
  - The anti-slop per-masthead declaration and kill switch still take effect. Covers R21.
  - Brand research writes only the competitors field.
  - The seeder's emitted payload matches the reduced spec.
  - A workspace with no approved guideline does not crash the visual-system modules.
  - No operator surface states a section count the spec no longer carries.
- **Verification:** unit suite green; the existing guideline test files pass or are updated deliberately.

### U9. Unlock gate moves to the lens; operator copy rewritten

- **Goal:** Unlock the workspace on a Definitive master lens belonging to it, and tell operators the truth about what unlocks.
- **Requirements:** R3, R15, R17, R29, R31, R32, R33, R34, R35, R36.
- **Dependencies:** U1.
- **Files:** `src/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve/route.ts`; `src/lib/clients/master-lens-definitive.ts`; `src/lib/workspace/resolve-workspace-actor.ts`; `src/app/w/[workspaceId]/layout.tsx`; `src/app/mission-control/page.tsx`; `src/components/clients/`; `src/components/mission-control/OnboardingFlow.tsx`; `src/components/mission-control/ClientRoster.tsx`; `src/components/workspace/WorkspaceBrandGuideline.tsx`.
- **Approach:**
  1. Stop the approve path flipping the workspace's onboarding state.
  2. Flip it in the shared promotion helper per KTD14 — both promotion routes already call it — using the existing definitive-lens predicate per KTD8, scoped to a master lens belonging to this workspace per R17. Write the unlock attribution columns there too, recording the staff user who triggered promotion.
  2a. Run a one-time reconciliation at deploy that unlocks every workspace already holding a Definitive master lens scoped to it, so a lens promoted before this unit shipped does not leave its workspace stranded. Covers R31.
  2b. Surface a failed promotion to the operator rather than swallowing it. Covers R32.
  2c. Keep the guideline reachable for an unlocked workspace — a persistent brand-setup route from the roster and the workspace brand tab, replacing the empty state that points at a page nothing links to. Covers R33.
  2d. Give promotion a persistent completion state on the Master Lens step, dated and naming the workspace as live, modelled on the guideline's existing approved badge. Covers R34.
  2e. Add a client-confirmation record on the Master Lens — confirmer, date, version — displayed but never gating. Covers R35.
  2f. Move the guideline out of the numbered steps into a separate optional section, so the three required steps can all render complete. Covers R36.
  3. Rewrite the gate copy on the operator-facing surfaces and the refusal message.
  4. Relabel the guideline step as optional post-launch configuration per KD13, and mark onboarding complete at promotion.
- **Execution note:** The client-side gate check treats anything other than the in-progress value as unlocked, while the server fails closed. Both move together, or the looser one silently preserves the old behaviour.
- **Test scenarios:**
  - Approving a guideline for a workspace with no Definitive master lens leaves it locked. Covers AE4.
  - Promoting a master lens unlocks the workspace.
  - A definitive Q&A lens does not unlock the workspace. Covers AE6.
  - A definitive lens not scoped to this workspace does not unlock it. Covers AE6.
  - The guideline's own consumers are unaffected by the gate move.
  - A workspace at step zero follows the new path.
  - No operator-facing string claims that guideline approval unlocks the workspace. Covers R29.
  - Promotion through the manual route unlocks the workspace, not only promotion during generation.
  - A workspace promoted before this unit deployed is unlocked by the reconciliation, not by a re-generate. Covers R31.
  - A workspace unlocked before this change is still unlocked after it. Covers R31.
  - A failed promotion leaves a signal the operator can see. Covers R32.
  - An onboarded workspace with no guideline version still offers a route to the guideline step. Covers R33.
  - The unlock attribution columns are populated when promotion unlocks a workspace.
  - After promotion the operator sees a dated completion state naming the workspace as live. Covers R34.
  - A recorded client confirmation displays on the lens and does not affect promotion or unlock. Covers R35.
  - Editing the lens after a confirmation leaves the record visibly bound to the version that was confirmed.
  - The three required onboarding steps all render complete when the guideline is untouched. Covers R36.
- **Verification:** unit suite green; the existing gate-flip test is updated deliberately rather than deleted.

### U10. House-default refusals

- **Goal:** Populate the twelve fields with platform defaults, marked as defaults.
- **Requirements:** R18.
- **Dependencies:** U8.
- **Files:** `src/lib/clients/`.
- **Approach:** Define the default refusal set and apply it at seed time with the default marker, never the confirmed marker. Never overwrite a field an operator has confirmed.
- **Test scenarios:**
  - A newly seeded guideline carries the defaults with the default marker.
  - An operator-confirmed field is never overwritten by a default.
  - An existing guideline gains defaults only for fields it has not filled.
- **Verification:** unit suite green.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit and route suite | `npm run test:run` | all units |
| Single file during development | `npx vitest run <path>` | all units |
| Real-database suite | `npm run test:integration` | U1 |
| Type check | `npx tsc --noEmit -p tsconfig.json` | all units |

Three baselines hold. The unit suite has three pre-existing failures in the agent-effects route tests that reproduce on `main` uncontended — compare failing test names, never counts. The type check has eight pre-existing errors, none in the files this plan touches. A mocked database call proves nothing about U1: this repository has a recorded case of a mocked call passing for two months while the deployed function raised on every execution.

---

## Definition of Done

**Global**

- Every requirement is implemented, explicitly deferred in Scope Boundaries, or withdrawn under A3.
- The unit suite shows no failing test names beyond the three inherited ones, and the type check shows no errors in touched files.
- The real-database probe proves both directions for U1: the forged write refused, and all three legitimate service-role writes still succeeding.
- One story is generated in the same instrumented workspace before and after U2, U3, and U6 land, both outputs are read side by side, and the anti-slop detector's per-run counts are recorded for each. This is a regression check, not a fidelity score; a visibly worse output blocks the merge.
- No abandoned or experimental code from approaches that did not pan out remains in the diff.
- The concepts glossary is corrected where this plan changes what a term means. It currently states the Editorial Guideline is the only form of brand voice the agent receives, which is wrong in both directions.

**Per unit**

- U1: the guard admits all four service-identity writes and refuses a token-bearing writer, proven against a real database; the predicate columns are guarded; pre-existing duplicates are remediated; the uniqueness index holds; the grant probe passes.
- U2: every converged site returns identical output from the shared helper, and the longest live document survives with its final section.
- U3: both readers resolve the same version after a re-generate, and angle selection receives lens text on the chat path.
- ~~U4: generation and hand-edit save both persist a projection, and the sentinel guard fails when a builder omits it.~~ **CUT (A3) — not a completion criterion.**
- ~~U5: a forced regeneration failure preserves the edit and marks the projection stale, and the operator can see and retry it.~~ **CUT (A3) — not a completion criterion.**
- U6: the writer's prompt carries the constant constraints block then prose, and the block's house-default values do not contradict the lens text rendered below it. *(A3: fidelity-sample containment and tag-stripping shipped as U6a — see A2.)*
- U7: the podcast prompt carries no internal payload key the writer path does not send.
- U8: the spec carries twelve fields, stored payloads still validate, and both approved-guideline consumers behave as before.
- U9: onboarding has one visible finish line, a client confirmation can be recorded without gating, the guideline sits outside the numbered steps and stays reachable, approval no longer unlocks, promotion through either route does, no foreign or non-master definitive version unlocks anything, no previously-unlocked workspace re-locks, and every enumerated operator surface names the Master Lens and states what the guideline switches on.
- U10: defaults populate unmarked fields and never overwrite a confirmed one.

---

## Sources / Research

- Prompt-composition measurements and the zero-field-reach result come from an instrumented trace of the shared model-call path across five live runs in the `xyz-2` workspace, covering text, carousel, graphic, audio, and video.
- The unlock gate's only writer today is the guideline approve route; the promotion path auto-fires during onboarding inside the master lens generate route, which is why KD11's consequence is stated rather than assumed.
- The lens versions table has no check clause on its update policy, no trigger on any lens table, and a blanket grant to the client roles. The promotion routine is correctly locked, which locks the routine and not the column.
- `docs/solutions/ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md` is the closest precedent for the projection's failure mode, with measured production drift in both directions across 111 rows.
- `docs/solutions/architecture-issues/writer-and-verifier-must-read-one-corpus.md` supplies the no-threshold-fallback rule and the computed-cap rule that KTD3 follows.
- `docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md` and `docs/solutions/database-issues/supabase-before-update-guard-verification-set-role-false-negative.md` supply KTD4's verb scope and the probe discipline.
- `src/lib/brand/brand-brief.ts` already implements the derived-projection pattern in miniature for a bounded prompt slot. *(A3: retained as background on the pattern only — the projection is cut, so nothing should displace the existing compact summary.)*

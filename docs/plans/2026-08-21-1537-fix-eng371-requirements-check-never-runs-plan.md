---
title: Writing-Rule Cap Counter - Plan
type: fix
date: 2026-08-21
topic: eng371-requirements-check-never-runs
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Writing-Rule Cap Counter - Plan

## Goal Capsule

- **Objective:** Every new article on a workspace with confirmed writing rules is deterministically checked against them — words per sentence, sentences per paragraph, minimum independent sources — and any breach is visible to a human who decides what to do. Nothing blocks, rejects, or discards.
- **Means:** Measure the final shipping body with the existing `measureLensViolations` instrument and record breaches in new advisory columns (KTD1, KTD2); the existing constraint-enforcement loop keeps making the one guarded fix attempt (KTD4).
- **Product authority:** Linear ENG-371 plus the 2026-08-21 scoping dialogue with Andre. The companion display work (ENG-370 attention panel) is a separate plan and not active scope here.
- **Stop conditions:** Stop and surface to the user if the work would require writing to `guideline_verdict`, joining any gate-read select, or modifying the old article-requirements checker or its repair arm — each contradicts a settled decision.
- **Open blockers:** None. The summary-box control change (R7–R8) is gated on Daman's answer, a step inside the work.

---

## Product Contract

Product Contract preservation: R5 clarified at plan synthesis with the user — "guidelines set a minimum" means a human-confirmed value, never the auto-seeded default (user-approved). The matching Dependencies bullet was rewritten. All other requirements, IDs, and decisions unchanged.

### Summary

Build a deterministic counter that checks each new article against the caps and source minimum its client confirmed, flagging breaches for a human; run a one-off read-only report over existing articles to measure breach rates; and prepare a client confirmation ask for Daman's switched-off opening-summary controls.

### Problem Frame

On 2026-08-20 a live Daman Markets article carried a 28-word sentence against the workspace's confirmed 20-word cap, and nothing noticed. `article_requirements_status` is NULL on 1,739 of 1,740 current outputs. Investigation found two separate gaps, not one:

- The existing article-requirements checker arms only for workspaces whose lens confirmation covers the newer five-control set (`confirmationCoverage === 'complete'`). Daman — like nearly every workspace — confirmed the older four-control set, so the checker never runs for them. The arming is deliberately conservative: the one time it armed, its auto-repair destroyed three of Daman's articles in thirteen minutes (ENG-326, 2026-08-17).
- Even armed, that checker counts paragraph words and the opening-summary shape only. No code anywhere durably counts words per sentence or sentences per paragraph — the two caps Daman actually confirmed.

Separately, the guideline system stores a per-client "minimum independent sources" number that no enforcement code has ever read, and Daman's opening-summary controls sit unset while their guideline prose describes a summary box.

Which confirmed rule is counted by which machine:

| Confirmed rule | Counted today | Counted after this plan |
| -- | -- | -- |
| Words per sentence (e.g. Daman's 20) | enforcement loop repairs where live, nothing recorded | new counter |
| Sentences per paragraph | same | new counter |
| Paragraph words | old checker, only if newer-set confirmed | unchanged |
| Opening summary shape | old checker, only if newer-set confirmed | unchanged (controls unset for Daman pending R7) |
| Article word-count band | ENG-317 band, any confirmation (publish-gating by client consent) | unchanged |
| Minimum independent sources | nothing | new counter, confirmed values only |

### Key Decisions

- **A new flag-first counter modeled on the ENG-317 band, not an extension of the old article-requirements checker.** (session-settled: user-approved — chosen over extending the old checker, which would arm the auto-repair that destroyed three articles and is still mis-aimed per ENG-337, and over client re-confirmation alone, which adds no sentence counting.) Governs R1, R2, R3.
- **Breaches flag; they never block publish and never discard the piece.** (session-settled: user-directed — over gating: the ENG-326 incident is the standing precedent that a refusing length arm destroys client work.) Governs R4.
- **Forward-only enforcement; existing rows get a one-off read-only report, never stamped flags.** (session-settled: user-approved — chosen over full backfill, which would surface flags on already-published pieces, and over new-only, which loses the breach-rate number ENG-327 asks for.) Governs R6.
- **The source rule is a deterministic count against the client's own confirmed minimum.** (session-settled: user-approved — chosen over an LLM materiality judge as overkill and over disclose-only as protecting nothing; accepts advisory flags on pieces without market-moving claims.) Governs R5.
- **Summary-box controls change only after Daman confirms, through the standard confirmation path.** Confirming the newer control set also arms the old checker and its repair arm, so the ask must say so and the work must sequence around it. Governs R7, R8.

### Actors

- A1. Workspace client (e.g. Daman Markets) — confirms writing rules; answers the summary-box ask; decides what to do with flagged pieces.
- A2. A47 operator — runs the client conversation, reads the breach report.
- A3. Generation pipeline — counts on every new article; the enforcement loop makes the guarded fix attempt where it is live.

### Requirements

**Cap counting**

- R1. Every new text article on a workspace with a confirmed words-per-sentence or sentences-per-paragraph cap is counted against those caps, regardless of which confirmation generation (older four-control or newer five-control) the workspace holds.
- R2. Where the live constraint-enforcement loop is on for the workspace, a cap breach receives one guarded fix attempt from that loop before flagging; breaches that remain are recorded.
- R3. A recorded breach carries the rule, the measured value, and the offending text itself — enough for a plain-English display line and for a human to find the sentence without hunting (the ENG-337 lesson: an index alone is not findable).

**Never block**

- R4. A cap or source-count breach never blocks publishing, rejects, or discards the piece; it surfaces as an advisory flag and the human decides.

**Source counting**

- R5. On a workspace whose guidelines carry a human-confirmed minimum independent-source count, each new article's attached sources are counted; below the minimum, the piece carries an advisory flag stating the client's rule and the actual count, leaving the market-moving judgement to the human.

**Existing articles**

- R6. A one-off read-only report states, per workspace with confirmed caps or a source minimum, how many current articles breach which rule. No content row is modified.

**Summary-box controls**

- R7. A prepared confirmation ask for Daman states, in plain English, what their guideline prose promises about an opening summary, that the machine controls for it are currently off, and that switching them on also arms the older checker including its repair arm.
- R8. No summary-box control value changes until the client answers; a yes routes through the standard constraint-confirmation path, never a direct data edit.

### Key Flows

- F1. Article generation on a caps-confirmed workspace
  - **Trigger:** A3 generates a text article.
  - **Steps:** Enforcement loop attempts its guarded fix where live; the counter measures the final shipping body against the workspace's confirmed caps and source minimum; remaining breaches are recorded per R3 and surface as an advisory flag.
  - **Outcome:** The piece saves either clean or visibly flagged; A1/A2 decide. Covers R1–R5.
- F2. Summary-box confirmation
  - **Trigger:** A2 brings the R7 ask to Daman.
  - **Steps:** Client answers; on yes, controls are set through the standard confirmation path (which arms the old checker); on no or silence, nothing changes.
  - **Outcome:** Controls reflect what the client actually agreed to. Covers R7, R8.

### Acceptance Examples

- AE1. **Covers R1–R4.** Given Daman's confirmed 20-word sentence cap and an article like output `f4f8ca9f-68f7-441a-bace-392a76287738` (one 28-word sentence), when it generates after this ships, then either the guarded fix shortens the sentence or the saved piece carries a flag naming the cap, the count of 28, and quoting the sentence — and the piece can still be approved and published.
- AE2. **Covers R1.** Given a workspace with no confirmed caps (house defaults only) and no human-confirmed source minimum, when an article generates, then no counting runs and no flag appears.
- AE3. **Covers R4, R5.** Given Daman's confirmed minimum of two independent sources and an article citing one, when it generates, then the piece saves with a flag saying the rule asks for two and this piece cites one — nothing blocks.
- AE4. **Covers R6.** Given the read-only report runs over existing articles, then it returns per-workspace breach counts and writes nothing to any content row.
- AE5. **Covers R7, R8.** Given Daman has not yet answered the summary-box ask, then the opening-summary controls stay unset and no summary requirement is counted or flagged.

### Success Criteria

- In the first week after ship, zero new text articles on caps-confirmed workspaces are uncounted (today: effectively all of them).
- The read-only report yields a per-workspace breach rate — the number ENG-327 identifies as the missing signal for whether a cap is set too tight.

### Scope Boundaries

- No backfill: existing rows are never stamped with flags (the R6 report is the only look backwards).
- No blocking or gating on any length or source rule (per R4).
- The older article-requirements checker, its arming rule, and its repair arm stay untouched.
- The §15 guideline pass and `guideline_verdict` stay untouched — cap breaches never enter them.
- The client re-confirmation adoption drive is ENG-251, not this plan.
- Inline-citation behaviour is noted in ENG-371 but excluded here.
- The plain-English attention panel is ENG-370's plan; the feed badge for the new flag is that plan's seam too.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns ENG-371 only. The surrounding breakdown is the current understanding, not a committed roadmap.

- ENG-370 (plain-English attention panel) — separate plan, same session. Consumes the breach records this plan produces; **shares** the R3 record shape as the seam; **can proceed independently** at build time.
- ENG-337 (repair told a paragraph index it cannot find) — **shares** the offending-text-over-index principle R3 adopts; otherwise independent, lives on the old checker's path.
- ENG-251 (constraint-confirmation adoption for live clients) — **enables** the old checker for more workspaces over time; independent of this counter.
- ENG-327 (cap-tightness number invisible) — the R6 report **enables** answering it.

### Dependencies / Assumptions

- The live constraint-enforcement loop's guarded repair is safe to rely on for the fix attempt: it has edited real client articles since 2026-08-08, and its fidelity comparator tolerates sentence splits (ENG-270) — splitting an over-long sentence is precisely the fix shape here.
- The §9 `min_independent_sources` value counts as the client's rule only when its stored status marker shows a human confirmed it; the auto-seeded `DEFAULT_APPLIED` value never flags (user-approved at plan synthesis — flip only with Andre's say-so).

### Outstanding Questions

- **Deferred to Planning-time follow-up (ENG-370):** exact operator-facing flag wording — the display plan owns all user-visible copy.
- **Resolve Before Planning:** none.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Breach records live in two new advisory columns on `content_outputs` — `writing_rule_status` (text) and `writing_rule_check` (jsonb) — copying the `article_requirements_status` advisory pattern, never the ENG-317 band's storage.** (session-settled: user-approved — chosen over folding into `guideline_verdict`/`guideline_check` like the band: the band's storage holds a violating piece from publishing, which breaks R4.) The columns join no gate-read select and no publish predicate; an allowlist test pins every reader (`docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md` is the binding pattern). Status vocabulary mirrors the existing one: `passed | flagged | unchecked`. Governs R3, R4.
- KTD2. **Counting uses the existing instrument, gated on confirmation.** Call `measureLensViolations` (`src/lib/content/slop/lens-constraints-rules.ts:321-355`) with the same `writerConstraints.constraints` object the writer prompt and enforcement loop already consume — one derivation, never a second `resolveWriterConstraints()` call (the ENG-317 two-formula lesson). Run only when `writerConstraints.provenance === 'confirmed'` — unconfirmed workspaces resolve to numeric house defaults, not nulls, so a presence check would enforce rules no client agreed to (breaks AE2). Keep only the two counting kinds (`sentence_length`, `paragraph_length`) from the result: `measureLensViolations` also emits forbid-rule entries (questions/exclamations) with null measured/limit, which the Problem Frame table assigns to the enforcement loop, not this counter. Format gate is `isTextFormat` plus a resolvable body — the same population the enforcement loop repairs — not the narrower `isScalarArticleTextFormat`, so fixed blog posts are counted too. Governs R1.
- KTD3. **Measure the final shipping body at the established re-count seam.** The body can change after the writer returns (enforcement loop, anti-slop filter, old-checker repair, §15 repair replacement) and a Sources footnote is appended last, which would inflate counts. Count at the same point the ENG-326 KTD8 block re-validates (`src/lib/automation/pipeline.ts:2062-2110`): after the §15 replacement is folded in, before the footnote append (~line 2132). The record carries a `describesBody` discriminator like the old checker's. Governs R2, R3.
- KTD4. **No new repair machinery.** The one guarded fix attempt is the existing `enforceConstraints` loop (`src/lib/automation/pipeline.ts:1691-1703`), which already repairs sentence/paragraph caps where `CONSTRAINT_ENFORCEMENT_ENABLED`/`_WORKSPACES` is on. The counter is measurement-only and runs regardless of that switch; it never invokes a repair. Governs R2.
- KTD5. **The source minimum is read from `editorial_guideline_versions.json_payload`, confirmed markers only.** The pipeline currently loads only rendered markdown; a small reader fetches `json_payload`, extracts `section_9.min_independent_sources`, and returns it only when the field's status marker is a confirmed state (`confirmed by AM` / `confirmed by interview`) — `DEFAULT_APPLIED` returns null. (session-settled: user-approved — chosen over accepting the seeded default, which would flag nearly every article on every workspace against a rule no human confirmed.) "Independent" is operationalized as distinct registrable domains among the normalized sources — deterministic, and the same outlet cited twice never satisfies the minimum. Governs R5.
- KTD6. **A body edit clears the flag.** The edit-text route nulls both new columns in the same write that changes the body, exactly as it does for the old checker's columns; a missing-column tolerance predicate (new function modeled on `isMissingArticleRequirementsColumn`, not a copy-paste) protects the pre-migration window at every write seam. Governs R3, R4 lifecycle.
- KTD7. **The report binds each row to the rules in force when it was generated — by timestamp, because confirmations patch in place.** `recordConfirmedConstraints` UPDATEs the existing `lens_versions` row rather than creating a version, so resolving constraints per row reads the row's current state, not history. Join `content_outputs → runs.lens_version_id`, then bucket by time: a row created before its bound version's `writer_constraints_confirmed_at` lands in `unconfirmed-at-generation`, never in a breach bucket. Disclose in the report header that values re-confirmed in place on an already-bound version are unrecoverable (confirmed-era rows count against the version's current values). The §9 source minimum has no per-row historical binding at all — report source-rule rates as current-rules-only and say so. Follow the ENG-368 methodology (pinned window, exclusive buckets, asserted sum, both populations named on every rate); rows that cannot bind to a lens version land in `unbindable`. Governs R6.

### High-Level Technical Design

Where the counter sits in the generation pipeline (directional):

```mermaid
flowchart TB
  W[Writer returns body] --> EC["enforceConstraints loop<br/>guarded cap repair, where switch on<br/>pipeline.ts:1691"]
  EC --> SF["anti-slop filter<br/>pipeline.ts:1705"]
  SF --> AR["old article-requirements arm<br/>only if 'complete' coverage — UNTOUCHED<br/>pipeline.ts:1784"]
  AR --> G15["§15 guideline pass + ENG-317 band<br/>may replace body — UNTOUCHED<br/>pipeline.ts:1963"]
  G15 --> RC["KTD8 re-count seam<br/>pipeline.ts:2062-2110"]
  RC --> NEW["NEW cap + source counter<br/>final shipping body<br/>writes writing_rule_status/check"]
  NEW --> FN["Sources footnote append<br/>pipeline.ts:~2132"]
  FN --> INS[insert content_outputs row]
```

### Assumptions

- The hand-applied migration is a release prerequisite: it lands, and the columns are verified present, BEFORE the counter-enabled code deploys. The tolerance predicate (KTD6) is an accident backstop only — in a code-first window every insert retries without the new keys, saving rows that read "never counted" and silently falsifying the week-one success criterion.
- `measureLensViolations`'s sentence-length and paragraph-length entries (`patternId`, `measured`, `limit`, `text`) satisfy R3's record shape without modification; forbid-rule entries are filtered out per KTD2.

---

## Implementation Units

### U1. Advisory columns, flag module, and allowlist test

- **Goal:** The storage and vocabulary for the new record exist and are structurally advisory.
- **Requirements:** R3, R4 (per KTD1).
- **Dependencies:** none.
- **Files:** new `src/lib/content/writing-rule-flag.ts`; new hand-applied migration SQL (repo convention: state the two `ALTER TABLE content_outputs ADD COLUMN` statements in the file and PR body; do not auto-run); new `src/lib/content/writing-rule-flag.test.ts`; extend the existing advisory-flag allowlist test to pin the new columns' readers.
- **Approach:** Mirror `src/lib/content/article-requirements-flag.ts`: status type (`passed | flagged | unchecked`), `isWritingRuleFlagged`, `isMissingWritingRuleColumn` tolerance predicate, and the four-warnings/allowlist discipline from the advisory-flag convention doc. Record shape per KTD1/KTD3: `{ status, violations: [{ rule, measured, limit, text }], sourceCount?, sourceMinimum?, describesBody, checkedAt }`.
- **Patterns to follow:** `src/lib/content/article-requirements-flag.ts`; `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`.
- **Execution note:** Test-first is natural here — the module is pure.
- **Test scenarios:**
  - `isWritingRuleFlagged` true only for `flagged`; false for `passed`, `unchecked`, null, undefined.
  - `isMissingWritingRuleColumn` matches the PostgREST missing-column error for either new column and nothing else.
  - Allowlist test fails when an undeclared file references `writing_rule_status`/`writing_rule_check` (mirror the `git grep` mechanism of the existing test).
- **Verification:** `npx vitest run src/lib/content/writing-rule-flag.test.ts` green; allowlist test green.

### U2. Confirmed §9 source-minimum reader

- **Goal:** The pipeline can read a workspace's human-confirmed minimum-source count, or null.
- **Requirements:** R5 (per KTD5).
- **Dependencies:** none.
- **Files:** extend `src/lib/brand/brand-identity.ts` (or a sibling module beside it) with a `json_payload`-selecting reader; new test file beside it.
- **Approach:** Same approved-version lookup shape as `readApprovedEditorialGuideline`, selecting `json_payload`; extract `sections['section_9'].fields['section_9.min_independent_sources']` value and marker per `src/lib/clients/editorial-guideline-types.ts:29-49`; return the number only for confirmed markers, null otherwise (incl. `DEFAULT_APPLIED`, missing section, unparseable payload — fail to null, never to a default).
- **Patterns to follow:** `readApprovedEditorialGuideline` (`src/lib/brand/brand-identity.ts:424-516`).
- **Test scenarios:**
  - Confirmed marker with value 2 returns 2.
  - `DEFAULT_APPLIED` marker with value 2 returns null.
  - Missing section/field, malformed payload, no approved version — each returns null.
- **Verification:** unit file green.

### U3. The counter in the pipeline

- **Goal:** Every new qualifying article carries a `writing_rule_status`/`writing_rule_check` record. Covers AE1, AE2, AE3.
- **Requirements:** R1, R2, R3, R5 (per KTD2, KTD3, KTD4).
- **Dependencies:** U1, U2.
- **Files:** `src/lib/automation/pipeline.ts` (the KTD3 seam and `insertPayload`); tests in the existing pipeline test tree (top-level `__tests__/` — note `vitest run src/...` skips it).
- **Approach:**
  1. At the KTD3 seam, when `isTextFormat` and a body resolves: cap measurement runs only when `writerConstraints.provenance === 'confirmed'`; source counting runs whenever the U2 reader returns a confirmed minimum — the two gates are independent, because caps confirm on `lens_versions` and the §9 minimum confirms in the guideline record. Run `measureLensViolations` on the shipping body with `writerConstraints.constraints` when the cap gate fires.
  2. Fetch the U2 minimum; when set, count the distinct registrable domains among `provenanceSources` against it (KTD5's independence rule) — `provenanceSources` is in scope at the seam and is the same array later persisted as `insertPayload.sources` (`pipeline.ts:2170`); `insertPayload` itself is not yet built at the seam.
  3. Build the record (violations with offending `text`, `describesBody` matching the KTD8 block's resolution, `checkedAt`); status `flagged` when any breach, else `passed`. A record is written when either gate fires; both columns stay NULL only when both gates fail (meaning "never counted", consistent with the old checker's NULL semantics).
  4. Write both columns in `insertPayload` with the U1 tolerance retry, mirroring the old checker's delete-on-missing-column pattern at `pipeline.ts:2244-2253`.
- **Patterns to follow:** the KTD8 re-count block (`pipeline.ts:2062-2110`); the old checker's insert/tolerance writes (`pipeline.ts:2222-2253`).
- **Test scenarios:**
  - Covers AE1: confirmed 20-word cap + a 28-word sentence in the final body → `flagged`, violation carries measured 28, limit 20, and the sentence text; row still inserts with normal `review_status`.
  - Covers AE2: `provenance: 'house'` → both columns absent from the payload.
  - Covers AE3: confirmed minimum 2, one source → `flagged` with `sourceCount: 1, sourceMinimum: 2`; no cap violations when body is clean.
  - Two sources from the same registrable domain against a minimum of 2 → `flagged` (independence counts distinct domains, per KTD5).
  - §15 repair replaced the body → the counted text is the replacement (assert via a fixture where only the pre-repair body breaches).
  - Sources footnote text never counted (fixture with a footnote-length last section).
  - Missing-column error on insert → retry succeeds without the two new keys.
  - Non-text format → no record.
- **Verification:** `npm run test:run` green including the pipeline tree; a manual staging generation writes a populated record.

### U4. Edit-clearing seam

- **Goal:** An operator's body edit clears the flag; no stale flag survives a fix. 
- **Requirements:** R3, R4 lifecycle (per KTD6).
- **Dependencies:** U1.
- **Files:** `src/app/api/content-feed/[id]/edit-text/route.ts`; its test file; the U1 allowlist test entry.
- **Approach:** Add the two new columns to the same null-on-body-change write that clears `article_requirements_status`/`article_requirements_check` (route lines ~114-130), guarded by the U1 tolerance predicate. Grep `writing_rule_` repo-wide afterwards and enumerate every reader/writer into the allowlist — do not trust this plan's file list (the prior plan missed this exact seam).
- **Patterns to follow:** the existing clearing write in that route (ENG-326 KTD9/R16).
- **Test scenarios:**
  - Body-changing edit nulls both new columns in the same update.
  - Non-body edit (metadata only) leaves them untouched.
  - Pre-migration window: missing-column error on the edit write → retry without the new keys succeeds (no 500).
- **Verification:** route tests green; allowlist test lists edit-text as a declared writer.

### U5. Read-only breach report

- **Goal:** The ENG-327 number exists: per-workspace breach rates for existing articles, honestly bucketed. Covers AE4.
- **Requirements:** R6 (per KTD7).
- **Dependencies:** U1 (record shape vocabulary), U2 (the script imports its confirmed-minimum reader); the script writes nothing.
- **Files:** new `scripts/eng371-writing-rule-breach-report.ts` (must compile under the project tsconfig — `next build` type-checks `scripts/`); new classification test file under the top-level `__tests__/` tree.
- **Approach:** Copy the `scripts/eng368-verdict-coverage.ts` structure (env loading, service client, all-select, pinned window). Per current output row: strip the canonical Sources footnote and inlined images from the stored body before measuring — reuse the §15 gate's excision in `src/lib/content/gate-body-hash.ts` (export the strip helper if it is internal) so the report measures the same string the live counter does; bind to the generating lens version via `runs.lens_version_id` and bucket by confirmation timestamp per KTD7; count with `measureLensViolations` and the U2 reader logic. Row-level buckets (exclusive): `breach-<rule>` (exactly one rule breached), `multi-rule-breach` (more than one), `clean`, `unconfirmed-at-generation`, `unbindable`, `non-text`; assert bucket sum equals total or throw; additionally print per-rule breach numerators over the same named population, and both populations with every rate.
- **Patterns to follow:** `scripts/eng368-verdict-coverage.ts`; `docs/solutions/conventions/a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md`.
- **Execution note:** Run against prod read-only via the service client; paste the output table into the PR description.
- **Test scenarios:** fixture-backed classification tests on the extracted bucketing logic (the script stays a thin runner):
  - A row created before its bound version's `writer_constraints_confirmed_at` lands in `unconfirmed-at-generation`, never a breach bucket.
  - A seeded (`DEFAULT_APPLIED`) source minimum produces no source-rule breach.
  - A row with no bindable lens version lands in `unbindable`.
  - A row breaching two rules lands in `multi-rule-breach`, and both per-rule numerators count it.
  - The bucket-sum assertion stays as a separate runtime invariant on the live run.
- **Verification:** script runs to completion against prod with the sum assertion passing; `npm run build` stays green.

### U6. The Daman summary-box ask

- **Goal:** Daman can decide about the opening-summary controls with the arming consequence stated. Covers AE5.
- **Requirements:** R7, R8.
- **Dependencies:** none (parallel to code units).
- **Files:** none in `src/` — a written ask for the operator (deliver as a Linear comment on ENG-371 or a short doc, Andre's choice at execution).
- **Approach:** State in plain English: what Daman's guideline prose promises about an opening summary; that the machine controls are off; that a yes is entered through the existing writer-constraints confirmation card, whose consent copy already fires for arming (`confirmingWouldArmRequirements`, surfaced in `src/components/clients/WriterConstraintsCard.tsx`); and that confirming arms the old checker including its repair arm (ENG-337's aim fix is still open — say so). No control value changes until the answer; a yes goes through `POST /api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints`, never a direct data edit.
- **Test scenarios:** Test expectation: none — client-communication deliverable; AE5 is enforced by making no change until the answer.
- **Verification:** the ask exists and names the arming consequence; no `lens_versions` write occurred.

---

## Verification Contract

| Check | Command | Proves |
| -- | -- | -- |
| Unit + pipeline suites, both test trees | `npm run test:run` | U1–U4 behavior, incl. the top-level `__tests__/` tree that `vitest run src/...` skips |
| Single-file iteration | `npx vitest run <path>` | per-unit red/green during work |
| Build (also type-checks `scripts/`) | `npm run build` | U5 compiles; no route/type regressions |
| Advisory allowlist | (runs inside `npm run test:run`) | no undeclared reader of the new columns; no gate-read join |
| Live proof | one staging/prod generation on Daman after deploy | a populated `writing_rule_check` with the AE1 shape |
| Report | `npx tsx scripts/eng371-writing-rule-breach-report.ts` | AE4: sum assertion passes, zero writes |

---

## Definition of Done

- U1–U6 complete; migration applied by hand, columns verified present BEFORE the counter-enabled deploy, and recorded in the PR body.
- A new Daman generation carries a `writing_rule_status` record; a house-default workspace generation carries none.
- The allowlist test enumerates every reader/writer of the new columns; `guideline_verdict`, gate-read selects, and the old checker are untouched (diff-verified).
- Breach-rate table from U5 pasted into the PR description with both populations named.
- ENG-370's plan can consume the record shape as written (rule + measured + limit + offending text) — no seam renegotiation needed.
- No dead-end or experimental code remains in the diff.

---

### Sources / Research

Verified against the codebase 2026-08-21 (grounding dossier + two independent verification passes + repo/learnings/flow research):

- Arming guard: `src/lib/automation/pipeline.ts:1784`; `articleRequirements` set only at `confirmationCoverage === 'complete'` (`src/lib/clients/lens-writer-constraints.ts:697-700`).
- Counting instrument: `measureLensViolations` (`src/lib/content/slop/lens-constraints-rules.ts:321-355`) returns per-violation `patternId/measured/limit/text`; sentence splitter `src/lib/content/slop/sentences.ts:31-102`.
- Enforcement loop (the R2 fix attempt): `src/lib/automation/pipeline.ts:1691-1703`, own switch (`src/lib/content/slop/enforce-constraints.ts:187,220`); ENG-270 comparator v3 tolerance at `enforce-constraints.ts:162-172`.
- §15 pass and band: `pipeline.ts:1963-2019`; `guideline-check-pass.ts:121-227`; band violations set `guideline_verdict` (publish-gating) — the storage this plan must not join (`pipeline.ts:2200-2208`, non-gating KTD3 comment at 2210-2221).
- Re-count seam: ENG-326 KTD8 block `pipeline.ts:2062-2110`; Sources footnote append ~2132; old-checker tolerance retry `pipeline.ts:2244-2253`.
- Provenance gate: `HOUSE_RESOLVED_CONSTRAINTS`/`provenance` (`src/lib/lens/writer-constraints.ts:666,682-688,799-826`) — house defaults are numbers, never null.
- Edit-clearing seam: `src/app/api/content-feed/[id]/edit-text/route.ts:114-130`.
- §9 field + markers: `src/lib/clients/editorial-guideline-schema.ts:255-259` (`defaultMarker: 'DEFAULT_APPLIED'`); marker machinery `editorial-guideline-schema.ts:179-193`, types `editorial-guideline-types.ts:29-49`; pipeline loads rendered markdown only (`orchestrator.ts:559-563`, `brand-identity.ts:424-516`).
- Sources shape: `provenanceSources` → `insertPayload.sources` (`pipeline.ts:771,1373,2170`).
- Report template: `scripts/eng368-verdict-coverage.ts` (its current-lens resolution at lines 520-522 is the drift KTD7 corrects).
- Confirmation path (R8): `POST .../writer-constraints` route (`src/app/api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints/route.ts:72-190`), `recordConfirmedConstraints`/`buildConfirmationPatch` (`lens-writer-constraints.ts:324-344,500+`), consent predicate `confirmingWouldArmRequirements` (`lens-writer-constraints.ts:221-225`) used by `WriterConstraintsCard.tsx`.
- Binding conventions: `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`, `.../a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`, `.../an-instruction-must-state-the-same-number-its-check-counts-against.md`, `.../a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md`.

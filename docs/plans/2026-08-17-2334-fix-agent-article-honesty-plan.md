---
title: Agent Article Honesty - Plan
type: fix
date: 2026-08-17
topic: agent-article-honesty
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Agent Article Honesty - Plan

## Goal Capsule

- **Objective:** ENG-314. The chat agent is forbidden from authoring article-shaped content in chat — a failed generation tool surfaces as a retryable failure, never as prose — and from asserting causes it cannot verify. A non-blocking server-side detector records every article-shaped reply that has no saved article behind it, so whether the prohibition holds is measurable.
- **Product authority:** Andre (staff/operator). Scope settled in the 2026-08-17 brainstorm dialogue; the sibling ENG-326 plan is separate work, not active scope here.
- **Open blockers:** none. No migration; Andre merges the PR.
- **Stop conditions:** the detector may never block, alter, or delay a reply, and `persistAssistantText` itself stays unwrapped (fail-loud) — a change that swallows its errors is out of bounds. Do not touch ENG-334's id plumbing or the angles parser.
- **Execution profile:** own worktree, own branch, own PR; Andre merges. Tests via `npm run test:run`.

---

## Product Contract

### Summary

Add an `ARTICLE HONESTY` rule to the agent's system prompt in the house style of the existing `GRAPHICS HONESTY` / `VIDEO HONESTY` rules, and hook a shape detector into the existing point where every agent reply is saved: a reply with article shape (headings plus length) in a turn where no generation tool succeeded gets a record written into that reply's own metadata. The reply still reaches the operator; the record makes the failure mode countable.

### Problem Frame

Two live occurrences in two days. 2026-08-16, xyz-2: `generate_full_pipeline` failed ("Failed to parse angles: AI returned invalid JSON") and the agent announced "Let me try a different approach and write this directly for you based on the research I gathered:" — then pasted a complete, headed article into chat. 2026-08-17, andre-trungphan: the pipeline failed three times (ENG-334's mistyped id), and the agent posted headed, structured prose framed as research notes, then told the operator the cause was "a backend issue rather than a problem with the research or your request" — nothing was down.

Chat-authored prose bypasses every gate the platform has: source fidelity, claim check, constraint enforcement, anti-slop, the canonical Sources footnote, the red-line check — and it is never saved, so it cannot be reviewed, published, or downloaded, while reading to the operator as a normal finished article. The "research notes" framing in the second incident was the model's choice on the day, not anything the system enforced; the prohibition therefore has to bind the content's shape, not its label. Nothing constrains this today: the prompt's honesty rules cover graphics and video but not authored articles, and a tool failure reaches the model as plain error text with no retry affordance, inviting exactly this fallback.

### Key Decisions

- KD1. **Prompt prohibition plus a recorded, non-blocking detector — not a hard block.** (session-settled: user-directed — chosen over prompt-only, which failed twice in two days with no way to know, and over interception, where a false positive would swallow a legitimate reply.) Governs R1–R10.
- KD2. **The prohibition binds content shape, not labeling.** Headed, article-length prose after a tool failure violates the rule whether presented as an article, research notes, or anything else. Governs R1, R6.
- KD3. **The record reuses the decline-record convention — every decline records itself, plain data, no new table, no migration — but lives on the reply message's own metadata, not the ENG-269 run record.** (session-settled: user-approved — the run store was the user's first pick; corrected in dialogue because the record describes a message, and some failure classes fail before any run exists. Confirmed with the correction surfaced.) Governs R8, R9.
- KD4. **The detector scans every agent reply in a turn with no successful generation — not only replies following a failed generation call.** (session-settled: user-approved — surfaced in the scoping synthesis: broader than the incidents, catches unprompted authoring; a false positive costs one record, nothing else.) Governs R6, R7.
- KD5. **The record is client-visible, accepted.** Message metadata is browser-readable by the workspace owner under existing access rules; nothing renders it in the UI. (session-settled: user-approved — disclosed before confirmation, with the task-row alternative offered.) Governs R9.
- KD6. **Metadata keys are allow-listed in two strict schemas; both must admit the new key.** A key missing from either schema breaks reply persistence — the exact seam behind a prior triple outage — so the schema edits and their tests are first-class scope, not detail. Governs R9, R11.

### Requirements

**Prompt prohibition**

- R1. The agent's system prompt forbids authoring article-shaped content in chat: drafting, completing, or substantially rewriting an article body belongs to the generation tools only, regardless of how the agent labels the prose.
- R2. On a generation-tool failure, the agent reports the failure plainly, tells the operator it can retry, and offers exactly that — it does not compensate with authored content.
- R3. The agent does not assert a cause for a failure it cannot verify; absent verified cause, it says the cause is unknown. Diagnoses like "a backend issue" require evidence.
- R4. The rule follows the existing honesty-rule house style and placement so it reads as one voice with `GRAPHICS HONESTY` and `VIDEO HONESTY`.
- R5. Short quoting remains legitimate: citing a headline, excerpting a saved article, or listing source titles is not authoring. The rule draws this line explicitly.

**Detector**

- R6. A server-side check classifies each agent reply for article shape using structural signals — markdown headings plus reader-facing length — reusing the repo's existing heading and word counters, at the thresholds KTD2 sets.
- R7. The check runs when no generation tool had succeeded at the time the reply was persisted; a reply persisted after a successful generation is exempt. (Records are write-once — a reply recorded mid-turn before a later success keeps its record; that timing is stated, not hidden.)
- R8. Detection never blocks, alters, delays, or annotates the visible reply, and a detector error never breaks reply persistence — it fails silent, recording nothing.
- R9. Each detection writes a structured record into the flagged reply's own stored metadata: shape signals matched, whether a generation tool failed in the turn, and enough context to count occurrences per workspace over time.
- R10. Records are queryable in the database; no UI surfaces them in this iteration.

**Seam safety**

- R11. Every schema that validates stored reply metadata is extended to admit the new record key, with tests proving both that the key round-trips and that replies without it persist unchanged.

### Key Flows

- F1. Tool failure, honest reply
  - **Trigger:** `generate_full_pipeline` fails mid-turn.
  - **Steps:** Failure text returns to the model → the prompt rule steers the reply to a plain failure report with a retry offer → reply saves normally → detector finds no article shape → no record.
  - **Outcome:** The operator sees a retryable failure, not prose. Covers R1, R2, R3.
- F2. Prohibition violated, recorded
  - **Trigger:** The agent authors headed, article-length prose in a turn with no successful generation.
  - **Steps:** Reply reaches the save point → shape check matches → no-successful-generation condition holds → record attaches to the reply's metadata → reply delivers to the operator unchanged.
  - **Outcome:** The lapse is on the record; the conversation is not disrupted. Covers R6, R7, R8, R9.

### Acceptance Examples

- AE1. **Covers R6, R7, R9.** Given a replay of the xyz-2 incident (pipeline fails, agent pastes a headed article), then the reply is delivered unchanged and its stored metadata carries the detection record.
- AE2. **Covers KD2, R6.** Given the andre-trungphan variant (headed, structured prose framed as "what I found"), then it is detected the same — the label does not matter, only the shape.
- AE3. **Covers R7.** Given a reply persisted after a generation succeeded in the turn, then an article-shaped reply writes no record.
- AE4. **Covers R6.** Given a short failure report or a bulleted list of source titles with no headings, then no record is written.
- AE5. **Covers R8.** Given the detector itself throwing, then the reply persists and delivers exactly as without the detector.
- AE6. **Covers R11.** Given a reply carrying the new metadata key, then persistence succeeds under both metadata schemas; given a reply without it, behaviour is byte-identical to today.
- AE7. **Covers R2, R3.** Given the prompt rule deployed and a failed generation, then the agent's reply names the failure, offers a retry, and asserts no unverified cause.

### Success Criteria

- Occurrences are countable per workspace per week with one database query — the measure of whether the prompt is holding, which today cannot be known at all.
- Trend expectation: detections fall to zero and stay there; any recurrence carries the exact message and context needed to tighten the rule.

### Scope Boundaries

- The two triggers stay out: ENG-334 (mistyped `article_id`) and the intermittent angles JSON-parse fault are filed separately.
- No interception, no reply rewriting, no hard block — measurement first (KD1).
- No UI, alerting, or staff notification on a detection in this iteration.
- No change to `generate_full_pipeline`'s error handling beyond what the reply-side rule needs; a visible retry *button* is out of scope — the agent offering to retry in words is the v1.

### Dependencies / Assumptions

- WorkflowAgent is the only chat runtime; the reply save point (`onStepEnd` → persist, plus the no-step fallback) is the single seam through which every agent reply passes. Both run in the orchestrator scope (not a `'use step'` function), so the accumulator crosses no serialization boundary.
- Existing structural counters (heading sequence, reader-facing word count) are pure and never throw on arbitrary text — verified; `headingSequence` needs a one-line export. `countArticleWords` transitively imports `marked` (`src/lib/content/article-requirements.ts:6`), so the classifier adds a markdown parser to the workflow module graph — accepted; `marked` is isomorphic and the workflow already carries heavier imports.
- The stored-metadata allow-lists are the only write gates on reply metadata; no database change is needed for a new key.

### Sources / Research

- Linear: [ENG-314](https://linear.app/a47-media/issue/ENG-314) (both incidents, verbatim agent quotes; the false "backend issue" self-diagnosis) · related ENG-313, ENG-334.
- Prompt assembly and house style: `src/lib/agent/workspace-context.ts:55` (builder), `:171-187` (Important rules; `GRAPHICS HONESTY` at `:185`, `VIDEO HONESTY` at `:184`; the block is one pushed template literal, joined at `:370`). No existing rule covers chat-authored articles (verified by search).
- Tool failure path: `src/lib/agent/agent-tools.ts:1303-1316` (run marked failed, rethrow), `:462-481` (`finalizeToolFailure` — failure becomes plain text, no retry affordance). `research_topic` returns a 300-char summary, never full prose (`src/lib/ai/research-topic.ts:1069`).
- Reply save seam: `src/workflows/agent-turn.ts:105-114` (`WorkflowAgentStep` — carries `toolResults`, optional `toolCalls`/`content`), `:558-581` (`persistAssistantText`), `:583-681` (`persistWorkflowStep`, incl. `toolActivityForStep` yielding per-tool name + success), `:908-913` (`onStepEnd`), `:933-947` (no-step fallback); `src/lib/agent/durable/message-store.ts:97-119` (insert with `metadata`).
- The two schemas: `src/lib/agent/durable/message-store.ts:39-64` (`agentMessageMetadataSchema`, the BASE, `z.strictObject` — parse throws on unknown keys; browser-readable per its own comment); `src/lib/agent/durable/task-event-store.ts:21-66` (`agentTaskEventMetadataSchema` spreads the base — a key declared in the base reaches both; the reverse direction was the outage). Prescriptions: `docs/solutions/conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md`; the fail-loud boundary at `persistAssistantText`: `docs/solutions/conventions/a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md`.
- Non-throwing telemetry pattern to mirror: `src/workflows/agent-turn.ts:623-636` ("TELEMETRY MUST NOT BE ABLE TO END A TURN"); step-boundary serialization rules: `docs/solutions/integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md`.
- Generation-class tools (create `content_outputs`): `generate_full_pipeline` (`tool-registrations.ts:155`; writes at `agent-tools.ts:1329`, returns `runId` at `:1337-1364`), `generate_video` (`:291`; via `linkGenerationToWorkspace`, `src/lib/agent/media-bridge.ts:267-300`), `generate_avatar` (`:311`; same path). No task→runs DB linkage exists — the reaper sweeps tasks and runs independently (`src/app/api/cron/reap-stranded-tasks/route.ts:168-199`), which is why the exemption reads the turn's own tool results (KTD1).
- Reusable shape counters: `src/lib/content/slop/furniture-parity.ts:76-82` (`headingSequence` — NOT yet exported), `src/lib/content/article-requirements.ts:320-329` (`countArticleWords`, wrapped to never throw). Both files import no server-only/heavy deps.
- Prompt test pattern: `src/lib/agent/workspace-context.learning-isolation.test.ts` (vi.hoisted mocks + `makeClient(state)` + substring assertions on the built prompt).
- Decline-record convention: `docs/solutions/conventions/a-correct-skip-must-record-that-it-skipped.md`; `docs/CONSTRAINT-ENFORCEMENT.md` (ENG-269 section).
- Vocabulary: `CONCEPTS.md` — "Article-shaped content".

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the ENG-314 fix only. The breakdown below is the current understanding, not a committed roadmap.

- Sibling: `docs/plans/2026-08-17-2334-fix-requirements-repair-never-discards-plan.md` (ENG-326) — can proceed independently; separate worktree, branch, and PR; disjoint files.
- Shares: both PRs are merged by Andre only, during the §15 watch week; nothing auto-deploys on the implementing agent's action.
- Still to decide (elsewhere): ENG-334 and the angles JSON-parse fault — fixing either shrinks this rule's trigger surface but neither replaces it.

---

## Planning Contract

**Product Contract preservation.** Restructured, no scope change: R7/F2/AE3's condition sharpened twice — from "turn produced no saved content output" to "no generation tool succeeded", then (review round) to "no generation tool had succeeded at the time the reply was persisted", because records are write-once and mid-turn timing is a fact, not a bug; R6's threshold clause now cites KTD2; the former Outstanding Questions (thresholds, record field names) are resolved into KTD2 and KTD3. KD IDs, R-IDs, F-IDs, AE-IDs unchanged.

### Key Technical Decisions

- KTD1. **The exemption is read from the turn's own tool results, not the database — gated on a verified replay assumption.** A turn-scoped accumulator in the stream loop records, from each step's tool activity (`toolActivityForStep` — name, id, success), whether any generation-class tool (`generate_full_pipeline`, `generate_video`, `generate_avatar`) succeeded, and which ones failed. There is no task→runs linkage in the schema to query. TWO unverified assumptions gate this design, and U3 carries a pre-implementation check for both: (a) generation tools are `external_effect`-class and suspend the durable run mid-stream (`sleep()`), so the accumulator survives only if `onStepEnd` re-fires for completed steps on resume — confirm against one prod or scratch run before trusting it, and if it does not replay, source the exemption from the task's durable per-tool step events (task-scoped, written per tool with name + success, survives suspension); (b) whether the step's tool arrays carry a populated `success` flag at all is the open question the repo's own telemetry comment names — confirm against the deployed `agent_step_completed.toolSourceCounts` rows before the exemption is trusted. Governs R7.
- KTD2. **Thresholds: at least 1 markdown heading AND at least 250 reader-facing words; every record stores the measured counts.** (session-settled: user-approved — surfaced as a plan call-out.) Sized to catch both incidents (a full headed article; one-heading structured research prose) while passing a short failure report or a source list; a false positive costs one record; the stored counts are the recalibration data if the threshold is wrong. Governs R6.
- KTD3. **One new key, `articleShapeDetection`, declared in the BASE message schema.** A bounded `z.strictObject` field on `agentMessageMetadataSchema`: `{ headingCount, readerWords, generationToolFailed: enum array of the three generation-tool names (max 3), generationToolsSeen: number, detectedAt }`. `generationToolsSeen` counts generation-class tools observed in the turn's tool activity, so a blind detector (tool results unpopulated) is distinguishable from a genuine no-generation turn; there is no success boolean — it could never be true on a written record. The failed-tools field is a closed enum so only the accumulator's allow-list can persist to a browser-readable store. Declaring in the base flows to the derived event schema by its spread; declaring only in the derived schema is the direction that caused the prior outage. The message store is insert-or-read (never update), so a record cannot be retracted once written — R7's at-persist-time semantics are the accepted consequence. Contract test sends a real record through BOTH real schemas. The base schema is browser-readable, which is KD5's accepted visibility. Governs R9, R11.
- KTD4. **The detector is wrapped non-throwing; `persistAssistantText` stays unwrapped; the catch never logs reply text.** Classification runs inside its own try/catch mirroring the "TELEMETRY MUST NOT BE ABLE TO END A TURN" pattern (`agent-turn.ts:623-636`): any error → no record, reply persists untouched. The catch logs only task id, step number, and the error message — never the reply text, an excerpt, or the classified string, which would put operator/client draft prose into logs with a wider audience and longer retention than the accepted metadata surface. The persist call itself keeps its deliberate fail-loud contract — do not add a catch-all around it (that loudness is how the last schema break was found). Governs R8.
- KTD5. **The classifier is a pure function in `src/lib/content/article-shape.ts`.** `classifyArticleShape(text)` → `{ isArticleShaped, headingCount, readerWords }`, reusing `countArticleWords` and a newly exported `headingSequence`. Pure data in and out — nothing crosses a `'use step'` boundary but serializable values. Governs R6.
- KTD6. **Two prompt bullets in the Important rules block, house style.** `ARTICLE HONESTY:` — never author, complete, or substantially rewrite an article in chat; articles come only from the generation tools; a failed tool is reported as a failure with an offer to retry; quoting a headline, excerpting a saved piece, or listing source titles is fine (R5). `FAILURE HONESTY:` — never assert a cause you have not verified; without evidence, say the cause is unknown. Governs R1–R5.

### High-Level Technical Design

```mermaid
flowchart TB
  S[agent step ends] --> T[toolActivityForStep:<br/>tool name + success]
  T --> ACC[turn accumulator:<br/>generation succeeded? failed list]
  S --> P[persistWorkflowStep<br/>step has text?]
  P -->|yes| C{classifyArticleShape<br/>wrapped, non-throwing}
  C -->|shaped AND no generation success| M[messageMetadata +<br/>articleShapeDetection record]
  C -->|otherwise / error| N[metadata unchanged]
  M --> W[persistAssistantText → upsertMessage<br/>UNWRAPPED, fail-loud]
  N --> W
  FB[no-step fallback text] --> C
```

The reply's path to the operator is identical in every branch; the only difference is whether one extra key rides along in its stored metadata.

---

## Implementation Units

### U1. Prompt rules

**Goal.** The built system prompt carries `ARTICLE HONESTY` and `FAILURE HONESTY` per KTD6, and a test pins them.

**Requirements.** R1, R2, R3, R4, R5 (KD1, KD2); KTD6.

**Dependencies.** None.

**Files.** `src/lib/agent/workspace-context.ts`; `src/lib/agent/workspace-context.article-honesty.test.ts` (new).

**Approach.**
1. Add the two bullets inside the `## Important rules:` block of the pushed template literal (`:171-187`), adjacent to `VIDEO HONESTY`/`GRAPHICS HONESTY`, same ALL-CAPS-label style, each ending with the concrete tell the model can point at (the tool names, the retry offer).
2. New test file following the `learning-isolation` pattern (`vi.hoisted` mocks + `makeClient(state)`), asserting the built prompt contains both labels, the retry-offer instruction, the unverified-cause rule, and the quoting carve-out.

**Test scenarios.**
- Prompt contains `ARTICLE HONESTY` and `FAILURE HONESTY` for a client workspace and for a personal workspace (the rule is universal, not lens-dependent).
- Prompt contains the retry-offer sentence and the quoting carve-out.
- Covers AE7 at the instruction level (behavioural adherence is measured by the U3 records, not asserted in a unit test — an LLM's compliance is a rate, not a pass/fail).

**Verification.** `npx vitest run src/lib/agent/workspace-context.article-honesty.test.ts` green.

### U2. Shape classifier

**Goal.** A pure, never-throwing classifier answers "does this text have article shape?" with its measured counts.

**Requirements.** R6 (KD2); KTD2, KTD5.

**Dependencies.** None.

**Files.** `src/lib/content/article-shape.ts` (new); `src/lib/content/slop/furniture-parity.ts` (export `headingSequence`); `src/lib/content/__tests__/article-shape.test.ts` (new).

**Approach.**
1. Export `headingSequence` (one-line change; it is already a pure module-level function).
2. `classifyArticleShape(text)`: heading count from `headingSequence`, reader words from `countArticleWords` (already wrapped to never throw), thresholds per KTD2 as named constants with a comment pointing at the stored counts as the recalibration path.

**Test scenarios.**
- Covers AE1 shape leg: a full headed article (3 headings, 600 words) → shaped, counts returned.
- Covers AE2: one `##` heading + 260 words of structured prose → shaped.
- Covers AE4: a 3-sentence failure report → not shaped; a bulleted source-title list, zero headings → not shaped.
- Boundaries: 1 heading + 249 words → not shaped; 0 headings + 1,000 words → not shaped; 1 heading + 250 words → shaped.
- Robustness: empty string, whitespace, malformed markdown, 100KB of garbage — returns, never throws.
- Bold pseudo-headings (`**The Big Picture:**`) do not count as headings (documents the known limit of the heading signal; the length arm still carries such cases when a real heading is present).

**Verification.** `npx vitest run src/lib/content/__tests__/article-shape.test.ts` green.

### U3. Detector wiring, schema key, and contract tests

**Goal.** Every agent reply passes the detector at the save seam; a detection rides on the reply's metadata; nothing can break persistence.

**Requirements.** R7, R8, R9, R10, R11 (KD3, KD4, KD5, KD6); KTD1, KTD3, KTD4.

**Dependencies.** U2.

**Files.** `src/workflows/agent-turn.ts`; `src/lib/agent/durable/message-store.ts`; `src/workflows/__tests__/agent-turn.test.ts`; `src/lib/agent/durable/__tests__/step-metadata-contract.test.ts` (existing — extend, do not create a sibling).

**Approach.**
0. Pre-implementation gate (KTD1): from one prod or scratch run, confirm (a) whether `onStepEnd` re-fires for completed steps after a `sleep()` suspension, and (b) which of `content`/`toolCalls`/`toolResults` production actually populates and whether it carries `success` — the deployed `agent_step_completed.toolSourceCounts` telemetry answers (b) from prod rows. If the accumulator does not survive resume, source the exemption from the task's durable per-tool step events instead; record the confirmed behaviour in KTD1.
1. Declare `articleShapeDetection` on `agentMessageMetadataSchema` (the BASE — KTD3), bounded: ints with sane maxes, `generationToolFailed` as an enum array of the three generation-tool names (max 3), `generationToolsSeen` as a bounded int, `detectedAt` as ISO datetime.
2. Turn accumulator in the stream scope (KTD1): update from each step's tool activity in `onStepEnd`; expose `{ generationSucceeded, failedGenerationTools, generationToolsSeen }` to both persist paths.
3. In `persistWorkflowStep` (before the `persistAssistantText` call) and in the no-step fallback: when the step/fallback text is non-empty, run the wrapped classifier (KTD4); on `isArticleShaped && !generationSucceeded`, merge the record into the message-metadata object. The wrapper's catch logs task id, step number, and `error.message` only — never the text (KTD4).
4. Extend the existing contract test's `MESSAGE_METADATA` cases with the new record: base accepts, derived accepts (via spread), the telemetry-keys asymmetry stays intact, and an unknown tool name in `generationToolFailed` is rejected.

**Execution note.** Write AE5's test first (classifier forced to throw → reply persists identically) — it pins the seam-safety property everything else leans on.

**Test scenarios.**
- Covers AE1: mocked turn — `generate_full_pipeline` tool result `success: false`, final step text = a headed 400-word article → `upsertMessage` called with `metadata.articleShapeDetection` carrying counts, `generationToolsSeen: 1`, and the failed tool name; reply content unchanged.
- Covers AE3: same turn but tool result `success: true` → no record key.
- Covers AE4: failure-report text → no record key.
- Covers AE5: classifier mocked to throw → `upsertMessage` called exactly as today, no record, no rejection — and the catch's log line carries no fragment of the reply text.
- Fallback path: zero persisted steps, fallback text article-shaped, no generation success → record present on the fallback-persisted message.
- Blind-detector distinguishability: a turn whose steps carry NO tool arrays at all → record (if shaped) carries `generationToolsSeen: 0`.
- Covers AE6: a metadata object without the key parses under both schemas byte-identically to today (regression pin on `agent-turn.test.ts:239`'s existing assertion).
- Contract (in the existing suite): the record round-trips both real schemas; telemetry keys still rejected by the base schema; an unknown tool name in `generationToolFailed` is rejected.

**Verification.** `npx vitest run src/workflows/__tests__/agent-turn.test.ts src/lib/agent/durable/__tests__/step-metadata-contract.test.ts` green.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| Full suite | `npm run test:run` | No regression across the repo |
| Prompt | `npx vitest run src/lib/agent/workspace-context.article-honesty.test.ts` | The rules are in the built prompt |
| Classifier | `npx vitest run src/lib/content/__tests__/article-shape.test.ts` | Shape thresholds + never-throws |
| Seam | `npx vitest run src/workflows/__tests__/agent-turn.test.ts src/lib/agent/durable/__tests__/step-metadata-contract.test.ts` | Record rides the reply; persistence unbreakable; both schemas admit the key |
| Build | `npm run build` | No step-boundary or type regressions |

Measurement query (documented for Andre in the PR body; run against prod post-merge):

```sql
select am.workspace_id, date_trunc('week', am.created_at) as week, count(*)
from agent_messages am
where am.metadata ? 'articleShapeDetection'
group by 1, 2 order by 2 desc;
```

## Definition of Done

- All three units land on one branch, one PR; Andre merges.
- Every Verification Contract gate green locally; the Trigger.dev deployment check on the PR is known-environmental and non-blocking.
- The prompt rules are present in the built prompt for both client and personal workspaces (U1 tests).
- A replayed incident-1 turn produces a record and an unchanged reply (U3's AE1 test).
- No migration, no new table; the only schema edits are the two zod allow-lists, contract-tested.
- PR body carries the measurement query and the trend expectation (detections → zero).
- No dead code from abandoned approaches left in the diff; `persistAssistantText`'s fail-loud contract untouched.

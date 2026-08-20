---
title: Agent Article ID Rescue - Plan
type: fix
date: 2026-08-18
topic: agent-article-id-rescue
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Agent Article ID Rescue - Plan

## Goal Capsule

- **Objective:** After `research_topic` creates a source article, generation must never depend on the model correctly retyping that article's ID. The server records the identity itself, stops requiring the model to supply it, and rescues wrong IDs it can prove wrong — in both parallel implementations of these tools, and on the media source-attachment path.
- **Product authority:** ENG-334, the confirmed brainstorm dialogue of 2026-08-18, and the plan-scoping confirmation of 2026-08-18 (which added R10, R11, KD7, KD8, AE8–AE10). ENG-319 (tool-input persistence) and ENG-335 (recency contract) are not active scope.
- **Stop conditions:** Surface a blocker instead of guessing if implementation contradicts a `session-settled:` decision, if the durable-path checkpoint shapes cannot carry the disclosure without breaking replay of in-flight runs, or if any strict-schema change cannot be made backward-tolerant of already-persisted rows.
- **Execution profile:** Test-first for the rescue predicate and the persisted-state round-trip; both implementations land in the same change; live verification happens on production (preview deployments cannot run agent chat).
- **Open blockers:** none.

---

## Product Contract

### Summary

Carry the researched article's identity in the server's own per-turn state, make `article_id` optional on `generate_full_pipeline` when research ran this turn, and rescue a supplied ID that matches no accessible article by substituting the recorded one — disclosed to the model and counted. The same rescue applies to media source attachment, and the article-not-found error becomes self-correcting for the cases the rescue cannot cover.

### Problem Frame

On 2026-08-17 in the `andre-trungphan` test workspace, an operator asked for an article on the Malaysia DAP convention. Research succeeded and returned the new article's ID; the model then retyped that 36-character ID into `generate_full_pipeline` and got one character wrong. The typo was still a well-formed UUID, so validation passed, the lookup found no row, and the run died before anything was saved. The model retried twice with the identical wrong ID — the error gave it nothing to act on — and then told the operator it was "a backend issue." Nothing was down.

The server had the correct ID in hand the whole time. The per-turn research state exists precisely so server-known facts cannot be steered by model-supplied arguments, but it records only the trust outcome, not the article's identity — the one value the server could supply is the one it asks the model to recite. The same recitation exists on the media path with a quieter symptom: a typo'd `article_id` on `generate_video` raises no error at all, silently attaches zero sources, and the credit-billed video is then blocked at publish for missing sources.

How often this happens is currently unknowable: the failure precedes the run insert, and tool-call arguments are not persisted anywhere, so past typos left no queryable trace.

### Key Decisions

- KD1. **Combine the rescue with never-retype in one unit** (session-settled: user-approved — chosen over rescue-only or optional-ID-only: each half covers the other's blind spot; rescue-only leaves the model retyping forever, optional-ID-only fails on habitual IDs). Governs R1, R2, R3.
- KD2. **A supplied ID that resolves to an accessible article is always honored — the rescue fires only on a proven miss** (session-settled: user-approved — chosen over always-preferring the recorded ID: deliberately generating from a different article must keep working). Governs R3, R4.
- KD3. **Every rescue is disclosed to the model and recorded queryably** (session-settled: user-approved — chosen over silent or log-only correction: in the original incident the uninformed agent invented a false "backend issue" explanation). Governs R5, R6.
- KD4. **Measurement here is rescue-counting only** (session-settled: user-approved — chosen over pulling in full tool-input persistence: that stays ENG-319). Governs R6.
- KD5. **The media/video source-attachment path is in scope** (session-settled: user-directed — chosen over pipeline-only: same root cause, worse economics — credits are spent before the missing sources block publish). Governs R4.
- KD6. **Same-turn scope only.** The recorded identity lives and dies with the turn, matching the existing per-turn state boundary; cross-turn generation keeps requiring an explicit ID, helped only by the self-correcting error (R7).
- KD7. **"Accessible" means the same rule on every path** (session-settled: user-approved — chosen over leaving the pipeline's unfiltered lookup: today an article from another client's private workspace can be generated from through that loophole). Governs R10.
- KD8. **When research ran more than once in a turn, the most recently recorded identity wins** (session-settled: user-approved — chosen over first-recorded-wins: the latest identity is the one the model was most recently shown, including after a durable retry re-runs research). Governs R11.

### Requirements

**Server-carried identity**

- R1. When `research_topic` creates a source article, the server records that article's identity in its own per-turn state, alongside the trust outcome it already records there.
- R2. `generate_full_pipeline` accepts a request without an `article_id` when research ran in the same turn, using the recorded identity; the tool's instructions tell the model to omit the ID after researching. When no same-turn identity exists, an omitted ID fails with guidance to supply the explicit one.
- R11. Each successful research in a turn overwrites the recorded identity; a rescue or omitted-ID fill uses the most recent one, and the disclosure names the article used.

**Rescue**

- R3. When `generate_full_pipeline` receives an `article_id` that matches no accessible article and a same-turn recorded identity exists, the run proceeds with the recorded identity instead of failing.
- R4. When media source attachment (`generate_video` and any other consumer of the shared source-resolution path) receives an `article_id` that matches no accessible article — or receives none at all — and a same-turn recorded identity exists, sources resolve from the recorded identity instead of silently attaching none.
- R10. The pipeline's article lookup applies the same accessibility rule as the media path — editorial or own-publisher — so an existing but inaccessible article behaves as a miss, not a hit.

```mermaid
flowchart TB
  A[article_id arrives] --> B{Matches an accessible article?}
  B -->|yes| C[Use it as supplied - never overridden]
  B -->|no| D{Research recorded an identity this turn?}
  D -->|yes| E[Rescue: use recorded identity + disclose + count]
  D -->|no| F[Fail with self-correcting error]
```

**Transparency and measurement**

- R5. Every rescue is disclosed in the tool result the model reads, naming what was corrected — including a run that fails after the rescue, whose error result carries the correction.
- R6. Every rescue writes one queryable record, countable per workspace over time, so the frequency of this failure class becomes measurable going forward.

**Backstop error**

- R7. When no rescue applies, the article-not-found failure tells the model how to recover — re-read the ID from `research_topic`'s result rather than retyping from memory — instead of the bare `Article not found: <id>`.

**Compatibility**

- R8. The `article_id` change is a widening only: every previously recorded tool call (all of which include the ID) keeps validating and replaying unchanged.
- R9. Per-turn state persisted before this change still loads without wiping the recorded research outcome, and state written with the new identity field round-trips the durable store.

### Key Flows

- F1. Same-turn rescue
  - **Trigger:** Operator asks for research then generation in one message; the model passes a wrong ID to the pipeline.
  - **Steps:** Research creates the article and the server records its identity; the pipeline's lookup misses; the server substitutes the recorded identity; generation completes; the tool reply names the correction; one rescue record is written.
  - **Covered by:** R1, R3, R5, R6.
- F2. Cross-turn backstop
  - **Trigger:** Research ran in an earlier message; the model passes a wrong ID in a later turn, where no recorded identity exists.
  - **Steps:** The lookup misses; no rescue fires; the failure instructs the model to re-read the ID from the research result; the model's retry can succeed.
  - **Covered by:** R7.

### Acceptance Examples

- AE1. **Covers R1, R3, R5, R6.** Given research created article X this turn, When the pipeline is called with X's ID altered by one character (matching no article), Then generation proceeds from X, the tool reply notes the corrected ID, and a rescue record exists.
- AE2. **Covers R3 (KD2).** Given research created article X this turn, When the pipeline is called with the ID of a different accessible article Y, Then generation proceeds from Y with no rescue and no correction note.
- AE3. **Covers R2.** Given research created article X this turn, When the pipeline is called with no `article_id`, Then generation proceeds from X.
- AE4. **Covers R2, R7.** Given no research ran this turn, When the pipeline is called with no `article_id`, Then the failure tells the model to supply the explicit ID from the research result.
- AE5. **Covers R7.** Given research ran in an earlier turn only, When the pipeline is called with a wrong ID, Then no rescue fires and the error explains recovery instead of the bare not-found.
- AE6. **Covers R4, R5, R6.** Given research created article X this turn, When `generate_video` is called with a wrong ID, Then the video's sources resolve from X rather than silently attaching none, with the same disclosure and record.
- AE7. **Covers R9.** Given turn state persisted before this change, When a later step loads it, Then the recorded research outcome survives; and state saved with the new identity field loads back intact.
- AE8. **Covers R2, R3, R5, R11 (KD8).** Given research created article X and then article Y in the same turn, When the pipeline is called with no `article_id` or with an ID matching nothing, Then generation proceeds from Y and the disclosure names Y.
- AE9. **Covers R1, R7.** Given research this turn found no usable sources (no article was created), When the pipeline is called with a wrong ID, Then no rescue fires — nothing was recorded — and the self-correcting error is returned.
- AE10. **Covers R1, R3.** Given research this turn succeeded with social-only sources (article created, trust outcome `unverified`), When the pipeline is called with a wrong ID, Then the rescue fires from the recorded identity and the trust classification is unchanged by the rescue.
- AE11. **Covers R5.** Given a rescue fired at the pipeline's first operation, When a later operation fails, Then the failure result the model reads names the correction.

### Success Criteria

- Automated tests reproduce the incident's exact one-character typo and cover AE1–AE11.
- The original "Malaysia DAP convention" flow re-runs end-to-end in the `andre-trungphan` test workspace on production (preview deployments cannot run agent chat).
- Rescue occurrences are queryable in production, closing the ticket's "frequency currently unmeasurable" gap for future occurrences.

### Scope Boundaries

- Cross-turn rescue is excluded by design (KD6); the self-correcting error is the only cross-turn help.
- Persisting tool-call inputs stays with ENG-319; recency behavior stays with ENG-335.
- No retroactive attribution of the 89 orphaned `news` rows to this bug — orphaning has innocent causes.
- `article_id` is not removed from any tool; it remains required for cross-turn generation and deliberate cross-article use.

**Deferred to Follow-Up Work**

- Unifying the trust-outcome derivation drift between the two tool implementations (`src/lib/agent/agent-tools.ts` uses the social-only rule; `src/lib/agent/effects/handlers/content.ts` uses source count). Pre-existing; this plan lands its edits beside the drift without changing either side.
- Concurrency control for per-turn state. Saves are last-write-wins with no compare-and-swap; pre-existing for the trust outcome, inherited by the identity field per KD8. A CAS guard is a separate hardening.
- Cross-operator generation under R10: an article researched by one operator is not generatable by a different operator in a later turn, because the accessibility rule binds to the researcher's identity. Accepted for v1 (session-settled: user-directed — chosen over widening accessibility to workspace scope now: same-turn flows, the incident class this plan fixes, are unaffected). A follow-up may widen accessibility to workspace scope.

### Sources / Research

- Ticket: ENG-334 (root cause, ruled-out causes, blast radius); related ENG-319, ENG-335, ENG-314.
- Production tool path: `research_topic` and `generate_full_pipeline` are `external_effect` tools, so live chat runs them through the durable effect handlers in `src/lib/agent/effects/handlers/content.ts` (`research` capability ~1031–1082 writes the trust outcome and saves turn state; `prepareInputFromArgs` ~493–615 reads `article_id` at ~608), dispatched via `src/workflows/agent-turn.ts` — not through the local executors the ticket cited. The local executors in `src/lib/agent/agent-tools.ts` remain real, directly unit-tested code.
- Local-path anchors: `src/lib/agent/agent-tools.ts` (per-turn research state at 118, outcome writes and returned `article_id` at 975–1011, pipeline executor call site at 627 — the one generation executor not receiving the per-turn context, definition at 1091, shared source resolution at 2248); `src/lib/agent/durable/turn-state-store.ts` (strict persisted-state validator; save `.parse` throws on unknown keys, load `.safeParse` falls back to a fresh state); `src/lib/automation/orchestrator.ts` (`Article not found` thrown at 477 before the run insert; the lookup at 467–471 applies no accessibility filter; read errors throw `PrepareRunReadError` separately; exactly two production callers, both agent-triggered — the "executeAutomation" docstring at ~356 is stale).
- Contract anchors: `src/lib/agent/tool-registrations.ts` (loose `id()` validation at 18, required `article_id` at 60, `generate_video`'s optional-ID wording at 296 as the pattern to copy, tool versioning `version: 2` + `replayInputSchemas` at 156–157, the pipeline's nine `operationKeys` at 163–173).
- Disclosure and telemetry precedents: `src/lib/agent/durable/message-store.ts` (`agentMessageMetadataSchema` is the base schema; ENG-314's `articleShapeDetection` sub-record at 86–92 is the pattern for a new strict metadata field); `src/lib/agent/durable/task-event-store.ts` (`agentTaskEventMetadataSchema` spreads the base; `appendTaskEvent` at 96–122 is the queryable, best-effort event write — `src/lib/content/carousel-render-events.ts:31–39` shows querying by metadata contents); `src/lib/agent/workspace-context.ts` (`buildAgentSystemPrompt`: the "call generate_full_pipeline with the returned article_id" instruction at ~158 and ~179; the relay-this-result-field pattern at ~166); `graphicQueuedHonestyFields` in `agent-tools.ts` (~1359–1364) as the machine-readable disclosure-field precedent.
- Research internals: `src/lib/ai/research-topic.ts` — the `news` row is inserted only on the `ok: true` path (~1129); every no-survivors/outage branch returns before it, so a failed research leaves nothing to record (AE9).
- Institutional learnings applied: `docs/solutions/conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md` (add metadata keys to the base schema; test the real object through the real schema); `docs/solutions/integration-issues/workflow-devkit-step-end-delivers-tool-names-not-outcomes.md` (step telemetry never carries outcomes — the rescue record must be its own explicit write); `docs/solutions/conventions/a-correct-skip-must-record-that-it-skipped.md` (the record write lives inside the shared rescue logic, not per call site); `docs/solutions/conventions/a-surface-that-accepts-a-source-but-only-takes-a-query-discards-the-source.md` (enforce in shared dispatch, not per executor); `docs/solutions/integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md` (turn state stays plain data across step boundaries; schema widening is the proven-safe channel).
- A wrong ID that still resolves cannot be caught by validation: the incident's typo was a well-formed UUID, and the current schema deliberately avoids non-portable format rules.

---

## Planning Contract

**Product Contract preservation:** meaning and IDs preserved; additions confirmed at the 2026-08-18 plan-scoping synthesis — R10, R11, KD7, KD8, AE8–AE10, plus AE2's wording tightened from "real article" to "accessible article" (KD2/R3 already carried that intent). The brainstorm's Dependencies/Assumptions content moved into this contract's Assumptions and Risks (implementation-facing; no scope change). Sources corrected to name the production implementation (`content.ts`), which the ticket's anchors missed.

### Key Technical Decisions

- KTD1. **The durable effect handlers are the primary implementation site; the local executors are kept in sync.** Live chat routes both tools through `src/lib/agent/effects/handlers/content.ts`; patching only `src/lib/agent/agent-tools.ts` would pass every existing test while leaving the production bug intact. Both copies change in this plan, each with its own tests.
- KTD2. **One shared rescue helper owns the probe, the swap, the record write, and the disclosure fact.** All three consumers (durable pipeline, local pipeline, media source resolution) call it, so the enforcement point and the record cannot drift apart per call site. Implements R3, R4, R6 mechanics.
- KTD3. **The identity lives on the existing per-turn research state as an optional field, written on every successful research** (session-settled: user-approved — chosen over a sticky first-write: last-write-wins matches what the model was most recently shown, per KD8; cites R1, R9, R11). The strict `persistedTurnStateSchema` in `src/lib/agent/durable/turn-state-store.ts` is extended in the same change — a miss there makes the save `.parse` throw and the load `.safeParse` silently wipe state, which would no-op the rescue on first use. No CAS is added; save semantics stay as they are (see Risks).
- KTD4. **Widen the v2 input schema in place; leave the v1 replay schema untouched.** All previously recorded v2 calls include `article_id`, so making it `.optional()` (copying `generate_video`'s optional-ID wording at `tool-registrations.ts:296`) keeps every recorded input valid; `legacyPipelineInputSchema` exists precisely to replay v1 calls unchanged. Cites R2, R8. Schema widening — not a runtime repair hook — is the channel proven to survive the durable step boundary.
- KTD5. **The rescue record is an explicit `appendTaskEvent` write at rescue time, with a new strict sub-record added to the base metadata schema.** Follow ENG-314's `articleShapeDetection` precedent: declare the field in `agentMessageMetadataSchema` (the base) so it flows to `agentTaskEventMetadataSchema`; write best-effort (`.catch` to console) so a telemetry failure never kills the turn; give each logical rescue a deterministic idempotency `eventKey` from the task and tool-call identifiers, so a durable retry re-writes the same record instead of appending a duplicate; query via metadata containment. Do not derive it from step telemetry, which carries tool names and never outcomes. The sub-record carries at least the supplied ID, the recorded ID, and which tool rescued. Rescue events inherit the task's workspace (`appendTaskEvent` requires it), and measurement queries are workspace-scoped. Governs R6 mechanics.
- KTD6. **The pipeline's disclosure rides the checkpoint chain from `prepare` to `finalize`.** Only `finalize`'s return reaches the model, and the rescue fires at `prepare` (operation 1 of 9) — so the rescue fact is carried as one optional field on the prepare checkpoint and surfaced as a machine-readable field block in the finalize payload (the `graphicQueuedHonestyFields` pattern), paired with a system-prompt sentence telling the model to relay it (the `carouselStyleContract.warning` pattern at `workspace-context.ts:166`). The field must be declared in the checkpoint projection schema and in both tool-output contract layers — each projection deletes undeclared fields silently (see U5's file list). When the pipeline fails after a rescue, the correction rides the failure result as well, so the model never retries uninformed. Optional so in-flight runs recorded before this change replay. Governs R5 mechanics.
- KTD7. **Accessibility is enforced at both layers of the pipeline path** (session-settled: user-approved — chosen over probe-only: the seam probe and `prepareRun`'s own lookup must agree, or a rescue-eligible miss at one layer resolves at the other; cites R10). The shared helper probes with the media path's `.or('source_type.eq.editorial,publisher_id.eq.<user>')` filter, and `prepareRun`'s bare `.eq('news_id', …)` lookup gains the same filter. Its only two production callers are both agent-triggered, so no other surface changes.

### High-Level Technical Design

```mermaid
flowchart TB
  subgraph turn [One agent turn]
    RT[research_topic] -->|records identity + outcome| TS[(Per-turn state<br/>agent_tasks.input.turnState)]
    TS --> H{Shared rescue helper<br/>probe with accessibility filter}
    GFP[generate_full_pipeline<br/>durable handler + local executor] --> H
    GV[generate_video / avatar<br/>source resolution] --> H
    H -->|hit: pass through| RUN[prepareRun / sources]
    H -->|miss + recorded id: swap| RUN
    H -->|on swap| EV[(agent_task_events<br/>rescue record)]
    H -->|on swap| DISC[disclosure fact -> finalize result -> model]
    H -->|miss + nothing recorded| ERR[self-correcting error]
  end
```

The two pipeline implementations (durable handler in `content.ts`, local executor in `agent-tools.ts`) both converge on the helper; the media path reaches it through `resolveArticleSources`. The prose above and the unit approaches are authoritative for details the diagram compresses.

### Assumptions

- `prepareRun` has exactly two production callers, both agent-triggered (verified; the `executeAutomation` docstring is stale). Adding the accessibility filter there changes no non-agent surface.
- No database migration is needed: the record uses the existing `agent_task_events` table's jsonb metadata; the identity field lives in the existing `agent_tasks.input.turnState` jsonb.
- The identity is a plain string end to end, so nothing new crosses a durable step boundary in non-serializable form.

### Risks

- **Strict-schema family regressions.** Three strict validators are in the blast radius: the persisted turn state, the base message metadata, and the task-event metadata that spreads it. The known failure modes are a save that throws (production outage precedent) and a load that silently resets state. Mitigation: add keys at the owning base schema, keep new fields optional/nullable, and round-trip real objects through the real schemas in tests (template: `src/lib/agent/durable/__tests__/step-metadata-contract.test.ts`).
- **Dual-implementation drift.** The fix exists twice by architecture. Mitigation: the shared helper (KTD2) plus per-path tests; the pre-existing outcome-derivation drift is explicitly not touched (Scope Boundaries).
- **Checkpoint threading.** The disclosure field touches the typed prepare-checkpoint and finalize shapes; keeping the field optional preserves replay of runs recorded before the change.
- **Turn-state races.** Saves are last-write-wins; two concurrent writers can drop one write. Pre-existing for the outcome field, inherited by the identity field, accepted per the deferred-work boundary; the rescue record's supplied-vs-recorded pair makes any wrong-swap visible after the fact.

---

## Implementation Units

### U1. Identity field on per-turn state

- **Goal:** The per-turn research state can carry the researched article's identity, and it round-trips the durable store.
- **Requirements:** R1 (state shape), R9.
- **Dependencies:** none.
- **Files:** `src/lib/agent/agent-tools.ts` (TurnResearchState, `createTurnResearchState`), `src/lib/agent/durable/turn-state-store.ts` (`persistedTurnStateSchema`), new `src/lib/agent/durable/__tests__/turn-state-store.test.ts`.
- **Approach:** Add an optional/nullable identity field to `TurnResearchState` and, in the same change, to the strict persisted schema (KTD3). Follow the round-trip test template in `src/lib/agent/durable/__tests__/step-metadata-contract.test.ts`. `turn-state-store.ts` currently has no tests at all — this unit creates that file.
- **Execution note:** Test-first: write the old-shape-row load test before touching the schema.
- **Test scenarios:**
  - Covers AE7. A persisted `turnState` without the identity field loads with its outcome intact (no fallback to fresh state).
  - State saved with the identity field set passes the strict save parse and loads back with the same value.
  - State with identity `null` round-trips.
  - An unknown extra key still fails the save parse (strictness preserved).
- **Verification:** `npx vitest run src/lib/agent/durable/__tests__/turn-state-store.test.ts` green.

### U2. Record the identity at research — both implementations

- **Goal:** Every successful `research_topic` records the created article's identity into the turn state, in both the durable handler and the local executor.
- **Requirements:** R1, R11 (per KD8).
- **Dependencies:** U1.
- **Files:** `src/lib/agent/agent-tools.ts` (`executeResearchTopic`, beside the outcome writes at ~975–1011), `src/lib/agent/effects/handlers/content.ts` (`research` capability, beside the outcome write at ~1067 before `saveAgentTurnState`), `src/lib/agent/__tests__/research-outcome-state.test.ts`, `src/lib/agent/effects/handlers/__tests__/content.test.ts`.
- **Approach:** Write the identity from the tool's own result (`result.article.news_id`) only on the `ok: true` path — the no-survivors branch creates no `news` row and records nothing (AE9). Every successful research overwrites the previous value (KTD3). Do not touch either side's outcome-derivation logic (Scope Boundaries).
- **Test scenarios:**
  - Covers AE9. A no-survivors research records no identity.
  - Covers AE10. A social-only success records the identity while the outcome stays `unverified`.
  - A factual success records the identity.
  - Covers AE8. Two successful researches leave the second identity recorded.
  - Durable path: `saveAgentTurnState` is called with the identity present (content.test.ts harness).
- **Verification:** Both named test files green.

### U3. Shared rescue helper and the rescue record

- **Goal:** One function owns miss-probing, identity substitution, the queryable record, and the disclosure fact, for every caller.
- **Requirements:** R3, R4, R6 mechanics (per KTD2, KTD5, KTD7).
- **Dependencies:** U1.
- **Files:** new `src/lib/agent/article-id-rescue.ts` (or a location that avoids an import cycle between `agent-tools.ts` and `content.ts` — implementer's call), `src/lib/agent/durable/message-store.ts` (base metadata schema gains the rescue sub-record), `src/lib/agent/durable/__tests__/step-metadata-contract.test.ts` (extend), new helper test file.
- **Approach:**
  1. Helper input: supplied ID, recorded identity (or null), acting user ID, and the task/tool-call identifiers available to the caller. Actor and workspace identity derive from the authenticated turn context (the scoped actor / `agent_tasks.triggered_by`), never from tool arguments or model state.
  2. Probe the supplied ID with the accessibility filter (`source_type.eq.editorial` OR own `publisher_id` — the rule at `agent-tools.ts:2261`).
  3. Hit → return pass-through. Miss with recorded identity → return the recorded ID plus a disclosure fact, and write one `appendTaskEvent` rescue record (best-effort, `.catch` logged) carrying supplied ID, recorded ID, and rescuing tool. Miss with nothing recorded → return a miss result the caller turns into the self-correcting error. A probe query ERROR is a fourth outcome: return a retryable read-error result the caller surfaces as a failure (the `PrepareRunReadError` separation) — never a swap, never a rescue record.
  4. Declare the metadata sub-record in the base `agentMessageMetadataSchema` so it flows to the task-event schema (KTD5).
- **Test scenarios:**
  - Hit returns pass-through and writes no event.
  - Miss + recorded returns the recorded ID and writes exactly one event with both IDs.
  - Miss + nothing recorded returns a miss and writes no event.
  - The event write rejecting does not throw out of the helper.
  - The rescue metadata object round-trips both strict metadata schemas (extend `step-metadata-contract.test.ts`).
  - An inaccessible-but-existing article probes as a miss (R10 predicate).
  - A probe query error yields no substitution, no rescue event, and a retryable error (fail closed).
  - An actor from another workspace cannot resolve that workspace's article through the helper (negative authorization).
  - Rescue records are workspace-isolated: a containment query scoped to a different workspace returns nothing.
  - A replayed rescue for the same task and tool-call writes no second record (idempotent `eventKey`).
- **Verification:** Helper and contract test files green.

### U4. Input schema widening and prompt guidance

- **Goal:** The model may omit `article_id` after researching, and is told to; old recorded calls replay unchanged.
- **Requirements:** R2 (contract half), R8.
- **Dependencies:** U5 and U6 for the prompt-guidance half — the `workspace-context.ts` edits must never deploy ahead of the server-side fill (one PR per the Definition of Done); the schema widening alone has no dependencies.
- **Files:** `src/lib/agent/tool-registrations.ts` (`currentPipelineInputShape.article_id` → `.optional()` with reworded description; `legacyPipelineInputSchema` untouched), `src/lib/agent/workspace-context.ts` (the ~158 and ~179 instructions become — for `generate_full_pipeline` — "omit `article_id` when research ran this turn; the server uses the researched article"; add a relay sentence for the disclosure field beside ~166), `src/lib/agent/__tests__/tool-registry.test.ts`.
- **Approach:** Copy `generate_video`'s optional-ID pattern (`tool-registrations.ts:296`). Per KTD4, only the v2 shape changes.
- **Test scenarios:**
  - Covers R8. A v2 input containing `article_id` still validates; a v1 replay input validates against the legacy schema unchanged.
  - A v2 input omitting `article_id` validates.
  - The registry fixture (`tool-registry.test.ts`) covers the disclosure field on the pipeline output schema once U5 adds it.
- **Verification:** `npx vitest run src/lib/agent/__tests__/tool-registry.test.ts` green.

### U5. Pipeline rescue — durable path (primary) plus lookup parity

- **Goal:** Production chat gets the fill-when-omitted, the rescue, the disclosure to the model, and the self-correcting error.
- **Requirements:** R2, R3, R5, R7, R10 (durable path).
- **Dependencies:** U1, U2, U3, U4.
- **Files:** `src/lib/agent/effects/handlers/content.ts` (`prepareInputFromArgs` loads turn state and calls the helper; prepare-checkpoint and finalize shapes gain the optional rescue field per KTD6), `src/lib/automation/orchestrator.ts` (`prepareRun`'s lookup at ~467 gains the accessibility filter; the not-found throw's text becomes the self-correcting guidance of R7), `src/lib/agent/tool-operation-checkpoints.ts` (declare the optional rescue field on the pipeline's prepare-checkpoint schema — never via the intentional-strip list; the default projection strips undeclared keys), `src/lib/agent/tool-output-contracts.ts` (declare the disclosure field in BOTH `TOOL_OUTPUT_SCHEMAS` and `TOOL_SAFE_OUTPUT_CONTRACTS` for `generate_full_pipeline` — a field declared in only one layer is deleted before the model sees it, per that file's own incident comment), `src/lib/agent/__tests__/pipeline-checkpoint-contracts.test.ts` (round-trip the rescue field through the real checkpoint projection — `content.test.ts` mocks that seam and cannot catch a strip), `src/lib/agent/effects/handlers/__tests__/content.test.ts`.
- **Approach:**
  1. In `prepareInputFromArgs`: resolve the effective article ID — supplied and accessible → use it; missing or miss + recorded → recorded identity (disclose); miss + nothing recorded, or omitted with nothing recorded → fail with the R7 error before any run is prepared.
  2. Thread the disclosure fact through the prepare checkpoint to the finalize payload as a machine-readable field block (KTD6), optional so pre-change runs replay.
  3. In `prepareRun`: add the same accessibility predicate to the article lookup (KTD7); a filtered-out article produces the same not-found path as a nonexistent one.
- **Execution note:** Start with a failing content.test.ts case reproducing the incident's one-character typo through the durable harness.
- **Test scenarios:**
  - Covers AE1. Typo'd ID + same-turn identity → prepare proceeds with the recorded ID; finalize payload carries the rescue field; rescue event written.
  - Covers AE2. A different accessible ID is honored with no rescue.
  - Covers AE3. Omitted ID + same-turn identity → recorded ID used.
  - Covers AE4. Omitted ID + no research this turn → R7 error, no run prepared.
  - Covers AE5. Wrong ID + no recorded identity → R7 error text (names the recovery), no rescue.
  - Covers R10. An existing article failing the accessibility filter behaves as a miss.
  - A pre-change prepare checkpoint (no rescue field) still replays through finalize.
  - A prepare checkpoint carrying the rescue field survives the real projection schema and reaches finalize (no mocked seam).
  - Covers AE8. Two same-turn researches (X then Y), then a wrong or omitted ID → generation proceeds from Y and the disclosure names Y.
  - Covers AE10. A social-only research, then a wrong ID → the rescue fires and the piece's trust classification is unchanged end to end.
  - Covers AE11. A pipeline failure after a rescue → the error result names the corrected ID.
- **Verification:** `npx vitest run src/lib/agent/effects/handlers/__tests__/content.test.ts` green.

### U6. Pipeline rescue — local executor kept in sync

- **Goal:** The directly-tested local implementation behaves identically to the durable one.
- **Requirements:** R2, R3, R5, R7 (local path).
- **Dependencies:** U1, U2, U3, U4.
- **Files:** `src/lib/agent/agent-tools.ts` (call site ~627 and definition ~1091 gain the trailing `context?: AgentToolContext` parameter — the `executeGenerateVideo` pattern; `String(args.article_id)` no longer turns an omitted value into the literal string `"undefined"`; success `data` gains the disclosure field via a helper in the `graphicQueuedHonestyFields` style), `src/lib/agent/__tests__/generate-pipeline-format-intent.test.ts` (or a sibling test file).
- **Approach:** Same resolution order as U5 step 1, via the same shared helper. `context` is already in scope at the call site; this is plumbing plus the helper call.
- **Test scenarios:**
  - The AE1/AE3/AE4/AE5 quartet through `executeAgentTool('generate_full_pipeline', …)` with mocked `prepareRun`.
  - Omitted `article_id` never reaches `prepareRun` as the string `"undefined"`.
- **Verification:** Named test file green.

### U7. Media path rescue

- **Goal:** A typo'd ID on the video/avatar path resolves sources from the recorded identity instead of silently attaching none.
- **Requirements:** R4, R5, R6 (media path).
- **Dependencies:** U1, U2, U3.
- **Files:** `src/lib/agent/agent-tools.ts` (`resolveArticleSources` ~2248 calls the shared helper on a filtered miss; its two callers `executeGenerateVideo` and `executeGenerateAvatar` surface the disclosure field in their results), `src/lib/agent/tool-output-contracts.ts` (declare the disclosure field in both contract layers for `generate_video` and `generate_avatar`), test file for `resolveArticleSources` (it is exported for direct unit testing).
- **Approach:** On a filtered miss — or an omitted `article_id` — with a recorded identity, resolve sources from the recorded ID via the helper (the rescue and fill arms of R4); the WHICH/WHETHER separation is untouched — the rescue changes only which article supplies sources, never the trust classification (AE10's rule; the WHETHER logic keeps reading the outcome exactly as today).
- **Test scenarios:**
  - Covers AE6. Wrong ID + same-turn identity → sources of the recorded article attached; rescue event written; disclosure present.
  - Omitted ID + same-turn identity → the recorded article's sources attach, with disclosure (the fill arm of R4).
  - Wrong ID + no recorded identity → empty sources exactly as today (no behavior change cross-turn).
  - A resolving ID is honored with no rescue.
  - `researchDerived`/content-class derivation is byte-identical before and after for every non-rescue case.
- **Verification:** Named test file green.

---

## Verification Contract

| Gate | Command / check | Proves |
|---|---|---|
| Unit suites | `npx vitest run <file>` per unit's named file | Each unit's scenarios, AE1–AE10 |
| Full suite | `npm run test:run` | No regression; if red, diff failing test names against `main` before touching anything (red `main` is stop-the-line) |
| Strict-schema contract | `npx vitest run src/lib/agent/durable/__tests__/step-metadata-contract.test.ts src/lib/agent/durable/__tests__/turn-state-store.test.ts` | The three strict validators accept the new fields and old persisted rows |
| Live happy path | Re-run "write an article on the recent malaysia DAP convention" in the `andre-trungphan` workspace on production | End-to-end research → generation completes (a live run cannot force the typo; the rescue itself is proven by tests) |
| Live measurement | Query `agent_task_events` by the rescue metadata (containment query, `carousel-render-events.ts` pattern) | The record channel works on production data |

No database migration ships with this plan; there is nothing to hand-apply before merge.

## Definition of Done

- U1–U7 landed, with the durable handler and local executor changed in the same PR.
- Every AE (AE1–AE11) is enforced by at least one test carrying its `Covers` link.
- Full Vitest suite green (or reds proven inherited from `main` by test-name diff and filed).
- The live DAP-convention flow completes on production in the test workspace, and a rescue-record containment query returns cleanly (empty is fine — the channel, not a hit, is what's verified).
- System-prompt guidance updated so the model is told to omit the ID after research and to relay the disclosure field.
- No abandoned experimental code left in the diff.

---
title: Graphics Off the Request - Plan
type: fix
date: 2026-07-26
topic: eng179-graphics-off-the-request
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Graphics Off the Request - Plan

## Goal Capsule

- **Objective:** A graphic is requested, the chat turn ends promptly saying it is queued, a worker renders it, and it lands in the feed with a caption. No graphic can strand a run, block a workspace, or leave the operator unsure whether anything is happening.
- **Product authority:** Linear ENG-179 and its sub-issues ENG-180/181/182/183. The measured evidence is in `docs/plans/2026-07-26-001-fix-eng176-smoke-test-defects-plan.md` under "Round 3".
- **Open blockers:** None.
- **Execution profile:** The CAS claim (U2) and the credit path (U3) are the two places a defect costs real money — test those first and adversarially. The rest is ordinary.
- **Landing strategy:** One PR. The units are not independently shippable: enqueueing without a worker leaves graphics permanently pending, and a worker without the queued UX leaves the agent claiming a piece exists that does not.
- **Stop conditions:** Stop and ask if the infographic row cannot be inserted without its image (U1 is the load-bearing assumption of the whole plan), or if credits for graphics turn out to be deducted somewhere this plan has not accounted for.
- **Tail ownership:** No migration expected — `content_outputs.infographic_image` and `runs.metadata` are free-form jsonb. Confirm before assuming; if a new column proves necessary, it is a hand-run migration and a deploy-ordering gate.

---

## Product Contract

### Summary

Graphic image generation moves off the chat request onto the existing Vercel cron queue. The turn ends with "queued — it'll appear in your feed"; a worker renders, attaches the image, and completes the run. Every graphic also gains a social caption, which it has never had. Both the feed and the chat panel learn whether work is in flight from the server rather than from a stream that dies.

### Problem Frame

A graphic takes ~3m41s. The function ceiling is 300s. Measured 2026-07-26: GPT Image 2 returned its image and the function was killed holding it, twice.

The cost is not a slow feature. It is a cascade. A killed function never writes its terminal status, so the `runs` row stays `generating` and the `agent_tasks` row stays `executing`. The chat route caps a workspace at three concurrent tasks, counting exactly those statuses, so three stranded turns pinned a workspace at its ceiling and every subsequent message returned 429. Nothing cleared them without a database edit.

Two further gaps surfaced alongside it. A graphic has **no text at all** — `content_outputs.content` is the literal string `'INFOGRAPHIC_FORMAT'`, so there is nothing to post beside the picture. And the chat feed and the content library disagreed about whether anything was generating, because one reads a client-side stream and the other asks the server.

The reaper shipped and is live, so the workspace lockout is contained. It is a backstop, not the fix — it releases stranded work fifteen minutes late, every time.

### Key Decisions

- KD1. **Vercel cron queue, not Trigger.dev.** The pattern is already in this repo — `ai-video-queue` drains a queue whose rows are `runs`/`ai_video_generations`, claims atomically, and is watched by machinery that already exists. Adding a second execution system for one render is cost without capability. (session-settled: user-directed — chosen over Trigger.dev: no new service, credential, or operational surface.)
- KD2. **Chat says "queued", and moves on.** The turn does not wait. (session-settled: user-directed — chosen over holding the turn open so it still feels synchronous: holding the turn is the 300s ceiling this plan exists to escape.)
- KD3. **A failed graphic surfaces in the feed AND in chat.** A retryable failed card where the operator is already looking, plus a message in the conversation that asked for it. (session-settled: user-directed — chosen over feed-only or chat-only: feed-only misses an operator who moved on, chat-only misses one who closed the thread.)
- KD4. **No verification of the rendered text.** The model draws its own lettering and may misspell it; nothing checks. (session-settled: user-directed — chosen over a legibility check with fallback to the composed-text layer: looks over the guarantee, with the risk stated.)
- KD5. **The caption lives beside the format sentinel, never replacing it.** `content_outputs.content === 'INFOGRAPHIC_FORMAT'` is read by `gate.ts` to classify the row and rejected by `resolveArticleBody` so the edit-text path cannot overwrite a graphic's format signal with prose.

### Actors

- A1. **Operator** — asks for a graphic in workspace chat and expects to be told, truthfully, what is happening.
- A2. **Chat agent** — enqueues and reports; never claims a graphic exists that does not.
- A3. **Queue worker** — the cron that claims a pending graphic, renders it, and reports the outcome.
- A4. **Feed surfaces** — the chat-scoped feed and the content library, which must agree.

### Key Flows

```mermaid
flowchart TB
  R[A1 asks for a graphic] --> GEN[Copy pass: structure + CAPTION]
  GEN --> ROW[content_outputs row lands: copy, caption, no image]
  ROW --> Q[Run marked awaiting-image]
  Q --> SAY[A2: 'Queued — it'll appear in your feed'. Turn ends]
  Q --> CRON[A3 cron tick]
  CRON --> CLAIM{CAS claim succeeds?}
  CLAIM -->|no, another tick has it| SKIP[Skip — never render twice]
  CLAIM -->|yes| RENDER[Render via the model ladder]
  RENDER -->|ok| ATTACH[Attach image, complete the run]
  RENDER -->|failed, attempts left| REQ[Requeue]
  RENDER -->|failed, attempts exhausted| FAIL[Fail the run + refund]
  ATTACH --> FEED[A4 shows the finished card]
  FAIL --> CARD[A4 shows a failed card with reason + retry]
  FAIL --> MSG[A2 posts the failure into the originating conversation]
```

- F1. **A graphic completes.** Operator asks → copy and caption land immediately as a row → chat says queued → worker renders → the image attaches and the feed updates. Covered by R1, R2, R3, R6, R9.
- F2. **A graphic fails.** As F1 until the render, which fails past its attempt budget → the run fails, credits are refunded, a retryable failed card appears, and the conversation is told. Covered by R4, R5, R7, R8.
- F3. **Two ticks overlap.** A cron tick starts while a previous one is still rendering the same run → the CAS claim fails → the second tick skips it. Covered by R10.

### Requirements

**Queueing and rendering**

- R1. The copy pass produces the graphic's structure and its caption together, and the `content_outputs` row is written before any image exists.
- R2. The chat turn ends without waiting for the render.
- R3. A cron worker claims pending graphic work, renders it, attaches the image, and marks the run complete.
- R4. A render that fails is retried up to a bounded number of attempts, then fails the run with its reason recorded.
- R5. Credits charged for a graphic that never renders are refunded.

**Telling the operator the truth**

- R6. Chat states the graphic is queued and will appear in the feed, and never describes it as finished.
- R7. A failed graphic appears in the feed as a failed card carrying its reason and a retry action.
- R8. A failed graphic also posts a message into the conversation that requested it.
- R9. Every graphic carries a social caption, visible with the piece.

**Correctness under concurrency**

- R10. Two workers must never render the same run. A claim is atomic.
- R11. Retrying a failed graphic produces exactly one new render and charges at most one new credit.

**One source of truth for in-flight state**

- R12. The chat-scoped feed and the content library both derive in-flight state from the server, and agree.
- R13. The chat feed shows only its own conversation's work; a generation started elsewhere in the workspace does not appear in it.

### Acceptance Examples

- AE1. **Covers R2, R6.** Given an operator asks for a graphic, when the turn ends, then it ends in seconds with wording that says queued, and the feed shows a placeholder.
- AE2. **Covers R1, R9.** Given a graphic is requested, when the row is written, then it already carries its caption, before any image exists.
- AE3. **Covers R3.** Given a pending graphic, when the cron runs, then the image attaches and the run completes.
- AE4. **Covers R10.** Given two cron ticks overlap on one pending run, when both attempt to claim, then exactly one renders.
- AE5. **Covers R4, R5, R7, R8.** Given every render attempt fails, when attempts are exhausted, then the run fails, credits are refunded, the feed shows a retryable failed card, and the conversation carries one message.
- AE6. **Covers R11.** Given a failed graphic is retried, when the retry runs, then exactly one new render occurs.
- AE7. **Covers R12.** Given a render is in flight and the operator reloads the page, then both the chat feed and the library still show it.
- AE8. **Covers R13.** Given a graphic is generating in conversation A, when the operator opens conversation B, then B's feed does not show it, and the library does.

### Scope Boundaries

#### Deferred for later

- Verifying the rendered lettering (KD4). If misspellings prove common, the fallback path to composed text still exists in git history.
- Moving other long renders (video, audio) onto the same queue. They have their own machinery.
- Notifying an operator who has left the workspace entirely — in-app surfaces only.

#### Outside this work

- The stranded-work reaper. Already shipped; it stays as the backstop for causes this queue cannot cover, such as a deploy mid-render.
- The graphic's visual design. Settled in the ENG-176 round-3 work.
- `/dashboard/ai-images`. A manual tool with its own model picker, deliberately untouched.

### Dependencies / Assumptions

- **The infographic `content_outputs` row can be written before its image exists.** Today `generateInfographicImage` runs at `src/lib/automation/pipeline.ts:494`, *before* the insert, so the image is a precondition of the row. This plan inverts that. If some consumer requires `infographic_image` to be populated at insert time, U1 is blocked — this is the plan's load-bearing assumption and U1 tests it first.
- The carousel path is already shaped correctly: `renderNativeGraphicForRun` runs at `src/lib/automation/orchestrator.ts:322` *after* the run is `completed`, and is explicitly non-fatal. It is still in-request, which is what changes.
- Vercel cron jobs only run on production deployments. Nothing in U2 is testable on a preview; plan for a production smoke.

---

## Planning Contract

**Product Contract preservation:** Product Contract unchanged — this plan bootstraps it from ENG-179 and the round-3 evidence.

### Key Technical Decisions

- KTD1. **The `runs` row is the queue.** No new table. `ai-video-queue` establishes the pattern and `/active-runs`, `useInFlightRunWatcher` and the reaper already read `runs.status`. A new queue table would need all three taught about it.
- KTD2. **The claim is a conditional UPDATE, and that is the whole concurrency design.** `submit-google-fallback.ts:42-47` is the shape to copy: `update({status: next}).eq('id', row.id).eq('status', expected).select('id').maybeSingle()`, and a null result means another worker won — skip, do not render. Two ticks rendering one run is a double charge, so this is the single most important line in the plan.
- KTD3. **A new in-flight status for "row exists, image pending".** `runs.status` today is `completed | generating | failed | draft`. The worker needs to distinguish "content landed, image outstanding" from "the whole turn is still running", or the reaper cannot tell a queued graphic from a stranded turn and will kill it at fifteen minutes. Verify the column is free-form text with no CHECK constraint before assuming a new value inserts; `runs` had no CHECK constraints as of 2026-07-26 but confirm rather than trust.
- KTD4. **The reaper must learn the new status.** It currently sweeps `generating` past fifteen minutes. A queued graphic legitimately sits pending for minutes, so either the new status is excluded from the sweep or it gets its own, longer window. Getting this wrong reaps live work — the failure direction the reaper's own doc comment calls out as the expensive one.
- KTD5. **Caption generation joins the existing copy pass, not a new model call.** The carousel already asks for `caption` in the same structured response (`src/lib/automation/pipeline.ts:563`, parsed at `:599` with a 2,200-char clamp). Mirroring it costs nothing per graphic; a second call would double latency on the one path this plan is trying to shorten.
- KTD6. **`/active-runs` gains `conversation_id`, and the chat feed filters on it.** Do not widen the chat feed to workspace scope — ENG-117 R5 scoped it deliberately, because a generation in chat A used to paint a placeholder into chat B and suppress B's empty state. Filtering restores one source of truth without reintroducing that leak.
- KTD7. **Failure messaging is posted by the worker, not the agent.** The turn is long over by then. `runs.conversation_id` already exists, so the worker can insert an `agent_messages` row into the right thread — the same table the loop writes to.

### High-Level Technical Design

The status machine the worker and the reaper share. Getting these transitions wrong is how work is double-rendered or reaped alive.

```mermaid
stateDiagram-v2
  [*] --> generating: turn starts
  generating --> awaiting_image: copy + caption persisted, row written
  awaiting_image --> rendering: CAS claim wins
  awaiting_image --> awaiting_image: CAS claim loses (another worker has it)
  rendering --> completed: image attached
  rendering --> awaiting_image: attempt failed, budget remains
  rendering --> failed: attempts exhausted, refund + notify
  generating --> failed: reaper, past 15 min
  rendering --> failed: reaper, past its own longer window
```

`awaiting_image` is deliberately **not** swept by the reaper's fifteen-minute rule: a graphic can legitimately sit there waiting for the next cron tick. `rendering` is swept, on a window sized to the render's worst case, because a worker killed mid-render leaves exactly that state.

### Assumptions

- Graphic credits are deducted in the same place as other pipeline formats and can be refunded by run id. U3 verifies this before relying on it.
- One graphic per run. If a run can produce several images, the claim is per run and the worker renders them together.

### Risks & Dependencies

- **Double charge on a claim bug.** The whole mitigation is KTD2, tested adversarially in U2.
- **Reaping live work.** A queued graphic waiting for a tick must not look stranded (KTD4). Failure direction matters: reaping late costs minutes, reaping early destroys work the operator is waiting for.
- **A caption is written but never shown.** The row carries it and the feed ignores it — a silent half-fix. U4's test asserts the rendered surface, not just the stored value.
- **Cron-only testability.** U2 cannot be exercised on a preview deployment. Budget for a production smoke and use `vercel crons run` to trigger on demand rather than waiting for a tick.

---

## Implementation Units

### U1. The content row lands before the image

- **Goal:** A graphic's copy, caption and row exist immediately; the image is outstanding.
- **Requirements:** R1, R9 (row half); KTD3, KTD5
- **Dependencies:** none
- **Files:** `src/lib/automation/pipeline.ts`, `src/lib/content/infographic-image.ts`, `__tests__/lib/content/infographic-image.test.ts`
- **Approach:** Split `generateInfographicImage` so the copy/caption half runs inline and the render half is callable by the worker. Insert the `content_outputs` row without `infographic_image`, and mark the run `awaiting_image`. `content` stays the `'INFOGRAPHIC_FORMAT'` sentinel (KD5). The carousel path needs the same split at `orchestrator.ts:322`, which is easier — it already runs after completion.
- **Execution note:** Test-first, and the FIRST test is the load-bearing assumption: a `content_outputs` row with no `infographic_image` can be inserted and read back. If that fails, stop — the plan's premise is wrong.
- **Test scenarios:**
  - A graphic run inserts a row with no image and does not throw.
  - The row's `content` is still exactly `'INFOGRAPHIC_FORMAT'`.
  - Covers AE2. The caption is present on the row before any render.
  - The run lands in `awaiting_image`, not `completed` and not `generating`.
  - A non-graphic format is byte-identical to today — no new status, no deferred render.
- **Verification:** A graphic request writes a complete row with caption and no image, and nothing downstream throws on the absent image.

### U2. The worker claims, renders, and attaches

- **Goal:** A pending graphic renders exactly once and completes.
- **Requirements:** R3, R4, R10; KTD1, KTD2, KTD3
- **Dependencies:** U1
- **Files:** `src/app/api/cron/graphics-queue/route.ts` (new), `src/lib/content/graphics-queue.ts` (new), `vercel.json`, `src/lib/content/__tests__/graphics-queue.test.ts` (new)
- **Approach:** Mirror `ai-video-queue`: cron authenticates on `CRON_SECRET` with the `!cronSecret` arm, selects `awaiting_image` runs oldest-first, and claims each with the CAS from `submit-google-fallback.ts:42-47`. On success attach the image and complete; on failure return it to `awaiting_image` with an incremented attempt count until the budget is spent. Bound how many runs one tick claims so a backlog cannot exceed `maxDuration`.
- **Execution note:** Test-first on the claim. Write the losing-claim case before the winning one — a claim that always succeeds passes every happy-path test and double-charges in production.
- **Patterns to follow:** `src/app/api/cron/ai-video-queue/route.ts` (cron shape, auth, `maxDuration`), `src/lib/ai/submit-google-fallback.ts:42-47` (the CAS claim and the `if (!claimed) continue` guard).
- **Test scenarios:**
  - Covers AE3. A pending run renders, the image attaches, and the run completes.
  - Covers AE4. A claim against a run whose status already moved returns null and the worker skips it — no render, no charge.
  - A failed attempt returns the run to `awaiting_image` with its attempt count incremented.
  - Attempts exhausted moves the run to `failed` with the reason recorded.
  - A tick with more pending runs than its per-tick bound claims only up to the bound and leaves the rest.
  - An empty queue returns promptly and touches nothing.
  - The cron refuses an unauthenticated request, and refuses when `CRON_SECRET` is unset.
- **Verification:** Two concurrent ticks over one pending run produce exactly one render; a run whose renders all fail ends `failed` with its reason.

### U3. Credits survive the move off the request

- **Goal:** A graphic that never renders does not stay charged, and a retry does not double-charge.
- **Requirements:** R5, R11
- **Dependencies:** U2
- **Files:** `src/lib/content/graphics-queue.ts`, `src/lib/credits/` (site to confirm), tests alongside
- **Approach:** First establish where a graphic's credits are deducted today and whether that point still fires when the render is deferred. Then make the worker's terminal-failure path refund by run id, mirroring `refundVideoCredits`. A retry re-enters the queue as new work with its own attempt budget and its own single charge.
- **Execution note:** Read before writing. The deduction site is an assumption in this plan, not a finding — confirm it, and if graphics are charged somewhere unexpected, surface that before building on it.
- **Patterns to follow:** the deduct-then-refund pairing in `src/lib/ai/submit-google-fallback.ts:82-85`; `refundAvatarCredits` for the refund shape.
- **Test scenarios:**
  - A run that exhausts its attempts refunds exactly the amount charged.
  - A run that succeeds on a later attempt is charged once, not once per attempt.
  - Covers AE6. A retry of a failed graphic charges once more, and only once.
  - A refund on an already-refunded run is a no-op rather than a credit.
- **Verification:** Charge and refund balance across success, exhausted-failure and retry.

### U4. Every graphic carries a visible caption

- **Goal:** The caption exists on the row and is shown with the piece.
- **Requirements:** R9; KD5, KTD5
- **Dependencies:** U1
- **Files:** `src/lib/automation/pipeline.ts`, `src/components/workspace/ContentFeedItem.tsx`, `src/components/workspace/ContentDetailPanel.tsx`, tests alongside
- **Approach:** Add `caption` to the graphic copy pass's structured response and clamp it as the carousel does. Store it on the `infographic_image` jsonb — beside the sentinel, never replacing `content`. Render it under the image in the feed card and the detail panel.
- **Patterns to follow:** the carousel's caption field and clamp at `src/lib/automation/pipeline.ts:563` and `:599`.
- **Test scenarios:**
  - A generated graphic's row carries a non-empty caption.
  - The caption is clamped to the platform budget rather than stored unbounded.
  - `content` is still the sentinel — `resolveArticleBody` still returns null for the row, so the edit-text path still refuses it.
  - The publish gate still classifies the row correctly with a caption present.
  - The feed card and the detail panel both render the caption.
  - A legacy graphic row with no caption renders without error.
- **Verification:** A new graphic shows a usable caption in both surfaces; an old one degrades quietly.

### U5. Chat says queued, and never claims more

- **Goal:** The turn ends promptly and truthfully.
- **Requirements:** R2, R6; KD2
- **Dependencies:** U1
- **Files:** `src/lib/agent/agent-tools.ts`, `src/lib/agent/workspace-context.ts`, `__tests__/lib/agent/` (new or existing agent-tools suite)
- **Approach:** The pipeline tool result reports the graphic as queued and returns; the prompt gains a graphics-honesty rule mirroring the existing VIDEO HONESTY block, which exists because the agent previously reported storyboards as finished videos. Return a structured `queued: true` rather than relying on prose — the ENG-176 round-2 lesson was that a model compresses a two-part result into the shape it knows.
- **Test scenarios:**
  - A graphic request returns a queued result without waiting on a render.
  - The result carries a machine-readable queued marker, not only prose.
  - The prompt carries an explicit instruction not to describe a queued graphic as created.
  - A text format's result shape is unchanged.
- **Verification:** Requesting a graphic ends the turn in seconds with wording that promises the feed, not a finished piece.

### U6. A failed graphic is visible in the feed and in the thread

- **Goal:** The operator finds out, wherever they are.
- **Requirements:** R7, R8; KD3, KTD7
- **Dependencies:** U2, U3
- **Files:** `src/lib/content/graphics-queue.ts`, `src/components/workspace/ContentFeed.tsx`, `src/components/workspace/ContentFeedItem.tsx`, tests alongside
- **Approach:** On terminal failure the worker inserts one `agent_messages` row into `runs.conversation_id` and the feed renders the failed run as a card with its reason and a retry. Retry re-enqueues through U2's path so U3's charge rules hold.
- **Test scenarios:**
  - Covers AE5. Terminal failure produces exactly one chat message in the originating conversation.
  - A run with no `conversation_id` (the automation path) fails without a chat message and without throwing.
  - The feed renders a failed graphic with its reason and a retry control.
  - Retry moves the run back into the queue exactly once, even when clicked twice.
  - Several failures in one batch do not produce a message per slide.
- **Verification:** A forced failure yields one retryable card and one chat message; retry produces one new render.

### U7. The chat feed reads the server, scoped to its conversation

- **Goal:** Both surfaces agree, and neither guesses.
- **Requirements:** R12, R13; KTD6
- **Dependencies:** U1
- **Files:** `src/app/api/agent/[workspaceId]/active-runs/route.ts`, `src/components/workspace/ContentFeed.tsx`, `src/components/workspace/__tests__/`
- **Approach:** Add `conversation_id` to the active-runs response and let the chat-scoped feed poll and filter on it, instead of deriving in-flight state from `pendingGeneration`. Keep the in-flight status set honest — `generating` plus the new `awaiting_image`/`rendering` states, never `draft`, which is a storyboard parked awaiting a human.
- **Execution note:** Do not remove the conversation scope to make this easier. ENG-117 R5 added it because a generation in one chat painted a placeholder into another and suppressed its empty state.
- **Test scenarios:**
  - Covers AE7. A render in flight shows in both surfaces, and survives a simulated reload with no stream.
  - Covers AE8. A run in another conversation appears in the library and not in this chat's feed.
  - A completed or failed run is not counted as in flight.
  - A `draft` run is not counted as in flight.
  - A failed poll leaves the last known count rather than clearing the placeholder.
- **Verification:** The two surfaces never disagree, and a reload mid-render still shows the work.

---

## Verification Contract

| Gate | Command | Applies to | Done signal |
| --- | --- | --- | --- |
| Unit and integration tests | `npm run test:run` | all units | Full suite green; no worse than the recorded baseline |
| Focused suite while iterating | `npx vitest run <path>` | per unit | The unit's own scenarios pass |
| Type check | `npx tsc --noEmit` | all units | No new errors beyond the recorded baseline |
| Production build | Vercel preview deploy | U4, U5, U6, U7 | Build succeeds |
| Cron behaviour | `vercel crons run /api/cron/graphics-queue` | U2 | **Production only** — Vercel crons do not run on previews |
| Live smoke | Request a graphic in `xyz-2` | all | Turn ends in seconds; the graphic lands with a caption; nothing strands |

Record the `tsc --noEmit` and `npm run test:run` baselines on `origin/main` before starting — this repo has shipped plans where a pre-existing failure was mistaken for a regression. GitHub Actions is billing-blocked; its red is expected and is not a gate.

No migration expected. Confirm `runs.status` has no CHECK constraint before writing a new status value (KTD3).

## Definition of Done

- R1-R13 implemented or explicitly deferred in writing.
- AE1-AE8 each have a passing test.
- **Two workers never render one run** — proven by a test where the claim loses, not only where it wins.
- A graphic that fails every attempt refunds its credits, and a retry charges exactly once more.
- Every new graphic carries a caption visible in the feed and the detail panel; `content` is still the sentinel and the edit-text path still refuses a graphic row.
- Chat never describes a queued graphic as created.
- The chat feed and the library agree on in-flight state, including after a reload, and a run in another conversation does not appear in this chat's feed.
- The reaper does not sweep a legitimately queued graphic.
- `npm run test:run` and `npx tsc --noEmit` are no worse than the recorded baseline; Vercel builds.
- Abandoned approaches are removed from the diff — no dead render paths, unused statuses, or commented-out queue code.

### Per unit

Each unit is done when its own test scenarios pass, its `Files` are the only files it touched, and the gates in the Verification Contract that name it are green.

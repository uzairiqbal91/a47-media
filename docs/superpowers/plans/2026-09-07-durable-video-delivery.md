# Durable Video Delivery Implementation Plan

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make DashScope/HappyHorse, BytePlus, and Kling video results durable in A47-controlled storage without the DashScope polling or video-reupload Vercel crons, while retaining immediate provider-URL playback.

**Architecture:** A Workflow DevKit workflow owns every DashScope generation before its provider task is submitted, then polls that one task and copies its completed video. BytePlus and Kling retain authenticated callbacks; their winning completion handler starts the same transfer workflow before recording the provider result as completed. ai_video_generations remains the durable ledger and its existing reupload_status compare-and-swap is the single-transfer guard.

**Tech Stack:** Next.js App Router, TypeScript, Supabase service client, Vercel Workflow DevKit, Vitest, Supabase Storage.

**Spec:** docs/superpowers/specs/2026-09-07-durable-video-delivery-design.md

## Global Constraints

- No browser-side copy and no user-facing “securing” state. A completed row remains immediately playable from provider_video_url; storage_path records the durable copy.
- Do not add a migration. Reuse status, provider_video_url, storage_path, and reupload_status (pending → uploading → completed/failed).
- Do not use src/lib/workflow/enqueue.ts for this path: its intentionally never-throwing contract could permit a provider task without a delivery owner. Delivery starts must be awaited at the handoff point.
- Preserve existing provider-specific generation failure, moderation fallback, credit reconciliation, authorization, and queue-draining behaviour. This plan changes completion ownership, not charges or provider selection.
- A timeout, network error, 5xx, 429, or DashScope unknown response is indeterminate. Retry or alert; do not fail/refund merely because the worker could not observe a provider.
- Keep existing server-side URL allowlisting and content-type/size checks. Object keys stay deterministic: {publisherId}/{generationId}.mp4.
- Cancellation/deletion is a lost claim: no workflow may resurrect the row, create a feed row, or issue a second refund.
- Do not change Gemini, the BytePlus/Kling polling safety nets, or unrelated queue crons.

---

## Task 1: Add a testable delivery ledger and explicit launch contract

**Files:**

- Create: src/lib/ai/video-delivery.ts
- Create: src/lib/ai/__tests__/video-delivery.test.ts
- Modify: src/lib/storage/handle-video-completion.ts

**Step 1: Write the failing tests.**

Create an in-memory Supabase query-builder fixture. Test that:

1. recordProviderVideoReady rejects a non-allowlisted URL, finalizes only the claimed row, and invokes refundVideoCredits once.
2. A valid URL updates only a downloading row to completed with provider/video URLs, reupload_status pending, and completion metadata. A lost compare-and-swap returns already_claimed with no refund.
3. claimVideoTransfer accepts only completed + pending rows and changes them to uploading. A duplicate workflow receives not_claimed and cannot download bytes.
4. completeVideoTransfer writes the permanent URL/path/provider and completed transfer state only while the worker still owns uploading. Deletion/cancellation is a no-op and returns an orphan key for cleanup.
5. failVideoTransfer changes a still-owned row to failed + reupload failed, logs a bounded diagnostic, and calls refundVideoCredits once. A duplicate failure loses its compare-and-swap.

**Step 2: Run the test and confirm it fails.**

Run: npm run test:run -- src/lib/ai/__tests__/video-delivery.test.ts

Expected: the ledger functions do not exist.

**Step 3: Implement the shared ledger.**

In src/lib/ai/video-delivery.ts, define narrow row/result types and export recordProviderVideoReady, claimVideoTransfer, completeVideoTransfer, and failVideoTransfer. Retain compare-and-swap conditions in every mutation and return typed normal-race outcomes rather than throwing.

Use isAllowedVideoUrl before every server-side provider URL write/fetch. Refactor handle-video-completion into a compatibility wrapper around recordProviderVideoReady so existing callers can migrate incrementally. It must not launch a workflow itself; callers need an explicit, awaited launch point.

**Step 4: Run the focused test.**

Run: npm run test:run -- src/lib/ai/__tests__/video-delivery.test.ts

Expected: ledger-state, compare-and-swap, and one-refund tests pass.

**Step 5: Commit.**

    git add src/lib/ai/video-delivery.ts src/lib/ai/__tests__/video-delivery.test.ts src/lib/storage/handle-video-completion.ts
    git commit -m "feat: add durable video delivery ledger"

## Task 2: Build the durable Workflow DevKit video owner

**Files:**

- Create: src/workflows/video-delivery.ts
- Create: src/workflows/__tests__/video-delivery.test.ts
- Modify: src/lib/ai/video-delivery.ts
- Modify: src/lib/storage/upload-video.ts only if it needs a typed machine-readable transient/terminal outcome; do not duplicate its security checks.

**Step 1: Write failing workflow tests.**

Mock the provider adapter, storage helper, Supabase service client, refundVideoCredits, reportOpsAlert, and sleep boundary. Cover:

1. A dashscope run waits for a submitted external_task_id, then polls only that row no faster than every 15 seconds. Unknown and transport errors sleep/retry, never fail/refund.
2. A completed DashScope result is validated, immediately recorded as playable, claimed once, uploaded once, and finalized with a permanent path.
3. A transfer run started by BytePlus/Kling waits for the handler’s downloading → completed write, then claims/copies it. Duplicate workflow starts do no second upload.
4. Retriable fetch/provider 5xx/429/storage failures use capped exponential delays. A DashScope expired URL re-queries pollWanJob while its task remains queryable.
5. A conclusively invalid URL, invalid media response, or unavailable source finalizes once, refunds once, and produces a deduplicated ops alert.
6. Cancellation/deletion exits quietly and cleans only a known deterministic orphan object.

**Step 2: Run and confirm failure.**

Run: npm run test:run -- src/workflows/__tests__/video-delivery.test.ts

Expected: videoDeliveryWorkflow does not exist.

**Step 3: Implement the workflow.**

In src/workflows/video-delivery.ts, add a strict Zod input of generationId UUID plus mode dashscope or transfer. The use-workflow function only orchestrates serializable IDs/outcomes and sleep calls. Named use-step functions own database access, pollWanJob, downloadAndUploadVideo, refunds, feed synchronization, and alert reporting.

DashScope mode waits for the normal submit path to persist a task ID and then polls that one task. Preserve established terminal provider behaviour: getDashScopeUserMessage, reconcileGenerationFailure, moderation fallback, and queue drain. Do not transplant the deleted cron’s global 30-minute stale reaper. Continue through DashScope’s documented task/result window; an indeterminate expiry becomes a deduplicated ops alert, not a silent refund.

Both modes use Task 1’s ledger functions. Classify known invalid/unrecoverable media/source errors as terminal; retry network, 429, 5xx, temporary storage failures, and DashScope URL refreshes with capped exponential delays through the provider-retention window. On conclusive delivery loss, call failVideoTransfer and reportOpsAlert with kind video_delivery_failure, generation-ID dedupe key, provider, task ID, and sanitized error class.

Add startVideoDeliveryWorkflow(input), a bounded awaited call to start(videoDeliveryWorkflow, [input]). Unlike the generic enqueue helper, it must return a failed handoff to the caller so the caller can avoid creating an unowned provider result. Duplicate starts remain safe because database claims, not run IDs, are authoritative.

**Step 4: Run focused tests.**

Run: npm run test:run -- src/workflows/__tests__/video-delivery.test.ts src/lib/ai/__tests__/video-delivery.test.ts

Expected: polling, retry, terminal failure, cancellation, and duplicate-run tests pass.

**Step 5: Commit.**

    git add src/workflows/video-delivery.ts src/workflows/__tests__/video-delivery.test.ts src/lib/ai/video-delivery.ts src/lib/storage/upload-video.ts
    git commit -m "feat: add durable video delivery workflow"

## Task 3: Hand every provider completion to the workflow safely

**Files:**

- Modify: src/app/api/ai-videos/route.ts
- Modify: src/lib/ai/drain-pending-jobs.ts
- Modify: src/app/api/ai-videos/[id]/route.ts
- Modify: src/app/api/webhook/byteplus-video/route.ts
- Create: src/app/api/webhook/byteplus-video/__tests__/route.test.ts
- Modify: src/app/api/webhook/kling-video/route.ts
- Modify: src/app/api/webhook/kling-video/__tests__/route.test.ts
- Modify: src/app/api/cron/poll-byteplus/route.ts
- Modify: src/app/api/cron/poll-kling/route.ts
- Modify: src/app/api/ai-videos/route.test.ts
- Modify: src/lib/ai/__tests__/drain-pending-jobs.test.ts

**Step 1: Write failing handoff tests.**

Extend direct DashScope and queued-drain tests to prove this order:

1. Persist/claim the A47 generation.
2. Start and await its dashscope workflow.
3. Only then call submitWanJob.
4. Write the returned external task ID.

A failed workflow launch must prevent submitWanJob. The direct request terminally fails/refunds its unsubmitted row; the queue drain returns its unsubmitted row to pending for its normal queue retry.

Add BytePlus/Kling webhook tests, plus success-path assertions in both polling safety nets and GET /api/ai-videos/[id]. They prove a successful handler wins processing → downloading, starts and awaits transfer mode, then writes the immediate provider URL/completed state and settles provider usage once. A launch failure restores only that handler’s downloading claim to processing and uses the existing retryable webhook/poll path. Duplicate callback/poll races must not produce a second effective copy, reconciliation, or refund.

**Step 2: Run and confirm failure.**

    npm run test:run -- src/app/api/ai-videos/route.test.ts src/lib/ai/__tests__/drain-pending-jobs.test.ts src/app/api/webhook/byteplus-video/__tests__/route.test.ts src/app/api/webhook/kling-video/__tests__/route.test.ts src/app/api/ai-videos/route.get.test.ts

Expected: routes currently submit/complete without an awaited workflow handoff.

**Step 3: Wire production paths.**

In both DashScope submit branches, start dashscope mode after the row exists/has been claimed but before submitWanJob. The workflow then waits for external_task_id, guaranteeing it owns the lifecycle even if the request ends immediately after task-ID persistence. Preserve direct-submission and queue failure semantics as tested.

For successful BytePlus/Kling callbacks, their poll routes, and the authenticated single-generation GET fallback, retain provider parsing and processing → downloading claim. Start transfer mode before recordProviderVideoReady. If launch fails, revert only downloading → processing, return the existing retryable path, and do not advertise completion without a delivery owner.

Keep provider usage reconciliation after the completion compare-and-swap winner only. Retain existing queue-drain calls, signed webhook validation, provider failure/refund behaviour, and the BytePlus/Kling polling crons. Do not change Gemini.

**Step 4: Run regression tests.**

Run the Step 2 command, then:

    npm run test:run -- src/lib/ai/__tests__/seedance-reconcile.test.ts src/lib/ai/__tests__/seedance-2-5-reconcile.test.ts src/lib/ai/__tests__/kling-reconcile.test.ts

Expected: all handoff and money-settlement tests pass with one effective delivery owner per row.

**Step 5: Commit.**

    git add src/app/api/ai-videos/route.ts src/lib/ai/drain-pending-jobs.ts 'src/app/api/ai-videos/[id]/route.ts' src/app/api/webhook/byteplus-video/route.ts src/app/api/webhook/byteplus-video/__tests__/route.test.ts src/app/api/webhook/kling-video/route.ts src/app/api/webhook/kling-video/__tests__/route.test.ts src/app/api/cron/poll-byteplus/route.ts src/app/api/cron/poll-kling/route.ts src/app/api/ai-videos/route.test.ts src/lib/ai/__tests__/drain-pending-jobs.test.ts
    git commit -m "feat: hand video completions to durable delivery"

## Task 4: Retire the two replaced cron paths and prove the UI contract

**Files:**

- Delete: src/app/api/cron/poll-dashscope/route.ts
- Delete: src/app/api/cron/ai-video-reupload/route.ts
- Modify: vercel.json
- Create: src/app/api/cron/__tests__/video-delivery-schedules.test.ts
- Modify: scripts/drive-preview-crons.ts only if comments specifically promise to drive either retired route.
- Modify: src/components/ai-videos/useReuploadStatus.ts only if needed to keep internal frame-readiness polling correct.
- Modify: src/components/ai-videos/AiVideoStudio.results.test.tsx

**Step 1: Write failing schedule/UI tests.**

Create src/app/api/cron/__tests__/video-delivery-schedules.test.ts to parse vercel.json and assert it no longer schedules poll-dashscope or ai-video-reupload while retaining poll-byteplus, poll-kling, and unrelated queue schedules.

Extend src/components/ai-videos/AiVideoStudio.results.test.tsx so a completed row with playable provider URL and reupload_status pending renders/plays as completed with no “securing”, “uploading”, or transfer-progress copy. A permanent row must render identically.

**Step 2: Run and confirm schedule assertions fail.**

Run the selected test files. Expected: both retired cron entries are still present.

**Step 3: Remove only the replaced schedulers.**

Delete the two route files and exactly their Vercel entries. Do not remove BytePlus/Kling polling or any queue cron. Update preview-cron comments only enough to avoid promising locally driven video delivery. Keep the reupload-status hook UI-silent.

**Step 4: Run UI/config checks.**

Run the schedule and affected AI-video component tests. Expected: no retired schedule and no visible delivery-progress state.

**Step 5: Commit.**

    git add vercel.json scripts/drive-preview-crons.ts src/components/ai-videos
    git rm src/app/api/cron/poll-dashscope/route.ts src/app/api/cron/ai-video-reupload/route.ts
    git commit -m "chore: retire video delivery crons"

## Task 5: Verify the complete lifecycle and operational safety

**Files:**

- Modify: src/workflows/__tests__/video-delivery.test.ts
- Modify: src/lib/ai/__tests__/video-delivery.test.ts
- Modify: docs/superpowers/specs/2026-09-07-durable-video-delivery-design.md only if implementation exposes an intentional, approved contract change.

**Step 1: Add end-to-end seam tests.**

Use a shared fake generation ledger to test:

1. HappyHorse: workflow accepted → provider task submitted → completed result → immediate provider URL → one permanent object, with no retired cron route.
2. BytePlus/Kling: duplicate webhook plus polling race → one completion write, storage object, and usage reconciliation.
3. Copy failure: retry then success remains completed/permanent; conclusively terminal failure becomes failed, creates one alert, and refunds exact credit_cost once.
4. Gemini remains direct-to-storage and starts no video workflow.
5. Cancellation/deletion during transfer never resurrects/refunds and only cleans a known orphan.

**Step 2: Prove the tests guard the critical invariants.**

Run the focused suite; temporarily remove a compare-and-swap predicate or pre-submit launch, observe the matching test fail, then restore it.

**Step 3: Run verification.**

    npm run test:run -- src/lib/ai/__tests__/video-delivery.test.ts src/workflows/__tests__/video-delivery.test.ts src/lib/ai/__tests__/drain-pending-jobs.test.ts src/app/api/ai-videos/route.test.ts src/app/api/ai-videos/route.get.test.ts src/app/api/webhook/byteplus-video/__tests__/route.test.ts src/app/api/webhook/kling-video/__tests__/route.test.ts
    npm run docs:check
    git diff --check

Run npm run build after focused tests are green if required build credentials are available. If a secret/service blocks it, record the exact command and blocker rather than claiming a clean build.

**Step 4: Inspect the production diff.**

Confirm no changes to prompts, billing calculations, Gemini, unrelated crons, or user-visible transfer copy. Confirm every delivery refund flows only through refundVideoCredits after a terminal compare-and-swap winner.

**Step 5: Commit verification-only changes if any.**

    git add src/workflows/__tests__/video-delivery.test.ts src/lib/ai/__tests__/video-delivery.test.ts docs/superpowers/specs/2026-09-07-durable-video-delivery-design.md
    git commit -m "test: verify durable video delivery lifecycle"

Do not include the temporary docs/superpowers plan/spec artifacts in the feature PR; remove them before the PR is ready unless moved to a durable engineering record.

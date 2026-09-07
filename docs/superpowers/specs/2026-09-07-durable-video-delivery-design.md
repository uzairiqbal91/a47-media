# Durable Video Delivery Design

## Goal

Make every completed AI video durable without relying on Vercel cron jobs. A
provider URL remains available for immediate playback, while a Workflow DevKit
workflow transfers the bytes to A47-controlled storage, retries safe transient
failures, and refunds only when permanent delivery is definitively impossible.

## User experience

There is no new "securing" or "uploading" UI state. When the provider makes a
playable URL available, the existing gallery and preview continue to show the
video as completed. The background transfer is internal.

If the transfer reaches a definitive terminal failure, the generation changes
to failed and receives its existing generation-specific, idempotent credit
refund. This is deliberately not an automatic re-generation: a second render
can have different output and spend a second provider charge.

## Scope

In scope:

- Replace the DashScope global status-polling cron with one durable workflow per
  DashScope generation.
- Replace the reupload cron with immediate durable transfer workflows.
- Preserve BytePlus and Kling provider webhooks as their completion signals.
- Leave Gemini's direct-to-storage completion path unchanged.
- Retire the two replaced cron routes and their Vercel schedules after the new
  paths have end-to-end coverage.

Out of scope:

- Changing model prompts, pricing, provider selection, or gallery design.
- Configuring Alibaba EventBridge; the approved design uses durable polling for
  DashScope rather than a new Alibaba Cloud integration.
- Removing unrelated submission/queue crons.

## Architecture

```text
DashScope (HappyHorse / Wan)
  submit task
    -> start video-delivery workflow(generationId)
    -> workflow polls the provider every >=15s
    -> provider-ready URL
    -> workflow copies to A47 storage
    -> permanent asset

BytePlus / Kling
  provider webhook
    -> start video-transfer workflow(generationId)
    -> workflow copies to A47 storage
    -> permanent asset

Gemini
  existing direct permanent upload
```

Workflows read the generation row by ID rather than carrying provider URLs or
media bytes in their input. The row is the durable ledger and retains the
provider task ID, short-lived URL, storage path, and transfer state.

The existing `reupload_status` column remains an internal storage-delivery
state (`pending`, `uploading`, `completed`, `failed`) so this migration does
not need a new user-facing generation status. `status='completed'` continues
to mean that the user can play the provider URL; a non-null `storage_path`
means A47 owns the durable copy.

## State and idempotency

1. Provider completion writes the short-lived provider URL and creates a
   transfer candidate.
2. Exactly one workflow claims the candidate with a compare-and-swap transition
   from `pending` to `uploading`.
3. The workflow downloads only allowlisted provider URLs, verifies video
   content type and size, and uploads to the deterministic
   `{publisherId}/{generationId}.mp4` storage path.
4. It atomically records the permanent URL, storage path/provider, and
   `reupload_status='completed'`.
5. Duplicate provider callbacks, browser polls, and duplicate workflow starts
   are harmless: only the winning database claim transfers bytes.

Each workflow launch is awaited and failure to launch is handled by the calling
completion path. Workflow input is only the generation ID. A workflow never
uses a service identity as user authorization; provider webhooks and internal
workflow steps operate only on a generation already created by an authorized
submission path.

## Failure policy

- Retry network failures, provider 5xx/429 responses, and storage failures
  inside the workflow with bounded exponential backoff.
- For DashScope, keep polling through its documented task window. A completed
  task provides a result URL for 24 hours; the workflow transfers immediately
  when it receives one.
- On an expired/unavailable result, re-query DashScope while its task is still
  queryable. Do not treat ambiguous provider or transport state as a failure.
- Only after the result is conclusively unrecoverable marks the generation
  failed and calls `refundVideoCredits` once. That helper's database guard is
  the only refund idempotency mechanism.
- Record structured failure context and alert operations for terminal delivery
  loss; do not silently leave a completed generation pointing at a dead URL.

## Provider adapters

`pollWanJob` remains the DashScope adapter but is called by the workflow, not
by `/api/cron/poll-dashscope`. BytePlus and Kling webhook handlers retain their
signature verification and provider-specific status parsing; once they have a
successful URL, they hand off to the common transfer-workflow launcher.

The provider URL allowlist and content-type/size validation remain centralized
in the existing storage download/upload helpers. No browser-side transfer is
introduced.

## Operations and development

The Workflow DevKit already runs with `npm run dev`, so local and preview
generation does not need a preview cron driver to preserve videos. Operators
can inspect workflow runs and the persisted transfer state. The old cron
drivers are removed from normal operation rather than retained as an implicit
recovery mechanism.

## Acceptance criteria

- A HappyHorse/Wan generation completes and persists to A47 storage with no
  call to `/api/cron/poll-dashscope` or `/api/cron/ai-video-reupload`.
- BytePlus and Kling webhook completions persist to A47 storage with no
  reupload cron.
- The gallery preview remains immediate and has no new delivery-progress copy.
- Duplicate completion notifications and duplicate workflow runs result in one
  durable storage object and no duplicate refund.
- A terminal, unrecoverable transfer changes the row to failed and refunds the
  exact video credits once.
- Gemini behaviour remains unchanged.

---
title: "BytePlus GPU Scheduling Bottleneck vs Local Queue"
category: performance-issues
tags: [byteplus, concurrent-limit, gpu-scheduling, queue-system, provider-concurrency, attempt-clock, serverless-state]
module: AI Video Generation
symptom: "A 60-video BytePlus run completed 1-2 videos at a time over 11 minutes instead of ~50 at once, and the local queue looked like the culprit"
root_cause: "A provider's advertised concurrent limit is an acceptance queue, not parallel capacity. BytePlus accepts 50 submissions but runs them through far fewer GPU workers, so completions trickle as slots free up."
date_solved: 2026-03-18
severity: medium
supersedes:
  - byteplus-stress-test-gpu-scheduling-bottleneck.md
  - stress-test-600-videos-timing-instrumentation.md
---

# BytePlus GPU Scheduling Bottleneck vs Local Queue

## Problem

A 60-video BytePlus run (one API account, 720p 10s clips) was expected to finish roughly 50 videos
at once, because the account's documented limit is 50 concurrent tasks. Instead completions arrived
1-2 at a time and spread over about 11 minutes. The obvious suspect was our own queue.

## Root cause

**The 50-concurrent limit is an acceptance queue, not 50 parallel GPUs.** BytePlus will *accept* up
to 50 tasks at once, then feed them through a much smaller pool of GPU workers, returning
`succeeded` callbacks as slots free. The completion spread was provider scheduling, not our queue.

Our queue's real contribution was small and separate: a race between concurrent serverless functions
counting active jobs briefly pushed the count over the limit, delaying the last handful of
submissions by a minute or two.

## How to tell "us" from "them"

The four-step diagnosis that settled it, in order. It generalises to any async external provider.

1. **DB timing** — compare submission timestamps against completion timestamps. All 60 rows were
   submitted within 18 seconds; completions spread over ~670 seconds, never more than 4 in any
   15-second window.
2. **Task ID forensics** — BytePlus task IDs embed their submission time (`cgt-YYYYMMDDHHMMSS-xxxxx`),
   which shows when the *provider* received the job, not when we sent it. The first 50 landed within
   8 seconds; only the last 10 carried our queue delay.
3. **Callback cadence** — read the provider's own callback timing. `succeeded` callbacks arrived 1-2
   at a time, and the run's logs put our handler's turnaround at 3-5 seconds each. The handler is
   `src/app/api/webhook/byteplus-video/route.ts:117`.
4. **Parallelism spot-check** — find two completions that start at the same second and confirm both
   finish promptly. If they do, our side is parallel.

**The rule: if submissions are parallel but completions are serial, the bottleneck is external.**

## What still holds in the code

### The completion path claims a row once, then completes immediately

Webhook and poll share one compare-and-swap claim, `processing → downloading`, so only one handler
can act on a completion; the loser's `WHERE` clause misses and `.maybeSingle()` returns null
(`src/app/api/webhook/byteplus-video/route.ts:119-128`). The row is then marked complete against the
provider's CDN URL straight away, with reupload to storage deferred to a background cron
(`src/app/api/webhook/byteplus-video/route.ts:6`). The claim is the idempotency guard; the download
is no longer on the completion path.

### `processing_started_at` is the attempt clock, not the row clock

Every submit path stamps `processing_started_at` when it moves a row into `processing`: the drain
(`src/lib/ai/drain-pending-jobs.ts:173`), the direct submit paths
(`src/app/api/ai-videos/route.ts:888`, `src/app/api/ai-videos/route.ts:940`), and the Google fallback
(`src/lib/ai/submit-google-fallback.ts:42`).

Recovery passes must age work from that stamp, never from `created_at`:

- `src/app/api/ai-videos/route.ts:88` — "age THIS ATTEMPT from `processing_started_at`, never the
  row's `created_at`", with the filter itself at `src/app/api/ai-videos/route.ts:95-98`.
- `src/lib/ai/drain-pending-jobs.ts:56-65` — the stuck-job recovery predicate ages from
  `processing_started_at` and only falls back to `created_at` for rows that never had an attempt.
- `src/app/api/cron/poll-dashscope/route.ts:150-160` — the same rule in the DashScope stale sweep.

**Why it matters:** a job that re-routes to another provider or retries keeps the `created_at` of its
first attempt, so it is *born stale*. A recovery pass measuring from `created_at` would fail and
refund a render that started thirty seconds ago and is still running — destroying a clip we paid
for. The stamp is the only honest measure of how long the current attempt has been in flight, and it
is load-bearing in three separate recovery paths.

### `MAX_GLOBAL_CONCURRENT_JOBS` now bounds specific providers, not everything

The drain used to count active rows across all providers against one ceiling. Each provider now
counts only its own active rows against its own cap
(`src/lib/ai/provider-concurrency.ts:49-56`): BytePlus and DashScope each get the
`MAX_GLOBAL_CONCURRENT_JOBS` ceiling, Kling gets its package limit, and Google returns `null`
because it is synchronous and never queues. The drain computes remaining slots per provider
(`src/lib/ai/drain-pending-jobs.ts:106-111`) and the submit route gates admission on the same cap
(`src/app/api/ai-videos/route.ts:576-579`). The env var's name still says "global"; its scope no
longer is (`src/lib/ai/provider-concurrency.ts:13`).

### The Serverless State Rule

**Never hold cross-request state in memory (`Map`, `Set`, module globals) in a serverless runtime.**
Each invocation is a fresh process; two functions counting the same thing will disagree. Options, in
order of preference:

- Encode the state in the identifier itself.
- Use the database as the source of truth — as the active-job count does, querying rows rather than
  maintaining a counter (`src/lib/ai/provider-concurrency.ts:62-80`).
- Use Redis as a cache, never as the sole source.

The count query fails closed: a null return means callers refuse admission rather than admit into an
unknown state (`src/lib/ai/provider-concurrency.ts:58-61`, honoured at
`src/app/api/ai-videos/route.ts:570-579`).

## Prevention

- Read an advertised concurrency number as "how many we will accept", never "how many run at once".
  Before sizing anything against it, measure completions per unit time.
- Run the four-step diagnosis before changing our queue. Three of the four steps use data the
  provider already gives you.
- Any new recovery, reaper, or timeout sweep over `ai_video_generations` ages the current attempt
  from `processing_started_at`. Treat a `created_at` cutoff on an in-flight row as a bug.
- New providers add a case to `getProviderConcurrencyCap`; do not reintroduce a shared counter.

## Historical note

The completion figures above come from a March 2026 run made while preparing for a 600-video
hackathon load. That event has passed. The numbers are kept only as the evidence behind the
acceptance-queue finding — they are not capacity targets, and the test harness that produced them
has been removed from the repository.

## Related documentation

- [BytePlus Queue Buffer & Concurrent Limit Management](../integration-issues/byteplus-queue-buffer-concurrent-limit-management.md) — queue system design
- [BytePlus Key Rotation & Multi-Account Scaling](../integration-issues/byteplus-key-rotation-multi-account-scaling.md) — per-account slot splitting
- [BytePlus Webhook/Polling CAS Idempotency](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — the claim guard in detail
- [Immediate CDN Video Serve with Background Reupload](./ai-video-immediate-cdn-serve-background-reupload.md) — why completion no longer waits on the download
- [BytePlus OmniHuman 429 Client Timeout Mismatch](../integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md) — timeout orphaning
- [AI Video API Concurrency & Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — per-user limits

---
title: "A budget checked between awaits bounds when work starts, not how long the call that follows can run"
date: "2026-07-29"
category: "conventions"
module: "src/lib/content/body-images.ts, src/lib/social/wordpress/wordpress-client.ts, src/lib/ai/generate-graphic-image.ts, src/lib/content/source-image.ts"
problem_type: "convention"
component: "background_job"
severity: "high"
applies_when:
  - "adding a TOTAL_BUDGET_MS-style deadline and checking it (outOfTime(), Date.now() >= deadline) immediately before an awaited call, inside best-effort work that runs after the main request/pipeline result is already committed"
  - "the awaited call is a wrapper around another async function (a generator, an HTTP client, a fetch) that has its own default internal timeout when no explicit timeout/budget parameter is passed"
  - "reviewing a PR that adds or copies a deadline+check pattern from an existing sibling (e.g. CASCADE_TOTAL_BUDGET_MS) without verifying every hop the sibling calls into is itself short-bounded"
  - "a serverless route has its own maxDuration and a loop inside it can retry across multiple sub-calls (e.g. REST publish falling back to XML-RPC), risking a fresh per-call budget on each attempt instead of one shared deadline"
  - "writing a test for a budget/deadline guard using a mocked clock around an instantly-resolving stub — verify it can actually observe an overrun, not just a skip-late-starts branch"
  - "a retry ladder or fan-out whose loop is deadline-gated but whose fallback leg re-enters the same expensive work after the loop breaks, and whose start gate has no minimum-remaining-time floor"
tags:
  - "deadline-budget"
  - "abortsignal-timeout"
  - "body-images"
  - "wordpress-rehost"
  - "generate-graphic-image"
  - "vercel-max-duration"
  - "pr-479"
  - "test-vacuity"
---

# A wall-clock budget bounds when work STARTS unless you thread it into the call

## Context

Two of this repo's best-effort passes run inside a serverless invocation that is already committed to
something else, and both were given a wall-clock budget during the review of PR #479 (merged to `main`).

- **In-body images** (`src/lib/content/body-images.ts`) run *after* a pipeline run has been flipped to
  `completed`, in the same invocation. A story can carry up to 7 in-body images —
  `MAX_IMAGES_PER_STORY = 8` (`body-images.ts:51`) is the total *including the hero*
  (`targetImageCount`, `body-images.ts:74-79`) — each one an AI render.
- **WordPress rehosting** (`src/lib/social/wordpress/wordpress-client.ts`) downloads each in-body image
  and re-uploads it into the client's live media library, inside the publish route.

Both budgets were written the same way: compute a deadline, check the clock at the top of each unit of
work, stop starting new work once it is spent. Both cited the same model — the hero cascade's
`CASCADE_TOTAL_BUDGET_MS = 25_000` in `src/lib/content/source-image.ts:41`, whose loop is exactly
`if (Date.now() >= deadline) break` (`source-image.ts:163-168`).

Neither bounded anything. The same defect was made twice, in two files, one review round apart, by the
same author — the second time *after* fixing the first. That is why this is written as a convention
rather than a bug report.

## Guidance

**A deadline checked between `await`s bounds when work starts, not how long it runs. If the callee
applies its own timeout, the caller's budget is advisory. Pass the remaining budget INTO the call.**

Wrong — the shape that looks correct and bounds nothing:

```ts
if (plan.kind === 'ai' && outOfTime()) return null
const bytes = (await renderHeroImageBytes(plan.prompt)).bytes
```

Right — `body-images.ts:371-384`:

```ts
const remainingMs = deadline - Date.now()
if (plan.kind === 'ai' && remainingMs < MIN_AI_RENDER_MS) {
  console.warn(`[Body Images] run ${runId}: budget spent (${remainingMs}ms left), skipping AI render …`)
  return null
}
const bytes = plan.kind === 'source'
  ? await cropSourceBufferToHero(plan.buffer)
  : (await renderHeroImageBytes(plan.prompt, remainingMs)).bytes
```

Three properties make this real, and all three are load-bearing:

1. **The budget is a parameter of the callee, not just a guard in the caller.**
   `renderHeroImageBytes` grew an optional `budgetMs` (`src/lib/content/hero-image.ts:42-59`) that it
   forwards to `generateGraphicImage`; `uploadWordPressMedia` and `uploadWordPressMediaWithXmlRpc`
   grew an optional `timeoutMs` (`wordpress-client.ts:434`, `:485`), and so did `fetchImageForRehost`
   (`wordpress-client.ts:597`). Each defaults to the old constant, so pre-existing call sites — the
   featured-image path — keep their original behaviour.

2. **A skip floor, not a `> 0` check.** `MIN_AI_RENDER_MS = 20_000` (`body-images.ts:61-65`) and
   `MIN_REHOST_IMAGE_MS = 10_000` (`wordpress-client.ts:585-586`). The reason is in the source
   comment: *"A generator handed a near-zero budget fails the way a provider outage does, so the log
   would blame the vendor for our own budget decision."* A budget with no floor converts our own
   throttling into what reads as a third-party incident. (`generate-graphic-image.ts:103` carries the
   same idea one layer down, as `MIN_RUNG_MS = 20_000`.)

3. **One allowance per logical operation, not per call.** `rehostInBodyImages` takes an epoch-ms
   `deadline` parameter rather than computing its own (`wordpress-client.ts:641-650`), because
   `publishToWordPress` computes a single `rehostDeadline` and hands it to *both* the REST attempt and
   its XML-RPC fallback (`wordpress-client.ts:769-775`). Per-call, a REST publish that failed and fell
   back got a second full 120s. Even the best-effort alt-text POST nested inside
   `uploadWordPressMedia` is bounded by the caller's slice —
   `AbortSignal.timeout(Math.min(WORDPRESS_WRITE_TIMEOUT_MS, timeoutMs))` (`wordpress-client.ts:470`) —
   because it is part of the upload the caller already paid for.

**The sibling pattern is not a template you can copy by shape.** `CASCADE_TOTAL_BUDGET_MS` works in
`source-image.ts` only because every hop it makes is itself short-bounded:
`PAGE_FETCH_TIMEOUT_MS = 12_000` (`source-image.ts:31`), used as
`signal: AbortSignal.timeout(PAGE_FETCH_TIMEOUT_MS)` (`source-image.ts:118`), plus a download of
similar order. Its own comment sizes the overrun at "~24s worst case" per source — small against a
25s budget. Copying the deadline-and-check shape to a caller whose callee runs for 150s or 240s
reproduces the letters and loses the property.

## Why This Matters

The arithmetic, derived from the constants as they stand on `main`:

**Occurrence 1 — `body-images.ts`.** Budget `BODY_IMAGES_TOTAL_BUDGET_MS = 90_000`
(`body-images.ts:60`). `renderHeroImageBytes` with no `budgetMs` reaches `generateGraphicImage`, which
does `const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS` (`generate-graphic-image.ts:216`) with
`DEFAULT_BUDGET_MS = 150_000` (`generate-graphic-image.ts:100`). A render that passes the check at
89,999 ms therefore runs to **90s + 150s ≈ 240s** — nearly three times the budget, in a pass that
exists to be best-effort *after* the run is already `completed`. Renders run three at a time
(`RENDER_CONCURRENCY = 3`, `body-images.ts:53`), so several can clear the same last check.

The ladder's own `budgetMs` option-field docstring (`generate-graphic-image.ts:82-88`) records why 150s
is not conservative enough to ignore: measured 2026-07-26, GPT Image 2's default is 270s with two
retries, and both graphics tests "returned an image and were then killed mid-upload, stranding their
runs in `generating`."

**Occurrence 2 — `wordpress-client.ts`.** Budget `REHOST_TOTAL_BUDGET_MS = 120_000` (`:584`). Each
image is a download plus an upload, each independently `AbortSignal.timeout(WORDPRESS_MEDIA_TIMEOUT_MS)`
with `WORDPRESS_MEDIA_TIMEOUT_MS = 120_000` (`:16`) — 240s per image. The loop is sequential, so the
worst case is an image that starts at 119,999 ms and burns its full 240s: **120s + 240s ≈ 360s**.

360s is past the route's ceiling. `src/app/api/social/wordpress/publish/route.ts:19-22`:

```ts
// Headroom over the client's internal timeouts (image 30s + media 120s + post 60s +
// term lookups) so a slow WordPress host can't get the function killed mid-publish
// (which would strand an 'uploading' row). 300s is the repo-wide ceiling.
export const maxDuration = 300
```

So the budget that existed to keep rehosting inside `maxDuration` permitted the exact outcome
`maxDuration` was raised to prevent: the function killed mid-publish, leaving the
`try_claim_post_upload` CAS row stuck at `'uploading'`. And 300s is the ceiling — there is no larger
number to escape to.

Note the failure mode in both cases: nothing throws, nothing logs, and the budget *appears* to work in
every normal run. It only bites when a callee is slow, which is precisely the condition the budget was
added for.

**This family has now cost us four times, and the earlier fixes did not reach for this rule.** Twice in
the agent runtime and twice in PR #479. The agent-runtime pair were both handled with a *start-time*
gate — a since-deleted `PAID_TOOL_MIN_MS` registry that refused to begin a paid tool without enough
budget left. PR #429 added `watch_video` to it after a stranded credit charge from a late headless
start; PR #433's review then found the same gap for `research_topic`, and its fix commit says so in as
many words: *"register research_topic in PAID_TOOL_MIN_MS so the headless deadline gate won't start its
long, non-abortable cascade with too little budget (mirrors watch_video, #429)"*. Note the phrase
**non-abortable** — that commit already knew the tool could not be stopped once started, and still
reached only for a start-time gate.

That is the mechanism worth stating plainly: a start-time gate stops work beginning too close to the
deadline but does nothing once it is running, because the in-flight call is not tied to the run's
AbortSignal. PR #479 is the first time the propagation itself was fixed. The two are complementary, not
alternatives: a start-time floor decides *whether* to begin, a threaded budget decides *how long* it may
run. The agent runtime had **neither** when this was written, since the 2026-07-23 WorkflowAgent
cutover deleted the registry without a successor gate. As of ENG-335 (#604, 2026-08-18) the threaded
half exists for `research_topic` — `researchDeadlineMs()` derives an absolute deadline from the tool's
own registered timeout and passes it into the research pipeline — while `watch_video` still has neither.
See
[`docs/solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md).

## When to Apply

- **Any `deadline` / `budget` / `outOfTime()` guard in front of an `await`.** Ask what timeout the
  callee applies when you pass it nothing. If the answer is "its own default", the guard bounds
  scheduling, not duration.
- **Reviewing a budget added in a previous review round.** Both occurrences here were *fixes*, added by
  reviewers, and the second was written after the first had been diagnosed. A budget is a change like
  any other and gets the same scrutiny.
- **Copying a bounded loop from elsewhere in the repo.** Verify the new callee is bounded the way the
  original's was. `source-image.ts`'s 12s hops make its shape safe; a 150s hop does not.
- **Fan-out or fallback paths.** A retry, a provider fallback, or a second transport must share the
  first attempt's allowance — otherwise the budget multiplies by the number of attempts.
- **Any budget whose skip branch has no floor.** Sub-floor slices produce timeouts that read as vendor
  outages in the logs.
- **Best-effort work inside an invocation that has already done the important thing.** Its whole value
  proposition is that it degrades instead of costing you the write — which it cannot do if it can
  outlive the invocation.

## Examples

**Threading the remaining budget into both halves of a unit of work** — `wordpress-client.ts:693-712`:

```ts
for (const url of urls) {
  const remaining = deadline - Date.now()
  if (remaining < MIN_REHOST_IMAGE_MS) { skipped++; continue }
  const slice = Math.min(WORDPRESS_MEDIA_TIMEOUT_MS, remaining)
  const image = await fetchImageForRehost(url, slice)
  if (!image) continue
  // The download may itself have consumed the rest of the window.
  const uploadRemaining = deadline - Date.now()
  if (uploadRemaining < MIN_REHOST_IMAGE_MS) { skipped++; continue }
  hostedUrl = await upload(image, Math.min(WORDPRESS_MEDIA_TIMEOUT_MS, uploadRemaining))
}
```

The re-read after the download is the part that is easy to drop: a 110s download leaves 10s, and an
upload handed a stale `slice` is a fresh 120s.

**A test that can actually see an overrun.** The first budget test advanced a mocked clock inside an
instantly-resolving download, so it could only ever observe skip-late-starts — the very behaviour that
was already correct — and would have stayed green with the bug in place. A cross-model reviewer called
it vacuous. The replacement spies on `AbortSignal.timeout` so the *download's* bound is observable, and
asserts it tightens as the budget drains
(`src/lib/social/wordpress/wordpress-rehost.test.ts:209-258`):

```ts
const realTimeout = AbortSignal.timeout.bind(AbortSignal)
const signalTimeouts: number[] = []
vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
  signalTimeouts.push(ms)
  return realTimeout(ms)
})
…
expect(signalTimeouts.every((t) => t <= 120_000)).toBe(true)
expect(Math.min(...signalTimeouts)).toBeLessThan(120_000)
```

`<= 120_000` alone would pass against a hardcoded constant; `Math.min(...) < 120_000` is what proves
the value *shrinks with the budget*. The mocked fetch ignores the signal, so without the spy the
download half is unobservable and the "threads the budget in" claim covers only the upload. Proven
non-vacuous by mutating `fetchImageForRehost(url, slice)` back to `fetchImageForRehost(url)` and
confirming the test goes red.

## A third occurrence, and the first that got property 1 right (ENG-335, 2026-08-18)

The widening ladder in `src/lib/ai/research-topic.ts` re-runs a search several times inside one tool
call and gates further verification on `budget.used < MAX_BATCH_BYTES && Date.now() < deadlineAt`.
Unlike the two cases above it **does** propagate: the callee receives the shared budget object and an
`AbortSignal.timeout` derived from the remaining time, and the byte cap is re-enforced per chunk inside
`verifySources`, so concurrency cannot break it. That is property 1, met.

Properties 2 and 3 were still missed, which is what makes this the sharper teaching case — the three do
not travel together:

- **No floor.** The gate is a bare `Date.now() < deadlineAt`, so a check passing with 1 ms left admits a
  full verify pass that is then handed a 1-second slice. Worse than wasted work: every candidate fails
  *pre-judge*, so no verdict is recorded, `outage` stays false, and the caller reports a definitive
  `no_survivors` (422) instead of a retryable outage (503). Our own starvation is returned to the
  operator as an editorial verdict about their topic.
- **The fallback leg is not gated at all.** After the deadline breaks the ladder, an unbounded probe
  search, a 30-second fallback provider call and a further verify pass all still run — roughly a minute
  of work past the point the budget said stop.

The lesson the earlier cases did not surface: **propagating the budget is necessary and not sufficient.**
A start gate with no floor converts a deadline into a wrong answer rather than a slow one, and a
fan-out path that re-enters the expensive work after the loop breaks is unbounded no matter how
carefully the loop itself was gated.

## Related

- [`docs/solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md)
  — the same family from the agent-tool angle, and the sharpest live instance of it: `watch_video`'s
  Gemini call still carries its own `timeout: 200_000` that no caller derives from a remaining budget
  (`src/lib/agent/watch-video.ts:155-164`). Its predecessor doc proposed *"wire each tool's own timeout
  to the run's AbortController"* as future hardening — that is the rule this doc establishes, and the
  agent runtime is where it remains unapplied.
- [`docs/solutions/best-practices/deduct-first-deadline-composition-and-refund-idempotency.md`](../best-practices/deduct-first-deadline-composition-and-refund-idempotency.md)
  — adjacent but distinct: there the defect is *composition* (per-leg deadlines whose sum exceeds
  `maxDuration`); here it is *propagation* (a checked budget never reaching the callee, so the callee's
  own default governs). Composition and propagation are the two ways a deadline stops being a bound.
- Source: PR #479, merged 2026-07-29. Prior related work: PR #429 (`watch_video` floor), PR #433
  (`research_topic` cascade cap + start gate), issue #368 (an unbounded awaited hero render exceeding a
  `maxDuration=120` cron — the same family before any budget mechanism existed).

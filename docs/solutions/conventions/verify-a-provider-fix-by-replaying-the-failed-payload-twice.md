---
title: "Verify a provider fix by replaying the failed payload twice, once unfixed"
date: 2026-08-20
category: conventions
module: process
problem_type: convention
component: testing_framework
severity: high
applies_when:
  - "a third-party provider rejected a request and you are about to claim the fix works"
  - "the failing payload is still stored on a row (options, params, a request blob)"
  - "vendor documentation and the provider's own error text disagree about a constraint's scope"
  - "a reviewer says a predicate is widened beyond the evidence that motivated it"
  - "an acceptance criterion asks for a production smoke test after deploy"
  - "the only authority on whether a request shape is legal is the service you are calling"
tags: [live-replay, live-control, provider-verification, evidence-quality, byteplus, eng-356]
---

# Verify a provider fix by replaying the failed payload twice, once unfixed

## Context

ENG-356: BytePlus rejected Seedance 2.5 video requests that pinned a first or last frame *and*
named an aspect ratio — `InvalidParameter.TaskTypeConstraint`. Nine live 9:16 generations failed,
credits deducted then refunded each time. PR #618 fixed it by submitting `adaptive` instead.

The available evidence was a vendor doc anchor and unit tests the author wrote. Both are weaker
than they look. The doc scoped the constraint to first-and-last-frame generation; review flagged
the fix's predicate as *widened beyond its evidence*, because it also caught first-frame-only
requests that had never been observed to fail. Nothing in the repo could settle that — the only
authority on which request shapes BytePlus refuses is BytePlus.

So the payload of the one recorded failure was replayed against the live API. Twice.

## Guidance

Nothing below is specific to video or to BytePlus.

### 1. Recover a real failure the system recorded in full

Do not synthesize a payload. Pull the row the failure is stored on, so the inputs are the ones a
real user actually sent. In this repo the row carries both halves you need — `options` (the exact
request parameters) and `error_message` (the provider's own rejection, truncated to 200 chars on
the way in at `src/app/api/ai-videos/route.ts:894`):

```
psql "$SUPABASE_DB_URL" -c "select options, error_message from ai_video_generations where id = '<failed-id>'"
```

If your system does not persist the failing payload, fix that first. This technique is only as
good as the record it replays.

### 2. Import the real shipped function — never a reimplementation

Import what the application actually calls, plus the config it reads, so you exercise merged code
and not a lookalike. Here that is `submitSeedance2Job` (`src/lib/ai/ai-video-providers.ts:151`)
and the model registry. A copy of the request body proves only that your copy works.

### 3. Run the live control FIRST

Send the **pre-fix** payload, raw, deliberately bypassing your fixed code so the old shape
actually goes over the wire. **It must fail today.**

If it succeeds, stop. The provider may have changed it, or the failure was never reproducible —
and either way your fix is unproven no matter how well the next step goes. This is the half
people skip, and skipping it turns the whole exercise into a demonstration that valid requests
are valid.

**On the name.** `CONCEPTS.md` calls this a **Live control** and deliberately retires "negative
control" as a synonym for **Mutation probe** — the two are different operations. A mutation probe
changes *your* source to prove one of *your* tests binds; a live control changes nothing and
proves the *external* failure still reproduces. Use the glossary's terms.

This repo already does the equivalent against infrastructure. A prior session pointed a
database-backed suite at a bad connection URL before trusting any of its passes, recording the
verdict as *"fails loud, so the suite genuinely touches Postgres"* (session history). Extending
the move to a vendor API is what this convention adds.

### 4. Run the fixed path, and poll it to a terminal state

Same inputs, through the imported function. It must be accepted **and then finish**. A 200 on
submit is not a result; an accepted-then-failed job is not a pass. This repo has been bitten
squarely by the difference — a scheduled run once reported success in 1.8 seconds while every
feed inside it silently failed (session history; the trap has its own ticket, ENG-355).

### 5. Measure the artifact — do not eyeball it

If the fix claims something about the *result* rather than about acceptance, verify that claim
with a tool that reports numbers.

Here the claim was that `adaptive` makes the output inherit the first frame's ratio rather than
letting the provider choose. That is an assertion about pixel dimensions, so `ffprobe` answers it
and a glance at a thumbnail does not. Output `720x1280`, source frame `941x1672` — both 9:16.

The instinct generalises, and this repo reaches for it constantly in other forms: row counts
rather than a run's status field, a measured cache size rather than a colleague's "done", a
diffed schema rather than "the migration exists". The recurring phrasing is *"'exists' ≠
'matches'"* and *"deployed ≠ live"* (session history).

### 6. Commit the script — do not delete it

**This is the repo's convention, and it is the opposite of what "throwaway script" instincts
suggest.** A dozen or so live-verification harnesses already live in `scripts/`, most named for
their ticket, each opening with a docblock saying why it exists and how to run it — among them
`scripts/eng270-replay-rejections.ts` (a replay harness), `scripts/eng276-verify-live.ts` (a
post-merge smoke check) and `scripts/check-tool-schemas-against-provider.ts` (a live provider
probe). They parse `.env.local` themselves at runtime rather than embedding credentials, and none
is wired into `package.json` or a workflow — deliberately, because they cost real money and need a
live key. `check-tool-schemas-against-provider.ts` states the reason in its own docblock: "It
makes real API calls and needs a live key, which is why it is not in CI. Costs a few cents per
run.""

PR #618 did not follow this. Its seven committed files are all under `src/`; the replay script
was deleted, so **this document is the only surviving record of the method** and the experiment
would have to be rebuilt from scratch to run again.

## Why This Matters

### It is nearly free, because it bypasses billing

Calling the provider client directly skips the application's charge entirely. Verified: the
`deduct_credits` RPC is invoked in the API route (`src/app/api/ai-videos/route.ts:628`), and
`src/lib/ai/ai-video-providers.ts` contains no credit, deduct or refund call at all. So a replay
costs provider-side pennies and **zero user credits** — far cheaper than a real dashboard
generation, and it cannot corrupt a publisher's balance.

Check this before you rely on it. If the charge sits inside the client you would import, the run
spends someone's money and this reasoning does not apply.

### The live control is the essential half

A passing run B, alone, is compatible with "the bug never existed", "the provider already fixed
it", and "the fix works". Run A eliminates the first two. It is one extra request.

### The provider's error string beat the vendor documentation

The rejection read, in full:

> The parameter ratio specified in the request is not valid. For **first-frame or
> first-last-frame** generation, the output ratio follows the first-frame image.

The ticket and the PR had both scoped the constraint to first-and-last-frame generation, citing a
vendor doc anchor named for that case. The error named the wider rule outright — so
first-frame-only (ordinary image-to-video) is constrained too, the fix's "widened" predicate was
correct, and narrowing it to the observed failure would have left a whole request shape broken.

**A service's refusal describes its contract more precisely than its documentation does**, and it
is generated by the same code that enforces it. This repo has hit the pattern before from the
other direction: a plan's proposed validation mechanism was found to enforce nothing once it was
run against the actually-installed libraries, and the plan was rewritten to be *"grounded in
proven behavior, not the ticket's guess"* (session history).

### It pulls a post-deploy check before the merge

ENG-356's acceptance criteria ended with *"After deployment, smoke-test one 9:16 first+last-frame
generation in production."* The replay satisfied that against the real provider **before** merge.
A verification step that only runs after you ship is a verification step that cannot stop you
shipping.

### Limitations — state these when you cite a replay as evidence

- **One run is one sample.** Providers can be non-deterministic, load-dependent, rate-limited or
  regionally inconsistent. Acceptance now is not acceptance next month.
- **It proves acceptance, not correctness under load.** Nothing about concurrency, retries, the
  webhook leg, or account caps.
- **Everything it bypasses to stay cheap is also everything it fails to verify** — auth,
  reference/SSRF validation, the credit deduct-and-refund pair, the row insert, the
  webhook-or-poll claim, the download and storage leg. It verifies **the provider contract**, not
  the end-to-end user flow. The unit guards at each layer are still required.
- **It writes to a third party.** Real account, real spend, real quota, real side effects in the
  vendor's system. Treat it as a production action, because it is one.

## When to Apply

**Apply it when:**

- A fix changes the *shape* of a request and only the external service can say whether the new
  shape is legal.
- Your evidence is a vendor doc plus tests you wrote, and the doc's scope is load-bearing in the
  argument.
- A stored row already holds the exact failing payload and rejection — setup is then nearly free.
- Review is deadlocked on how wide a predicate should be, with no internal tiebreaker.
- The real verification is written as a post-deploy smoke test. Pull it forward.

**Do not apply it when:**

- **It would charge a user.** Find where the billing call sits first.
- **The endpoint mutates state you cannot undo** — publishing, sending, ordering, transferring,
  deleting. A generation task is recoverable noise; a post to a client's live social account is
  not, and the six publish surfaces in this repo all fall on the wrong side of that line.
- **The endpoint is non-idempotent in a way that compounds** — increments a counter, consumes a
  one-shot token, double-books.
- **A faithful sandbox exists.** Prefer it. This technique is for providers with no sandbox, or
  whose sandbox does not enforce the same validation as production — which is precisely what
  makes a sandbox untrustworthy for contract questions.
- **The question is about your own code.** If the disagreement is over what your route persists
  or which layer normalises a value, a unit test answers it faster and for free.

One process caveat inherited from a prior incident: if the replay involves reverting your own fix
to produce the pre-fix payload, **commit first**. A stash-and-restore cycle during mutation
testing once silently reverted two real fixes, and only a preview build caught it (session
history).

## Examples

**The stored row — the whole experiment's input.** (`4093ba92-…` below is the
`ai_video_generations` row UUID, not a commit.)

```
4093ba92-…|seedance-2-5|failed|Failed to submit: Seedance 2.0 submit failed: 400 {"error":{"code":"InvalidParameter.TaskT|9:16|
[ { "url": "…/uploads/1787138324857.png", "role": "first_frame", "type": "image" },
  { "url": "…/uploads/1787138330588.png", "role": "last_frame",  "type": "image" } ]
```

**Run A — the live control:**

```
A. PRE-FIX payload (ratio 9:16)  → HTTP 400
   {"error":{"code":"InvalidParameter.TaskTypeConstraint","message":"The parameter ratio
   specified in the request is not valid. For first-frame or first-last-frame generation,
   the output ratio follows the first-frame image.
```

**Run B — the fixed path:**

```
B. FIXED path (resolver rewrites to adaptive) → ACCEPTED, task cgt-20260820174500-7x4dh
   poll 18: succeeded
```

**The measurement, not the eyeball:**

```
output video      → 720,1280     (9:16)
source first frame → 941,1672    (9:16)
```

**Shape of the script.** Reconstructed — PR #618 deleted rather than committed it, contrary to
the convention in step 6, so **no such file exists in the repo**. A compliant version would sit in
`scripts/` under the ticket-named pattern, and invoke the way the existing harnesses do — plain
`npx tsx`, with the script reading `.env.local` itself rather than relying on a `--env-file` flag:

```
npx tsx scripts/<ticket>-<purpose>.ts
```

1. Read the failed row's `options` and `error_message` from the database.
2. Run A: a raw `fetch` reproducing the pre-fix body, straight at the provider endpoint.
3. Run B: the same inputs through the imported shipped submit function.
4. Poll the returned task id to a terminal state.
5. Download the artifact and `ffprobe` it against the source input.

**Where the evidence ended up.** The live rejection text is quoted verbatim in the docblock above
`hasStrictFrameReference` (`src/lib/ai/ai-video-models.ts:1227-1238`), at the point the rule is
enforced — so the next reader inherits the finding without rerunning the experiment. That is the
minimum bar when the script itself is not committed.

## Related

- [`a-provider-constraint-declared-per-layer-is-a-different-constraint-per-layer.md`](a-provider-constraint-declared-per-layer-is-a-different-constraint-per-layer.md)
  — the *code* defect from the same PR. It proves its guards offline by mutation-testing; this
  doc is how the provider contract itself was proved. The two are the offline and live halves of
  the same PR's evidence.
- [`../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md`](../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md)
  — the closest prior art: its Prevention #1 ships `scripts/check-tool-schemas-against-provider.ts`,
  a live provider probe that posts each schema and exits non-zero on refusal. It has **no live
  control** — it proves the current schemas are accepted, not that a previously-refused one still
  is refused. Worth adding one.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md)
  — the offline sibling: a **Mutation probe** proves your guard binds, a **Live control** proves
  the failure it guards against is real.
- `scripts/eng270-replay-rejections.ts`, `scripts/eng276-verify-live.ts` — the committed-harness
  convention step 6 refers to.
- ENG-356 · PR #618.

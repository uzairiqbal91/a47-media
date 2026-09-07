---
title: "Passing a sibling actor's input field bills a run that crawls nothing — `apify/instagram-scraper` has no `username`, only `directUrls`"
date: "2026-09-08"
category: "integration-issues"
module: "src/lib/ingest/instagram-account-posts.ts, src/lib/ingest/apify.ts, src/lib/ingest/social-post-media.ts, src/lib/clip-reel/fetch-instagram-clip.ts, src/lib/editorial/morning-pack-loader.ts"
problem_type: "integration_issue"
component: "service_object"
symptoms:
  - "Every watched Instagram account came back with zero recent posts every morning, so the daily card read as though the client's competitors simply never post"
  - "Apify accepted the run, found nothing to crawl, returned an empty dataset and BILLED it — unattended, once per watched account per morning"
  - "The unit test passed and asserted the bug: it mocked `runActorBounded`, so the input assertion checked the author's belief about the actor, never the vendor's contract"
  - "Both other call sites of the SAME actor were already correct — `buildActorInput()` in `src/lib/ingest/apify.ts` and `src/lib/ingest/social-post-media.ts:154` pass `directUrls` — and `normalizeInstagramProfileUrl` is exported from apify.ts for exactly this"
  - "Second defect in the same file: the parser stamped the QUERIED handle as the post owner, but asking for one account returns collabs and reposts owned by others"
root_cause: "wrong_api"
resolution_type: "code_fix"
severity: "high"
related_components:
  - "background_job"
  - "testing_framework"
  - "src/lib/editorial/morning-pack-loader.ts"
  - "src/lib/clip-reel/fetch-instagram-clip.ts (recordApifyCost, CostSink)"
tags: [apify, instagram, actor-input-contract, silent-failure, mocked-vendor-contract, billed-empty-run, sibling-call-site, eng-558]
---

# One provider, two Instagram actors: passing the sibling's input field ships a feature that is dead and still billing

## Problem

ENG-558 shipped `listRecentPostsForAccount` driving the Apify actor `apify/instagram-scraper` with a `username` array — the input field of a *different* actor, `apify/instagram-reel-scraper`. Per this session's conclusion, Apify accepts the run, has nothing to crawl, bills it, and returns an empty dataset, so the whole watched-accounts feature was inert in the unattended morning run while still spending money. Fixed and merged as PR #831; the merge is in the current history and the shipped file now passes `directUrls`.

## Symptoms

**There is no error.** Nothing throws, nothing 500s, no alert fires, no log line reads red. That is the entire difficulty of this bug class.

- The morning card renders normally and simply carries no watched-account leads. To the client it reads as "my competitors did not post anything" — a quiet world, not a broken feature.
- `listRecentPostsForAccount` is written to swallow every failure by design (`src/lib/ingest/instagram-account-posts.ts:241-247` returns `[]` on any throw, and the header at lines 38-42 says so explicitly: "One account's outage must not cost the morning its other accounts"). A dead input field produces the same empty array as a private account or a dead handle, so the deliberate resilience is exactly what hides the defect.
- The run *succeeds*. `run.status === 'SUCCEEDED'` with a real `datasetId`, so the `status !== 'SUCCEEDED'` warn at line 228 never fires, and `run.indeterminate` is never true, so the ops alert at line 211 never fires either.
- The spend is real and correctly recorded. `recordApifyCost(sink, run, 'instagram_account_posts')` (line 204) runs *before* the rows are judged, precisely because "a run that produced nothing usable still billed". So the ledger accrues charges for runs that returned nothing, and the ledger is right — it is the feature that is wrong.
- Blast radius per morning: `MAX_WATCHED_ACCOUNTS = 5` accounts (`src/lib/editorial/morning-pack.ts:70`), one Apify run each, each capped at `ACCOUNT_POSTS_MAX_CHARGE_USD = 0.15` (`src/lib/ingest/instagram-account-posts.ts:72`), per workspace, every morning. **$0.15 is the `maxChargeUsd` ceiling passed to the runner, not the observed charge** — the comparable measured figure in the repo is $0.0056 for three reels by handle (`src/lib/clip-reel/fetch-instagram-clip.ts:13`) — but the charge for a run that crawls nothing is non-zero and recurring, and nobody is watching. The morning job is dispatched by a per-minute cron (`vercel.json`, `/api/cron/editorial-morning`) that matches each workspace's local `morning_time`, which defaults to `08:30` (`src/lib/editorial/types.ts:1001`).

## What Didn't Work

Every signal a normal pre-merge gate produces was green, and each was green for a *structural* reason, not by luck.

**1. The unit test passed — and asserted the bug.** The pre-fix `__tests__/lib/ingest/instagram-account-posts.test.ts` mocked the entire Apify module:

```ts
vi.mock('@/lib/ingest/apify', () => ({
  isApifyConfigured: vi.fn(() => true),
  runActorBounded: vi.fn(),
  fetchDatasetItems: vi.fn(),
}))
```

and then checked the input against the author's own belief:

```ts
it('normalises the handle the actor is given', async () => {
  await listRecentPostsForAccount({ handle: '@A47News/', limit: 3 })
  expect(vi.mocked(runActorBounded).mock.calls[0][1]).toMatchObject({ username: ['a47news'] })
})
```

When the vendor client is a `vi.fn()`, the input shape is **unfalsifiable**: the only thing on the other side of the call is the assertion itself. The test and the code were written from the same wrong premise in the same sitting, so they agreed. A green test here carried no information about the vendor at all — it confirmed that the code did what the author meant, which was never in doubt. Worse, the test was *named* "asks the POSTS actor for a username, not the reel actor for footage", so it reads like the mistake was considered and ruled out, when it was considered and made.

**2. `tsc` could not help, and this is by design.** `runActorBounded` takes an untyped bag:

```ts
export async function runActorBounded(
  actorId: string,
  input: Record<string, unknown>,
  options: { timeoutSecs: number; waitMs: number; maxChargeUsd?: number },
): Promise<BoundedRunResult>
```
`src/lib/ingest/apify.ts:297-301`

`Record<string, unknown>` accepts `{ username: [...] }` and `{ directUrls: [...] }` identically — and it must, because one function fronts several actors with genuinely different schemas. There is no type in this repo that knows `apify/instagram-scraper` from `apify/instagram-reel-scraper`. The typechecker is not weak here; it simply has no vendor schema to check against.

**3. A green full suite proved the wrong thing.** `npm run test:run` exercises the parser, the cost recording, the indeterminate escalation, the limit clamp, the no-media-URL guarantee — every branch *downstream* of the vendor call. All of those are correct and remain correct today. None of them touch the one line that decides whether the vendor does any work.

**4. A green build says nothing.** The defect is a string key in an object literal typed `Record<string, unknown>`. There is no build-time surface for it.

**5. No integration test hits live Apify**, so nothing in CI could have observed a `SUCCEEDED` run with a zero-row dataset and asked why.

**6. The live probes that *were* run went to the other input shape.** (session history) One day earlier, the ENG-73 work (PRs #824–#828) refused to trust the docs on Apify actor behaviour and ran live probes against this same seam — recording measured facts about latency, per-call cost, and a TikTok actor that refuses a spending cap below $0.50. But **every live check in that session was against a single post or reel URL**; nothing fed an *account handle* to an actor. The account/handle-shaped path — the one whose input turned out to be wrong — was the one shape never smoked. Two related notes from the same window: `APIFY_TOKEN` was verified present in production, so a dead feature was never an env-var problem; and a hand-scoped test run over `src/lib/agent src/lib/ai src/lib/ingest` declared 2,439 tests green while missing 233 test files, which CI then caught — unit tests over `src/lib/ingest` are not evidence that an ingest path works.

## Solution

**Before** (`src/lib/ingest/instagram-account-posts.ts`, pre-PR #831):

```ts
const run = await runActorBounded(
  ACCOUNT_POSTS_ACTOR,             // 'apify/instagram-scraper'
  {
    username: [handle],            // ← the REEL scraper's field. This actor has no `username`.
    resultsType: 'posts',
    resultsLimit: limit,
    addParentData: false,
  },
  { timeoutSecs: ACCOUNT_POSTS_TIMEOUT_SECS, waitMs: ACCOUNT_POSTS_WAIT_MS, maxChargeUsd: ACCOUNT_POSTS_MAX_CHARGE_USD },
)
```

**After** (`src/lib/ingest/instagram-account-posts.ts:181-201`, shipped in PR #831):

```ts
const run = await runActorBounded(
  ACCOUNT_POSTS_ACTOR,
  {
    // `directUrls`, NOT `username` — see the file header. This actor has no username input.
    directUrls: [normalizeInstagramProfileUrl(handle)],
    resultsType: 'posts',
    resultsLimit: limit,
    // Today's chatter, not the account's greatest hits. Both are the actor's own filters, so
    // the rows we do not want are never fetched and never billed for.
    onlyPostsNewerThan: since.toISOString(),
    skipPinnedPosts: true,
    addParentData: false,
  },
  { timeoutSecs: ACCOUNT_POSTS_TIMEOUT_SECS, waitMs: ACCOUNT_POSTS_WAIT_MS, maxChargeUsd: ACCOUNT_POSTS_MAX_CHARGE_USD },
)
```

`normalizeInstagramProfileUrl` is imported from `./apify` (line 6) and returns `https://www.instagram.com/<username>/` (`src/lib/ingest/apify.ts:164-166`). The two recency filters are the actor's own, so the rows we do not want are never fetched and never billed — and they close a second real defect: with no window at all, an account whose pinned post is a two-year-old promo with 40,000 likes would have supplied the highest-traction lead on the card every single morning (`ACCOUNT_POSTS_WINDOW_HOURS = 48`, line 63).

**The test now asserts the negative** (`__tests__/lib/ingest/instagram-account-posts.test.ts:133-147`):

```ts
it('drives the posts actor with directUrls — it has NO username input', async () => {
  await listRecentPostsForAccount({ handle: '@a47news', limit: 8 })

  const [actor, input] = vi.mocked(runActorBounded).mock.calls[0]
  expect(actor).toBe(ACCOUNT_POSTS_ACTOR)
  expect(input).toMatchObject({
    directUrls: ['https://www.instagram.com/a47news/'],
    resultsType: 'posts',
    resultsLimit: 8,
  })
  expect(input).not.toHaveProperty('username')
})
```

**And it stopped mocking the URL builder** (`__tests__/lib/ingest/instagram-account-posts.test.ts:3-12`):

```ts
vi.mock('@/lib/ingest/apify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/apify')>()
  return {
    // NOT mocked: the profile-url builder is the thing under test in the `directUrls` assertions.
    normalizeInstagramProfileUrl: actual.normalizeInstagramProfileUrl,
    isApifyConfigured: vi.fn(() => true),
    runActorBounded: vi.fn(),
    fetchDatasetItems: vi.fn(),
  }
})
```

A stubbed `normalizeInstagramProfileUrl` would have made `expect(input).toMatchObject({ directUrls: ['https://www.instagram.com/a47news/'] })` a test of the stub's return value, not of the URL that reaches the vendor.

The 20 tests in that file pass on the current tree (`npx vitest run __tests__/lib/ingest/instagram-account-posts.test.ts`).

### The second defect, from the same root cause

The same review found the parser stamping the **queried** handle onto every returned row. The sibling file had already measured why that is wrong (`src/lib/clip-reel/fetch-instagram-clip.ts:28-35`):

> Measured: asking for @nasa's three most recent reels returned rows owned by `jeopardy`, `astro_anil` and `nasajohnson`. Instagram collabs and reposts surface under the account you queried, so clearing an account does not clear everything that appears on it. Clearance therefore keys on the owner the actor REPORTS — and the parser deliberately has no `username` fallback for the owner field, because that key holds the account that was QUERIED and reading it as the owner is exactly this mistake with extra steps.

The fix reads `ownerUsername` off the row and adds `ownerConfirmed: boolean` (`src/lib/ingest/instagram-account-posts.ts:84-105, 143-153`), so the card can distinguish a fact from a location:

```ts
`${post.account} ${post.ownerConfirmed ? 'posted this' : 'is where this surfaced'}`
```
`src/lib/editorial/morning-pack-loader.ts:494-496`

Owner-truth also earns `postUrl` its status as a hard parse requirement: now that a post is attributed to its real owner, one collab between two watched accounts comes back from both queries as the same post, and the loader dedupes on the permalink (`src/lib/editorial/morning-pack-loader.ts:474-481`).

Same lesson both times: **the sibling call site already held the answer, in a comment, and nobody read it.**

## Why This Works

The root cause is not carelessness about a field name. It is a shape:

**One vendor namespace, several actors, no shared schema.** `apify/instagram-scraper` and `apify/instagram-reel-scraper` share a provider, a client (`apifyClient()`), a runner (`runActorBounded`), a cost model, a dataset-fetch helper, and eight characters of prefix. Everything about the call site says "these are the same thing". The only place they differ is the untyped bag in the middle, and that difference is invisible to every tool in the repo.

**A mocked vendor client makes the input shape unfalsifiable.** Mocking `runActorBounded` is correct — nobody wants CI spending money on Apify. But it converts the input assertion from a claim about the world into a claim about the author's memory. The mock will agree with whatever you wrote, so a passing test is evidence of self-consistency and nothing else.

The fix works because `directUrls` is what the actor is actually driven by, and the repo already knew it in two places:

- `src/lib/ingest/apify.ts:202-209`, `buildActorInput()` — `directUrls: [normalizeInstagramProfileUrl(input.sourceRef)], resultsType: 'posts', resultsLimit: 30, addParentData: false`
- `src/lib/ingest/social-post-media.ts:154` — `{ directUrls: [url], resultsType: 'posts', resultsLimit: 1, addParentData: false }`

`normalizeInstagramProfileUrl` exists in `apify.ts` for exactly this reason: it is the shared step that turns a handle into the only input this actor accepts. Its presence, exported and already used by a sibling, was the repo's own answer to the question the new code guessed at.

And `expect(input).not.toHaveProperty('username')` works because it is the one assertion that could have failed on the day the bug was written. A positive assertion tracks whatever the code does; the negative one is a standing statement about the vendor that the code has to keep satisfying.

## Prevention

**(a) Read an existing call site of the exact actor id before writing a new one.** Not "an Apify call" — the *same actor string*. One command, before the first line:

```bash
grep -rn "apify/instagram" src/lib
```

Today that returns both actors and every call site, including the two `directUrls` builders and the one `username` builder. If the grep returns existing call sites, the input shape is not a design decision you get to make — it is a fact you copy. If it returns nothing, you are the first caller and you owe the codebase a live verification (see (e)).

**(b) Assert the negative whenever a wrong-but-plausible field exists.** A positive assertion cannot distinguish "correct" from "consistent with itself". Pair every vendor-input assertion with an exclusion of the sibling's field:

```ts
expect(input).toMatchObject({ directUrls: [...] })
expect(input).not.toHaveProperty('username')
```

The rule generalises: **when two APIs under one provider have a confusable input, the test must name the confusion.** `not.toHaveProperty` is the cheapest form of that.

**(c) Keep the real builder unmocked via `importOriginal` when the built value is the thing under test.** If your assertion is about the *value* a helper produces (a URL, a payload, a signature), stubbing that helper turns the assertion into a tautology. Mock the boundary you must not cross (`runActorBounded`, `fetchDatasetItems`), keep the pure builder real:

```ts
vi.mock('@/lib/ingest/apify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/apify')>()
  return { normalizeInstagramProfileUrl: actual.normalizeInstagramProfileUrl, runActorBounded: vi.fn(), /* … */ }
})
```

**(d) The two actors, side by side.** Verified against the tree; the `apify/instagram-scraper` row is drawn from the three in-repo call sites, the `apify/instagram-reel-scraper` row from `src/lib/clip-reel/fetch-instagram-clip.ts:346-350`.

| Actor | Purpose | Target input | Other inputs used here | In-repo call sites |
|---|---|---|---|---|
| `apify/instagram-scraper` | profile posts, single posts, carousels | `directUrls` — build with `normalizeInstagramProfileUrl(handle)` for a profile, or pass the post URL directly | `resultsType: 'posts'`, `resultsLimit`, `onlyPostsNewerThan`, `skipPinnedPosts`, `addParentData` | `src/lib/ingest/apify.ts:205-208`; `src/lib/ingest/social-post-media.ts:154`; `src/lib/ingest/instagram-account-posts.ts:185-194` |
| `apify/instagram-reel-scraper` | reels / licensable footage (`videoUrl`) | `username` — an array taking usernames **or** post/reel URLs in the one field | `resultsLimit`, `skipPinnedPosts` | `src/lib/clip-reel/fetch-instagram-clip.ts:346-350` |

Two notes the table cannot hold. First, `onlyPostsNewerThan` and `skipPinnedPosts` are the actor's *own* filters, so excluded rows are never fetched and never billed — cheaper and more honest than filtering ours after the fact. Second, on **either** actor the owner of a returned row is `ownerUsername`, never the handle you queried; Instagram surfaces collabs and reposts under the account you asked about. Neither parser has a `username` fallback for the owner field, deliberately.

**(e) A charged, unattended path deserves live verification with a committed fixture.** `fetch-instagram-clip.ts` is the model. Its header (lines 5-15) records the actor id *and* its Apify technical id (`xMc5Ga1oCONPmWJIa`), the date it was verified against the live API (2026-09-05), the measured cost of each shape of call ($0.0033 for one reel by URL, $0.0056 for three by handle), and the fact that both recorded responses are committed — they are, at `src/lib/clip-reel/__tests__/fixtures/apify-instagram-reel-scraper-account.json` and `…-post.json`, so the parser is tested against real bytes rather than an invented row. `instagram-account-posts.ts` had none of that, and its `ROW` fixture is hand-written.

The trigger for this discipline is a conjunction, and this path had all three: **money leaves the building**, **nobody is watching** (a cron, not a request), and **failure is silent by design** (a function that returns `[]` for everything). When all three hold, one real run against the vendor before merge — cost measured, response committed as a fixture — is the only signal that is about the world rather than about your own beliefs.

**(f) Probe the input SHAPE you are shipping, not a neighbouring one.** (session history) The ENG-73 work did run live Apify probes a day earlier — and every one of them fed a single post or reel *URL*. The account/*handle* path was never smoked, and that is precisely where the input was wrong. A live probe is evidence only about the call shape it made.

A practical proxy when a live run is not on the table: assert on the *outcome*, not just the input. A `SUCCEEDED` run whose dataset is empty on every account, every morning, is a distinguishable signal — a zero-yield counter on a charged path would have surfaced this in one day.

**A shape worth naming.** *A mocked vendor turns an input-shape test into a mirror.* Anywhere the only reader of your payload is a `vi.fn()`, the test cannot disagree with you. Either the payload was copied from a live-verified call site in this repo, or it was verified live and the response committed — a third option, "it looked right and the test agreed", is how a feature ships dead and keeps spending.

## Related Issues

The corpus has no prior Apify documentation — `directUrls`, `runActorBounded`, `instagram-scraper` and `instagram-reel-scraper` had zero hits across all 361 docs before this one. What it does have is the same failure *family*:

- [`docs/solutions/integration-issues/kling-stored-options-shape-drift-silent-aspect-ratio.md`](../integration-issues/kling-stored-options-shape-drift-silent-aspect-ratio.md) — the closest sibling: a provider request field with the wrong shape is accepted, produces no error anywhere, and yields a silently wrong outcome. Its "test the wire body, not the outcome" rule is what `not.toHaveProperty('username')` instantiates. **The new variant here:** Kling was one endpoint reached by two drifted dispatch paths; this is two *sibling endpoints under one provider with different input schemas*, and the run is **billed** while returning nothing.
- [`docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the repo's vacuous-guard catalogue. It already states that `objectContaining`-style matchers cannot detect a wrong or absent key and that absence needs `expect(payload).not.toHaveProperty('x')`. This bug is a mechanism its catalogue does not yet list: **mocking a vendor client makes the request input shape unfalsifiable**, because the only available assertion is one the author transcribed from the code they just wrote.
- [`docs/solutions/integration-issues/openrouter-gpt-image-2-size-param-aspect-ratio-fix.md`](../integration-issues/openrouter-gpt-image-2-size-param-aspect-ratio-fix.md) — same family, different vendor: a parameter belonging to a neighbouring API is silently dropped on an HTTP 200. Its "treat the aggregator as a distinct API" generalises to "treat each actor id as a distinct API".
- [`docs/solutions/conventions/a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md`](../conventions/a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md) — the inverse case. That doc covers a dependency left *unmocked* that fails open; this is a dependency that *is* mocked, so the request it receives becomes whatever the author believed.
- [`docs/solutions/conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](../conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — companion rule on doubles for external clients.
- [`docs/solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md) — the only other doc on a charged vendor call. That one: spend bounded by nothing the repo owns. This one: the spend guard (`maxChargeUsd`) worked perfectly and still could not tell "nothing to crawl" from "nothing there".
- [`docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md`](../conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md) — dated 2026-07-26 and, until this doc, the corpus's only mention of Apify (in passing, as an "Apify-resolved image URL"). A reader treating it as the repo's Apify picture now sees a small fraction of it.

**Still live elsewhere.** Four suites mock `runActorBounded` (`src/lib/ingest/__tests__/social-post-media.test.ts`, `…/social-post-media-tiktok.test.ts`, `src/lib/clip-reel/__tests__/fetch-instagram-clip.test.ts`, and this one). Three of the four still assert with positive keys only, so the mechanism described here is unguarded at those sites.

Tracked as ENG-558; shipped in PR #831. The repo has no open GitHub issues — work is tracked in Linear.

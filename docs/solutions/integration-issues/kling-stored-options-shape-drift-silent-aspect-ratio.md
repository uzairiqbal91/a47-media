---
title: "A dropped request field can fail SILENTLY when the provider has a default — one mapper per stored/client shape pair, never a raw spread"
module: ai-videos
date: 2026-07-31
problem_type: integration_issue
component: kling-video-provider
symptoms:
  - "Kling Omni submission failed HTTP 400 code 1201 'Aspect ratio must be specified unless a first frame is provided'"
  - "Kling 3.0 t2v requests for 9:16 completed successfully but rendered 16:9 — no error anywhere"
root_cause: "The direct-POST dispatch spread the row's stored options (DB shape: `ratio`) raw into KlingSubmitOptions (client shape: `aspectRatio`); the undefined field was dropped from the JSON body. The queue-drain path had its own hand-written mapping and was correct — the two copies had drifted."
resolution_type: code_fix
severity: high
tags:
  - kling
  - provider-integration
  - "options-shape-mapping"
  - silent-failure
  - aspect-ratio
  - eng-205
---

# A dropped field fails silently when the provider has a default

## Problem

Kling video generations submitted directly from the POST route never sent `aspect_ratio`.
On text-to-video this failed **silently** — Kling defaults missing aspect ratio to 16:9, so a
9:16 request completed "successfully" as a landscape video. On Omni (reference-images, no
first frame) the same omission finally **hard-failed** with `1201: "Aspect ratio must be
specified unless a first frame is provided"` — the first endpoint strict enough to notice.

## Symptoms

- Omni submission: `Kling submit failed: HTTP 400 code 1201 Aspect ratio must be specified…`
  (credits correctly refunded — the failure was pre-charge-safe, just wrong)
- Earlier 3.0 t2v rows tagged `9:16` in `options` that rendered 16:9 — discoverable only by
  watching the output, since the card shows the *requested* ratio

## What Didn't Work

Nothing was "tried and failed" — the dangerous part is that nothing looked broken. The t2v
generations completed, played, and charged correctly for days. The bug was only reachable by
an endpoint whose validation was stricter than its siblings'.

## Root Cause

Two shapes exist for the same data:

- **Stored shape** (the row's `options` JSONB): `{ ratio, generateAudio, … }` — what the
  POST route persists and the drain reads back
- **Client shape** (`KlingSubmitOptions`): `{ aspectRatio, generateAudio, … }` — what the
  provider adapter consumes

The queue-drain path mapped between them by hand, correctly. The direct-POST path did
`{ ...(providerOpts as unknown as KlingSubmitOptions) }` — a raw spread laundered through a
double cast, so `aspectRatio` was `undefined`, `JSON.stringify` dropped the key, and **the
type system could not object because the cast told it not to look**.

Two hand-maintained copies of the same mapping is how they drift; the raw spread is how the
drift hides.

## Solution

One exported mapper, used by BOTH submit paths:

```ts
// kling-video-provider.ts
export function klingSubmitOptionsFromStored(
  stored: Record<string, unknown>,
  extras: { externalTaskId?: string; callbackUrl?: string } = {}
): KlingSubmitOptions {
  return {
    aspectRatio: typeof stored.ratio === 'string' ? stored.ratio : '16:9',
    // …every other field, explicitly, with type guards
  }
}
```

```ts
// route.ts — BEFORE (the bug)
submitKlingJob(modelId, prompt, { ...(providerOpts as unknown as KlingSubmitOptions), … })
// route.ts — AFTER
submitKlingJob(modelId, prompt, klingSubmitOptionsFromStored(providerOpts, { … }))
```

Plus a defensive default in the request builder so the key can never be emitted undefined:

```ts
...(options.firstFrameUrl ? {} : { aspect_ratio: options.aspectRatio || '16:9' }),
```

## Why This Works

The mapping now exists in exactly one place, so the two submit paths cannot diverge; the
`as unknown as` cast that suppressed the type error is gone from the call site; and the
builder's fallback means even a future caller that bypasses the mapper degrades to Kling's
own default rather than emitting a missing key.

## Prevention

- **A raw spread across a shape boundary is the bug even when it type-checks** — especially
  behind `as unknown as`, which is the cast that tells TypeScript to stop helping. If a DB
  row's JSON is being fed to a provider client, there is a mapper, and it is shared.
- **A provider defaulting a missing field converts your bug into silent wrong output.**
  When integrating a provider, list which request fields have server-side defaults — each
  one is a place where a dropped field will NOT error. Test the wire body, not the outcome:
  the regression tests here assert `body.settings.aspect_ratio === '9:16'`, not "generation
  succeeds".
- **The stricter sibling endpoint is a free auditor — when one exists.** Omni's required-field validation
  caught what t2v's leniency hid; when one endpoint of a family errors on a field the others
  default, run the failing request shape against every family member. Do not rely on it: a family can
  have NO strict member. Apify's `instagram-scraper` accepts the sibling actor's `username` field,
  bills the run, and returns an empty dataset — see
  [`a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md`](./a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md).
- Regression tests: `src/lib/ai/__tests__/kling-video-provider.test.ts:227-262`
  ("klingSubmitOptionsFromStored — the DB→client shape mapper") pin the 1201 case, the
  silent 9:16→16:9 case, motion-field carry-through and empty-options defaults. POST/drain
  parity is **structural, not asserted**: both call sites import the one mapper
  (`src/app/api/ai-videos/route.ts:935`, `src/lib/ai/drain-pending-jobs.ts:365`), and no test
  compares the two paths.

## Related

- Same-session sibling class, different mechanism: provider `if`-chains in the submit route
  let a NEW provider inherit the LAST branch's defaults (Kling would have gotten DashScope's
  audio-on default — a pure margin leak, also invisible). Fixed by registry-derived bounds
  (`getModelDurationBounds` / `getModelAudioDefault` etc., ENG-205 U3) with a characterization
  table across all models in `src/lib/ai/__tests__/ai-video-models.test.ts`.
- `docs/solutions/integration-issues/dashscope-video-url-ssrf-csp-dual-allowlist.md` — the
  other "miss one of N places and it fails silently" class in this module.
- [`a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md`](./a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md)
  — the same family, one variant out. Here ONE endpoint is reached by two drifted dispatch paths,
  and a shared mapper closes it. There, TWO sibling endpoints under one provider have DIFFERENT
  input schemas, so no mapper of ours can help — the field name itself is the choice — and the
  wrong choice is **billed** while returning an empty dataset. Its
  `expect(input).not.toHaveProperty('<sibling field>')` is the same wire-body assertion this doc's
  own tests already make for `aspect_ratio`.
- [`../conventions/a-provider-constraint-declared-per-layer-is-a-different-constraint-per-layer.md`](../conventions/a-provider-constraint-declared-per-layer-is-a-different-constraint-per-layer.md)
  — the later, broader rule in this same subsystem; it names this doc as its earlier aspect-ratio
  failure.
- [A stale copy of a wholesale-written JSONB column reverts the field another control just set](../logic-errors/a-stale-copy-of-a-wholesale-written-jsonb-column-reverts-the-field-another-control-just-set.md)
  — the shape rhymes; the remedy inverts. Here the field is **dropped** and a *provider's* default
  fills the hole, so the fix is to carry every field explicitly. There the field is **carried
  faithfully** and our own *stale* value wins, so carrying it is the bug. A shared per-field mapper
  does not rescue a stale copy — it transmits it. Keep this rule at the provider boundary: our own
  database has no server-side default to silently fill a key you drop.

---
title: "A provider constraint declared once per layer is a different constraint per layer"
date: 2026-08-20
category: conventions
module: ai-videos/provider-dispatch
problem_type: convention
component: ai-videos
severity: high
applies_when:
  - "a provider rejects, ignores, or silently overrides a request field for only SOME request shapes"
  - "the same rule is about to exist in a client, a route handler, and a provider client"
  - "a predicate keys on a picker mode, tab, or wizard step that merely IMPLIES what the payload will contain"
  - "a value is normalized somewhere between the point a row is persisted and the point the request is sent"
  - "a stored options blob is rendered back to the user, or replayed by a retry, a drain cron, or a reconciler"
  - "a predicate compares against a dated provider model id that a registry in the same file already declares"
  - "a test pins the same literal constant that the code under test pins"
  - "two endpoints, actors, or model ids under ONE vendor take different input field names for the same intent"
tags: [ai-videos, byteplus, aspect-ratio, model-registry, capability-flag, duplicate-rule-drift, stored-row-vs-wire, eng-356]
---

# A provider constraint declared once per layer is a different constraint per layer

## Context

BytePlus rejects an explicit aspect ratio on Seedance 2.5 requests that pin a first or last
frame — the output must inherit the frame's ratio, so the only accepted value is `adaptive`.
Nine live 9:16 first+last generations failed with `InvalidParameter.TaskTypeConstraint`,
each **after** credits had been deducted (refunded automatically). ENG-356, fixed in PR #618.

The constraint was identified correctly on the first try. What went wrong was **where the rule
was written**, and it went wrong three times in one change — caught in review, before merge:

- **Face 1** — the rule was written twice, keyed on two different things, and the two copies
  disagreed on day one.
- **Face 2** — it ran at the wire but not at the persist point, so the stored row misdescribed
  its own request.
- **Face 3** — it compared against a dated provider model id the registry already owned, and
  the tests pinned the same literal.

These are one defect wearing different clothes, and none of them is about video. The guidance
below is ordered by what to do rather than by which face it answers; each heading names its face.

This is the second time this rule has been broken in these exact files. The prior outbreak is
documented in
[`../integration-issues/happyhorse-i2v-hardcoded-model-id-checks-flag-dispatch-drift.md`](../integration-issues/happyhorse-i2v-hardcoded-model-id-checks-flag-dispatch-drift.md)
(2026-04-29), whose Architectural rule already forbids "parallel predicate logic" outside the
config module, whose Prevention #3 already prescribes exporting helpers from
`ai-video-models.ts` so "route handlers, form components, and validators all import the SAME
helper", and whose Prevention #5 detection grep already names `dreamina` as a literal to hunt
for. All of that was written down four months earlier. The defect shipped into review anyway.

## Guidance

**Declare the constraint once, as data, on the registry entry. Give it one predicate. Have
every layer read that predicate. Apply it before the row is persisted, and key it on the
payload.**

### 1. The constraint is data, not logic — and it lives on the model — *face 3*

```ts
// src/lib/ai/ai-video-models.ts — on the seedance-2-5 entry
strictFrameRatio: 'adaptive',
```

Not `modelId === '<literal>'`. The tell that you are about to break this: **you are typing a
provider-side identifier into a file that is not the registry.** If your comparison needs the
provider-side id rather than the registry key, that is not a licence to hardcode it — it is a
reason your accessor should take both, as `getStrictFrameRatio` does
(`src/lib/ai/ai-video-models.ts:1248`).

### 2. One predicate, many readers — which is not the same as many enforcements

Two layers *reading* one function cannot disagree with each other. They can only be wrong
together, which is one thing to test and one thing to fix. Two layers *re-implementing* one
rule is drift with a delay.

Each reader must consume it for a **different, non-redundant** reason, or it is duplication
wearing a better name. Here:

- the **form** reads it to tell the user the truth, and never mutates the payload;
- the **route** reads it to make the persisted record honest — it is the only layer upstream
  of the database write;
- the **provider client** reads it to cover callers the route never sees (the drain cron
  replaying a stored row, reel b-roll).

Remove any one and something real breaks.

This repo has already reached for the same shape, under the same pressure, and written the
principle down in a comment — on `carouselRequiresQaEvidence`
(`src/lib/content/carousel-qa-snapshot.ts:547`, above the function at `:565`):

```
 * THE ONE PREDICATE. The review route, the publish route and the agent's `review` capability all
 * ask this — they must not each spell it out, because they must not be able to disagree.
```

and at its call site (`src/app/api/content-feed/[id]/publish/route.ts:134`):

```
  // Gated on the RENDERER, not on "has slides" — see `carouselRequiresQaEvidence`. Spelling the
  // condition out at each site is what let this one and the review route diverge in the first place.
```

That is the whole rule, arrived at independently, in a different subsystem, after the same kind
of divergence. **They must not be able to disagree** is a stronger design goal than "they must
agree", and only one arrangement of the code achieves it.

### 3. Key on the payload, never on a mode that implies it — *face 1*

`Seedance2Mode` is a three-valued UI toggle — `'none' | 'first_last_frame' | 'reference'`
(`src/components/ai-videos/ReferenceUploadZone.tsx:11`). Choosing "First & last frame"
(`ReferenceUploadZone.tsx:143`) *reveals* two upload slots. It does not fill them.

So the client's `mode === 'first_last_frame'` and the server's
`role === 'first_frame' || role === 'last_frame'` looked like one rule and were two — and they
disagreed on a state reachable in about four seconds: choose the frame mode, upload nothing,
pick 9:16, submit. That request carries zero references. It is a plain text-to-video job the
provider does not constrain at all, and nothing required a frame to be present — the registry
declares `requiresImage: false` and `requiresReferences: false`
(`ai-video-models.ts:198-199`). The client silently replaced a ratio the user was entitled to
keep, while the server-side guard correctly stayed quiet.

**The external system judges the payload.** Any predicate keyed on something upstream of the
payload — a UI mode, a user intent, a form state — is an inference, and inferences break at
the edges.

### 4. Normalize before you persist, not only at the wire — *face 2*

A choke point every request passes through is not the same thing as the place the record is
made. In `src/app/api/ai-videos/route.ts` the ordering settles it:

- `681` — resolve the ratio from the caller's request
- `801` — `options: providerOpts` becomes a column on the row
- `813` — `.insert(rows)`
- `882` — *only now* `submitSeedance2Job(...)`

Anything applied only at 882 is invisible to the row written at 813. The first draft normalized
at the wire, so the stored row recorded `9:16` for a request submitted as `adaptive` — with no
error and no failed status.

That is not academic, because `options` is read back on two user-visible surfaces:
`MetadataBadges` reads `video.options?.ratio` (`src/components/ai-videos/VideoCard.tsx:54`) and
renders it verbatim into the history card's badge strip, and "Try Again" prefills the form from
the stored row. **A row that misdescribes its own request is a lie two surfaces will repeat.**

Stacking layers is only safe because the resolver is **idempotent** (`adaptive` → `adaptive`).
If your normalization is not idempotent, pick exactly one layer. If it is, assert the
idempotency so it stays true.

### 5. Tests must read identifiers from config, never retype them

```ts
// The provider model ids are read from the registry, never retyped. A hardcoded
// 'dreamina-seedance-2-5-<date>' here would keep passing after BytePlus reissues the model and
// the registry is updated — exactly the drift that would silently un-fix ENG-356.
const SEEDANCE_2_5_MODEL_ID = AI_VIDEO_MODELS['seedance-2-5'].modelId
```

A test that retypes the constant its subject depends on is asserting that two strings you wrote
are equal. It cannot observe a change to the real value, so the guard and its test drift in
lockstep, silently.

Worth knowing that the live checklist in
[`../integration-issues/happyhorse-1-0-video-models-ai-video-integration.md`](../integration-issues/happyhorse-1-0-video-models-ai-video-integration.md)
item 10 says to grep for the model id and expect zero hits "beyond the presentation map, the
migration and **the tests**." That carve-out for tests is exactly the hole this face fell
through.

### 6. This rule assumes you already know the constraint

Every face above is about *where our code writes a rule we have correctly identified*. It has
nothing to say when the constraint was never identified — when the field name itself is the
mistake. `apify/instagram-scraper` takes `directUrls`; the sibling actor
`apify/instagram-reel-scraper` takes `username`. The vendor accepts the wrong one, **bills the
run**, and returns an empty dataset with no error
([`../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md`](../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md)).
Declaring that on a registry entry would only have enshrined the wrong name in one place instead of
several. The prior question is **read an existing call site of the exact endpoint id before writing
a new one**; only once the constraint is known does "decide once, read many" begin to apply.

## Why This Matters

The failure mode of face 3 is **the original outage, restored, silently, at a later date**. If
BytePlus reissues Seedance 2.5 and only the registry entry is updated — which is the documented,
correct, single-file place to update it — a hardcoded comparison stops matching for every live
request, strict-frame generation resumes failing, **and it fails after credits are deducted**.
The whole suite stays green throughout, because the tests pinned the same literal.

The deeper reason this matters is visible in the recurrence itself. Two written rules would each
have prevented face 3 alone: `CLAUDE.md`'s "never hardcode model IDs", and the R12 convention,
which the registry file states as "Registry-derived per-model bounds"
(`ai-video-models.ts:1081`) and the form file spells out as "config-driven, never model-ID
comparisons" (`VideoGeneratorForm.tsx:187`). A third, the April doc, carried a detection grep
naming `dreamina` specifically. None of them fired.

**Proximity is what makes a convention operative.** A rule stated at the top of a file, or in a
project doc, is not in view when someone is editing line 1250 with twenty lines of local context.
That is why this fix's reasoning lives inline at each touch point, and why the repo's own policy
(per `CLAUDE.md`'s 2026-08-09 note) is to write the comment at the point of use rather than add
another line to the project doc. When you violate a convention you already knew, the useful
question is not "how did I forget?" but **"where would it have had to be written for me to have
seen it?"**

A convention that has now been broken twice in the same files has answered that question: not in
a doc. `scripts/lint/check-rpc-trycatch.mjs` (wired as `npm run lint:rpc-guard`) is the existing
home for a repo-wide static check, and the April doc's Prevention #5 grep — minus its `tests`
carve-out — is a candidate to move there.

## When to Apply

- Adding an enforcement point for a rule that already exists somewhere else.
- Adding any provider-specific request-shaping rule to the AI video stack.
- Reviewing a fix that touches a client, a route, and a provider adapter in one change.
- Any time a stored blob is both submitted to a third party and rendered back to a user.

Ask, in order:

1. **Is this the same rule, or a different one that happens to agree today?** If you cannot write
   both predicates as the same expression, you have duplication, not defence in depth.
2. **Is each layer reading the rule, or re-implementing it?** Reading stacks freely.
3. **Which layer writes the record?** Normalize before you persist.
4. **Is the normalization idempotent?** If not, pick one layer.
5. **Is the predicate keyed on what the external system actually judges?**

Compactly: **decide once, read many, normalize before you persist, and key on the payload.**

## Examples

**Before** — one rule, two predicates, and a dated literal:

```ts
// src/lib/ai/ai-video-providers.ts (pre-fix)
return modelId === 'dreamina-seedance-2-5-260628' && usesStrictFrameConstraint
  ? 'adaptive'
  : ratio

// src/components/ai-videos/VideoGeneratorForm.tsx (pre-fix) — a DIFFERENT predicate
export function usesSeedance25AdaptiveFrameRatio(modelId: ModelId, mode: Seedance2Mode): boolean {
  return modelId === 'seedance-2-5' && mode === 'first_last_frame'
}
if (usesAdaptiveFrameRatio) submitOptions.ratio = 'adaptive'   // …and it rewrote the payload
```

**After** — one declaration, one predicate, three readers:

```ts
// src/lib/ai/ai-video-models.ts — the single declaration
strictFrameRatio: 'adaptive',

export function resolveStrictFrameRatio(
  modelId: string,
  requestedRatio: string,
  references: ReadonlyArray<{ role?: string }> | undefined,
): string {
  return lockedRatioForReferences(modelId, references) ?? requestedRatio
}
```

```ts
// route.ts — before the row is persisted
ratio: resolveStrictFrameRatio(model, requestedRatio, validatedReferences),

// ai-video-providers.ts — idempotent backstop for callers the route never sees
ratio: resolveStrictFrameRatio(modelId, options.ratio, references),

// VideoGeneratorForm.tsx — presentational only; the form no longer rewrites the payload
const lockedRatio = lockedRatioForRequest(selectedModelId, s2References)
```

**The test that makes face 2 unreintroducible** asserts the stored row *and* the submitted
payload in the same assertion pair (`src/app/api/ai-videos/route.persisted-options.test.ts`):

```ts
expect(options.ratio).toBe('adaptive')
expect((state.submitted[0] as Record<string, unknown>).ratio).toBe('adaptive')
```

A test checking only one of them cannot see a wire/ledger divergence at all.

**Prove each guard is load-bearing.** All three new guards here were mutation-tested — the fix
reverted one line at a time, each guard confirmed to go red for its own reason, then restored.
One guard per layer: `src/components/ai-videos/VideoGeneratorForm.test.ts` (form),
`src/app/api/ai-videos/route.persisted-options.test.ts` (route) and
`src/lib/ai/__tests__/ai-video-providers.test.ts` (provider client).

That is the **offline** half of this PR's evidence: it proves our own guards bind. It does not
prove BytePlus still refuses the old payload — a **Mutation probe** and a **Live control** answer
different questions. The live half is
[`verify-a-provider-fix-by-replaying-the-failed-payload-twice.md`](verify-a-provider-fix-by-replaying-the-failed-payload-twice.md),
which is how the wide predicate in section 3 was actually settled.
A guard nobody has seen fail is not known to work, and this repo has an unusually long list of
green-but-vacuous ones. Do it per guard, not per PR: a suite that goes red *somewhere* tells you
much less than each guard going red *for its own reason*.

## Related

- [`../integration-issues/happyhorse-i2v-hardcoded-model-id-checks-flag-dispatch-drift.md`](../integration-issues/happyhorse-i2v-hardcoded-model-id-checks-flag-dispatch-drift.md)
  — the prior outbreak in these exact files, whose architectural rule and `dreamina` grep this
  learning re-proves. Its mechanism was an *incomplete refactor leaving stragglers*; this one is
  *new code born duplicated*.
- [`../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md`](../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md)
  — the sibling of face 5, one rung out. Face 5's test failure is *temporal*: the test retypes a
  constant with a real external referent, so it keeps passing after the referent changes. That
  one's is *original*: the only reader of the payload is a `vi.fn()`, so the test agreed with the
  code on the day the bug was written. Its remedy —
  `expect(input).not.toHaveProperty('<sibling field>')` — is the negative assertion this doc's
  mutation-testing discipline reaches for by a different route.
- [`../integration-issues/kling-stored-options-shape-drift-silent-aspect-ratio.md`](../integration-issues/kling-stored-options-shape-drift-silent-aspect-ratio.md)
  — the same subsystem's earlier aspect-ratio failure, from two copies of one options mapping
  that drifted. Same family, different mechanism (a dropped field, not a duplicated predicate).
- [`../integration-issues/happyhorse-1-0-video-models-ai-video-integration.md`](../integration-issues/happyhorse-1-0-video-models-ai-video-integration.md)
  — the live per-model integration checklist; its item 10 grep carve-out for tests is the hole
  face 3 fell through.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md)
  — the sibling rule on mutation-testing a guard before trusting it.
- ENG-356 · PR #618.

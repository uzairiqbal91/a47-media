---
title: "A reader widened with a fallback parse returns the base schema's subset — and the consumer that dereferenced the full shape crashes"
date: 2026-09-04
category: ui-bugs
module: "src/lib/content/carousel-qa-snapshot.ts, src/components/workspace/ContentDetailPanel.tsx, src/app/api/content-feed/[id]/detail/route.ts, src/lib/content/render-carousel-variants.ts"
problem_type: ui_bug
component: frontend_stimulus
symptoms:
  - "`TypeError: Cannot read properties of undefined (reading 'replace')` unmounts the workspace content detail panel when a gated carousel is opened"
  - "254 of 277 gated carousels in production returned the summary-only shape — exactly the rows the widening had just unblocked"
  - "Before the widening the same carousels refused Approve with \"Render and verify every carousel slide before approval\", and Publish with HTTP 422 `carousel_qa_required`"
  - "Re-rendering, the remedy the gate's own message recommends, reproduced the refusal exactly"
  - "`tsc --noEmit` stayed clean: the value crosses to the client through `NextResponse.json` and an `as unknown as` cast"
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - "src/lib/content/carousel-qa-snapshot.ts:150 — `carouselQaSnapshotSchema = carouselQaSummarySchema.extend({...})`; a default `z.object()` strips unknown keys, so a fallback parse into the BASE schema returns only its five fields"
  - "src/components/workspace/ContentDetailPanel.tsx:2295 — `CarouselQaDetails` now narrows once on `'slides' in qa`; it previously dereferenced `qa.paletteStatus` and `qa.slides` unconditionally"
  - "src/components/workspace/ContentDetailPanel.tsx:1109-1110 — `selectVariant` already did `setQa(null)` for `ai_reference`, a standing client-side assertion that this payload does not exist on that path"
  - "src/app/api/content-feed/[id]/detail/route.ts:206 — the widened value reaches the client here as `carouselQa`, behind the cast that hides it from the compiler"
  - "src/lib/content/render-ai-reference-carousel.ts — hand-writes its own snapshot and never calls `buildCarouselQaSnapshot`, which is why the strict schema never matched it"
  - "src/components/workspace/__tests__/carousel-qa-summary-panel.test.tsx — the render-level regression test; fails with the real TypeError against the pre-fix panel"
tags: [widened-reader, zod-strip, schema-subset, shape-contract, carousel-qa, content-detail-panel, fail-closed, eng-526]
---

# A reader widened with a fallback parse returns the base schema's subset — and the consumer that dereferenced the full shape crashes

## Problem

A carousel approval gate could not read the QA evidence one of the two renderers writes, so 254 of 277 gated carousels on production could be neither approved nor published. Widening the reader fixed the gate and, in the same change, broke the detail panel for exactly those 254 rows — the widened return value no longer carries the fields the UI dereferenced.

## Symptoms

**Phase 1 — the reported bug (QA-028 / ENG-526).** Clicking Approve on a carousel whose slides had rendered correctly returned "Render and verify every carousel slide before approval". Publishing returned HTTP 422 with `code: 'carousel_qa_required'` (`src/app/api/content-feed/[id]/publish/route.ts:139-149`). The gate's own message recommends re-rendering; re-rendering ran the same renderer, wrote the same snapshot, and reproduced the same refusal. It was filed as a workflow-clarity problem. No workflow could clear it.

The refusal path is `carouselRequiresQaEvidence` → `readCarouselQaFromCarouselCopy` → `carouselQaHasHardBlocker`, spelled at three call sites that must agree: the publish route (`src/app/api/content-feed/[id]/publish/route.ts:136-137`), the review route (`src/app/api/content-feed/[id]/review/route.ts:95-96`), and the agent's content handler (`src/lib/agent/effects/handlers/content.ts:1490-1491`).

**Phase 2 — introduced by the fix, caught before release.** With the reader widened, `GET /detail` began sending a `carouselQa` object for `ai_reference` carousels where it had always sent `null`. Opening any of those carousels threw during render:

```
TypeError: Cannot read properties of undefined (reading 'replace')
```

The throw happens inside `CarouselQaDetails`, so React unmounts the subtree and the operator gets a blank detail panel — not a degraded one. The blast radius was the *same 254 production rows the fix had just unblocked*: a blocked Approve button traded for a screen that will not open. The best case, had the `.replace` been defensive, was rendering the literal string `palette undefined · snapshot vundefined` to an operator.

## What Didn't Work

**Treating the refusal as a UX problem.** The ticket arrived as "the approval workflow is confusing". The gate was not confusing, it was closed against a population that could never satisfy it.

**Trusting the type over the data.** `carouselQaSnapshotSchema` is literally `carouselQaSummarySchema.extend({...})` (`carousel-qa-snapshot.ts:150-157`). A zod `.object()` strips unknown keys, so the intermediate fix's fallback —

```ts
const summary = carouselQaSummarySchema.safeParse(metadata.qa_snapshot)
return summary.success ? summary.data : null
```

— returns *only* the five summary fields (`status`, `renderedCount`, `expectedCount`, `reasonCodes`, `safeSummary`; `carousel-qa-snapshot.ts:142-148`). The stored JSON that went in did have a `slides` key; the parsed object that came out did not. Reasoning about the input shape rather than the parser's output is what hid this.

**Reading a clean `tsc` as coverage.** The field under discussion is sent plainly — `carouselQa,` (`src/app/api/content-feed/[id]/detail/route.ts:356`) — with no cast at all, typed only by inference into `NextResponse.json`; the neighbouring legacy render-variant branch does cast, `carouselQa as unknown as Record<string, unknown> | null` (`:223`). Either way the erasure is **structural**: a JSON round-trip carries no types, so every declared consumer downstream still promised `CarouselQaSnapshot` no matter what the server put on the wire. Worth stating precisely, because "we cast it" invites the wrong remedy — removing the cast would have changed nothing here. This repo has recorded the same lesson before — see `docs/solutions/logic-errors/editorial-guideline-version-history-select-strip-undefined-url-2026-05-12.md` and `docs/solutions/ui-bugs/growing-textarea-in-fixed-height-panel-steals-the-sibling-scroll-region.md`, where type-check, unit suite and production build were all green over a real defect.

**Ignoring a contradiction the client had already written down.** `selectVariant` does `setQa(null)` for `ai_reference` (`ContentDetailPanel.tsx:1109-1110`) precisely because that renderer produces no renderable per-slide QA. One end of the wire had been asserting for months that this shape does not exist here; the server change made the other end start sending it anyway. That line was a free early warning and nobody read it.

**Tests that asserted the reader and never the render.** Every test added with the gate fix called `readCarouselQaFromCarouselCopy` and checked its return value (`carousel-qa-snapshot.test.ts:426-506`). All of them passed against the broken panel, because none of them mounted it. This is the failure mode `docs/solutions/conventions/a-hash-that-binds-two-seams-must-be-tested-across-both.md` names: exercising one side of a seam twice proves the function is a function.

**A fixture that "proved" a guarantee by assuming it.** The gate fix shipped a test showing `required_copy_outside_safe_area` (ENG-416) still blocks — by spreading that reason code onto an `ai_reference` fixture. That proves the reason-code list still works; it proves nothing about `ai_reference`, which cannot emit the code at all. See the caveat under Why This Works.

**Prior art from earlier sessions on this same subsystem (session history).** Three patterns recurred before this incident and all three apply here:

- **A fix that makes a stalled path start producing data can break a strict schema downstream.** When an OCR path stopped hanging, it began writing a long `ocr_recovery_failed:${error.message}` warning into a field declared `z.array(z.string().max(120))`, and zod rejected whole production carousels with `too_big`. The accepted remedy was not to clamp the one string but to clamp at *the funnel every warning passes through*, with the limit as an exported constant shared by schema and clamp so the two cannot drift.
- **Widening a guard to presence-only reopens the hole the guard's own comment warned about.** Relaxing an approve guard so it would stop refusing captionless carousels also made it stop refusing captionless *graphics*; the final shape was deliberately asymmetric rather than uniformly widened (ENG-451, PR #739).
- **Measure the population before widening.** That same change was decided by a production query — 933 of 1101 carousels had no caption — not by preference. ENG-526's 254 rows play the same role.

## Solution

**1. The panel narrows once, and says honestly what it cannot show.** The prop type widened to the union, and a single discriminator gates both dereferences (`ContentDetailPanel.tsx:2285`, `:2295`, `:2328-2340`):

```tsx
// before
function CarouselQaDetails({ qa, ... }: { qa: CarouselQaSnapshot | null, ... }) {
  ...
  <p>{qa.renderedCount}/{qa.expectedCount} slides
     {` · palette ${qa.paletteStatus.replace('_', ' ')} · snapshot v${qa.version}`}</p>
  ...
  {qa.slides.map((slide) => ( ... ))}

// after
function CarouselQaDetails({ qa, ... }: { qa: CarouselQaSnapshot | CarouselQaSummary | null, ... }) {
  const measured = qa && 'slides' in qa ? qa : null
  ...
  <p>{qa.renderedCount}/{qa.expectedCount} slides
     {measured ? ` · palette ${measured.paletteStatus.replace('_', ' ')} · snapshot v${measured.version}` : ''}</p>
  ...
  {!measured ? (
    <p>This render draws each slide whole, so there are no per-slide measurements to show.
       Compare the slides against the reference and check the wording before approving.</p>
  ) : measured.slides.map((slide) => ( ... ))}
```

`'slides'` is the right discriminator because the full schema *requires* it and the summary schema has no such key — asserted directly (`carousel-qa-snapshot.test.ts:496-501`).

The `null` branch is preserved and distinct: `!qa` still renders "No versioned QA snapshot is available for this older render", which is a different statement from "this render is current but unmeasurable". Collapsing those two would have been the easy wrong fix.

**2. The union propagated to every declared consumer** rather than being cast away: `ContentDetail.carouselQa` (`ContentDetailPanel.tsx:116`), the `CarouselDetail` `qaSnapshot` prop (`:836`), the `CarouselQaDetails` prop, and the `setQa(... as CarouselQaSnapshot | CarouselQaSummary)` casts at `:1080`, `:1108`, `:1140`.

**3. One shared projection, failing closed on version.** The five-field read existed in three near-copies — the gate reader, `deriveQaFromSnapshot` in `render-carousel-variants.ts`, and the agent's checkpoint read. It is now `readCarouselQaSummary` (`carousel-qa-snapshot.ts:491-502`), called by the gate reader (`:541`) and by `deriveQaFromSnapshot` (`render-carousel-variants.ts:112-118`):

```ts
export function readCarouselQaSummary(value: unknown): CarouselQaSummary | null {
  const snapshot = record(value)
  if ('version' in snapshot && snapshot.version !== CAROUSEL_QA_SNAPSHOT_VERSION) return null
  const parsed = carouselQaSummarySchema.safeParse({
    status: snapshot.status,
    renderedCount: snapshot.renderedCount,
    expectedCount: snapshot.expectedCount,
    reasonCodes: snapshot.reasonCodes,
    safeSummary: snapshot.safeSummary,
  })
  return parsed.success ? parsed.data : null
}
```

Two things changed versus the intermediate fix. The projection is now explicit rather than relying on zod's strip, and the version guard is new: `carouselQaSummarySchema` carries no `version` field, so without this line a future `version: 2` snapshot would silently degrade to five fields and be judged under v1 semantics — failing open on exactly the day a version literal exists to make it fail closed (pinned at `carousel-qa-snapshot.test.ts:487-491`).

**4. The hard-blocker check no longer trusts a status a writer must remember to set** (`carousel-qa-snapshot.ts:582`):

```ts
if (qa.status === 'failed') return true
if (qa.renderedCount < qa.expectedCount) return true   // new
return qa.reasonCodes.some((reason) => HARD_CAROUSEL_QA_REASON_CODES.has(reason))
```

The full schema's mandatory `slides` array had been the structural corroboration that a short render also says `status: 'failed'`; a summary does not carry it, so the counts it *does* carry are checked directly. Measured on production: 0 of 277 gated carousels newly blocked — it guards the future, not the past.

**5. The detail route parses once** (`src/app/api/content-feed/[id]/detail/route.ts:206`). Three call sites each ran the full zod schema and then, on an `ai_reference` row, the summary schema after it — six parses of a snapshot that can hold up to 30 slides, per panel open.

## Why This Works

The root cause is a **subtype widening that silently narrows the runtime payload**. `carouselQaSnapshotSchema` extends `carouselQaSummarySchema`, so "accept the supertype too" reads like a pure relaxation — every consumer that worked before still gets a value. But zod's object parser strips what the schema does not declare, so the value it hands back on the fallback path is *physically missing* `slides`, `paletteStatus`, `version`, `runId`, `generatedAt` and `contentOutputId`. **Widening what a reader accepts widened what it returns, and the return type is the client's contract.**

Three separate mechanisms had to fail together for this to reach production:

- **The type boundary erased the change.** TypeScript verifies nothing across the HTTP hop: the value is serialized and re-declared on the other side, so a change to a *serialized* shape gets zero compiler coverage by construction.
- **The two renderers were never symmetric.** `html_css` lays the slide out itself, so every slide has a measurable `style`, `asset`, `fonts` and `copyFit` — which is what `carouselQaSlideSnapshotSchema` describes (`carousel-qa-snapshot.ts:98-140`). `ai_reference` asks the model to draw the whole slide; there is no text object to measure. It hand-writes its snapshot (`render-ai-reference-carousel.ts:365-381`) with a `slides` array of a completely different shape (`:244-262`), so the full schema never matched and never could.
- **The gate read "unparseable" as "not rendered yet".** `readCarouselQaFromCarouselCopy` returning `null` is indistinguishable at the call site from a render that has not finished. That conflation is what turned a schema mismatch into a two-way outage: not approvable, and not publishable.

Measured detail worth keeping: 236 of 259 production `ai_reference` snapshots *do* carry `runId`, `generatedAt`, `contentOutputId` and `paletteStatus`; they fail the full schema only on their per-slide shape. The remaining 23 lack those four as well. So the per-slide shape is the cause for the large majority, and not quite all of it — either way, the summary is the part all 259 write.

The panel's own dispatch makes this sharper: `DetailBody` branches carousel → graphic → video → text **on data presence, not on a declared type** (session history). A reader that starts returning a populated object where it returned `null` therefore changes which branch renders, not merely what that branch shows.

### The caveat: a passing gate is not a measured layout

For a **complete** `ai_reference` render, the gate now means "every slide rendered, under a version we understand" — and nothing more. `required_copy_outside_safe_area` is produced by `safeAreaSnapshot`, reachable only from `buildCarouselQaSnapshot`, which reads `renderMetadata.layout_metrics`. `render-ai-reference-carousel.ts` writes no `layout_metrics` (verified: the string does not appear in the file), so `buildCarouselQaSnapshot` never runs on that path and the ENG-416 check is **unreachable** there. None of the reason codes a complete `ai_reference` render can emit — `ai_generated_whole_slide`, `exact_copy_ocr_pending`, and the brand-isolation notes — is in `HARD_CAROUSEL_QA_REASON_CODES` (`carousel-qa-snapshot.ts:21-36`, module-private). The visual check remains a human one. This is pinned by a test that exists specifically to stop the next reader from mistaking the gate for a measurement (`carousel-qa-snapshot.test.ts:465-484`).

This is `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md` being honoured rather than waived: widening what clears a gate obliges you to state what the widened evidence does and does not establish.

## Prevention

**1. When you widen a parse, follow the value to the pixel — with a red-first test that mounts.** The regression test is `src/components/workspace/__tests__/carousel-qa-summary-panel.test.tsx`. Against the unfixed panel it fails with the real `TypeError`; against the fix, 4 of 4 pass. Note what it feeds in: the exact five-field object the reader returns, not a hand-idealised fixture.

```tsx
/** Exactly what `readCarouselQaFromCarouselCopy` returns for an `ai_reference` row: five fields. */
const SUMMARY_ONLY = {
  status: 'needs_review',
  renderedCount: 5,
  expectedCount: 5,
  reasonCodes: ['ai_generated_whole_slide', 'exact_copy_ocr_pending'],
  safeSummary: 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.',
}

it('says plainly that there are no per-slide measurements, rather than inventing them', async () => {
  mountWith(SUMMARY_ONLY)
  expect(await screen.findByText(/no per-slide measurements to show/)).toBeInTheDocument()
  // `palette undefined` / `snapshot vundefined` must never reach the operator.
  expect(screen.queryByText(/palette/)).not.toBeInTheDocument()
  expect(screen.queryByText(/snapshot v/)).not.toBeInTheDocument()
  // And it is NOT the "older render" message — this render is current, it is just unmeasurable.
  expect(screen.queryByText(/No versioned QA snapshot/)).not.toBeInTheDocument()
})
```

The negative assertions carry as much weight as the positive one. Negative-control the test by reverting the panel and confirming it goes red — a panel test that mounts the fixed component only proves the component renders.

Two jsdom traps when adding to this file (session history): the panel renders the phone and desktop treatments **simultaneously**, so a query that matches both throws on ambiguity — scope to one treatment or assert on text that appears once. And `ContentDetailPanel` has many render sites with no shared test helper, so a prop or type change there is a mechanical multi-site edit.

**2. Never accept "`tsc` is clean" as safety evidence across a serialization boundary.** Grep the path first. If the value passes through `NextResponse.json`, an `as unknown as`, `JSON.parse`, a `postMessage`, or a jsonb column, the compiler has checked a declaration, not a payload:

```bash
rg "as unknown as|NextResponse.json\(" src/app/api/content-feed/\[id\]/detail/route.ts
```

**3. Ask who else already believes this shape.** Before changing what a server returns, grep the client for code that *special-cases* the shape you are about to start sending:

```bash
rg -n "setQa|carouselQa|qaSnapshot" src/components src/app/api
```

**4. Verify the shape in production data, not just the count.** The gate fix was verified by counting how many rows became approvable (259). That number would have been identical with the panel broken. The second pass counted **shape coherence** — for every object the shipped reader returns on real rows, assert it either has both `slides` and `paletteStatus` or neither:

```ts
// 0 of 273 returned objects were in an incoherent shape. (273 = the 277 gated rows minus
// the 4 carrying no readable evidence at all, where the reader returns null and there is no
// shape to check.)
const qa = readCarouselQaFromCarouselCopy(row.carousel_copy)
if (!qa) continue
if (('slides' in qa) !== ('paletteStatus' in qa)) incoherent.push(row.id)
```

Run it with the *shipped* predicates imported from the module, not a reimplementation in the script — a hand-written copy of the reader verifies your script, not your code.

**5. One projection, one home, failing closed on version.** Three near-copies of the same five-field read is how a version guard gets added to one of them. When a schema carries a `version` literal and its subset schema does not, the subset reader **must** check the version explicitly or the subset silently becomes a downgrade path.

**Open gap as of PR #791:** only two of the three converged. The agent's checkpoint read still parses `carouselQaSummarySchema` directly (`src/lib/agent/effects/handlers/content.ts:1277`) and therefore carries **no version guard** — PR #791 never touched that file. The principle above is stated, not yet fully achieved; route that call site through `readCarouselQaSummary` when next in the area.

**6. A gate reader that can return `null` for more than one reason must distinguish them.** "No evidence yet" and "evidence I cannot parse" are different states with different remedies, and collapsing them is what made re-rendering — the documented remedy — reproduce the block.

**Also stated rather than achieved.** PR #791 shrank the population this strands but did not separate the two meanings: `readCarouselQaFromCarouselCopy` still answers `null` for a missing snapshot and for one stamped with a version it does not know (`src/lib/content/carousel-qa-snapshot.ts:493`, `:541`). The same conflation is sitting unshipped in the §15 gate's `guideline_unjudged`, which covers both "nobody checked" and "the answer is unreadable" — see Related.

**7. A fixture cannot prove reachability.** Spreading a reason code onto a test object proves the reason-code list works; it says nothing about whether the producing code ever runs on that path. If you are asserting a safety guarantee, assert the producer is reachable — or write the test that says plainly it is not, the way `carousel-qa-snapshot.test.ts:465-484` does.

**8. Close the loop in the browser on real data.** The last verification was a click-through: open a previously blocked carousel, confirm the panel renders "5/5 slides", approve it end to end, and confirm `review_status: approved` landed in the database. Both halves of this bug were invisible to the layer above.

## Related Issues

- `docs/solutions/conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md` — **the complementary half.** Same superset/subset topology, opposite mode. The distinction is load-bearing and easy to miss: that doc's pair is a spread into a fresh `z.strictObject`, which **throws** `unrecognized_keys` (fail loud); this one is `.extend()` over a default `z.object()`, which **strips** and returns a truncated object with no error at all. `.extend()` inherits the base's unknown-key mode; a spread lets you pick it — and nobody reads which one they got.
- `docs/solutions/logic-errors/editorial-guideline-version-history-select-strip-undefined-url-2026-05-12.md` — near-twin on mechanism in another subsystem: a subset read, an `as <FullType>` cast at the boundary, and a consumer dereferencing a field that is not there.
- `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md` — the rule the widening had to be argued against; see the caveat above.
- `docs/solutions/conventions/a-hash-that-binds-two-seams-must-be-tested-across-both.md` — why reader-only tests stayed green over a broken render.
- `docs/solutions/conventions/an-optional-declaration-still-passes-the-field-through.md` — the fail-closed-on-narrowing discipline behind the `version` guard.
- `docs/solutions/logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md` — same class: a reader correct only while the shape space was frozen.
- `docs/solutions/conventions/a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md` — the presence rule this is the corollary to: that doc owns *when a surface may speak*, this one owns *what you are holding when you do*. Same panel, same detail route.
- `docs/solutions/architecture-decisions/section-15-publish-gate-design-and-why-it-has-not-shipped.md` — identified this exact fleet-wide-block risk for the §15 gate and closed it there; ENG-197 then produced it for real.
- PR #791 (merged 2026-09-04), Linear ENG-526, reported as QA-028.

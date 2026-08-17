---
title: "An auto-growing textarea inside a fixed-height panel grows out of its sibling's scroll region, not the pane"
date: 2026-08-16
category: ui-bugs
module: "src/components/ui/growing-textarea.tsx, src/components/ai-videos/VideoGeneratorForm.tsx, src/components/ai-images/ImagePromptBar.tsx"
problem_type: ui_bug
component: frontend_stimulus
symptoms:
  - "A long prompt in the AI Videos / AI Images studios shrinks the settings band from ~380px to ~160px on a 900px-tall window — aspect ratio, duration and resolution collapse into a strip about two controls tall, reachable only by scrolling it"
  - "The left pane's height is fixed (h-[calc(100vh-80px)]) and the settings band is the only flexible one (flex-1 overflow-y-auto min-h-0), so every pixel the prompt grows is taken out of the settings, never out of the pane"
  - "ImagePromptBar's pinned Generate button hangs 58px below the fold: its root was flex flex-col h-full while sitting below the model selector in the panel's flex column, so it was a full panel tall starting 58px down"
  - "Nothing automated caught it — type-check clean, full unit suite passing, production build clean; a human smoke-testing the preview deploy found it"
root_cause: config_error
resolution_type: code_fix
severity: high
related_components:
  - "src/components/ai-videos/AiVideoStudio.tsx"
  - "src/components/ai-images/AiImageStudio.tsx"
  - "src/components/ui/growing-textarea.test.tsx"
tags:
  - growing-textarea
  - flex-layout
  - fixed-height-panel
  - overflow-scroll
  - max-height
  - ai-videos
  - ai-images
  - shared-component-blast-radius
---

# An auto-growing textarea inside a fixed-height panel grows out of its sibling's scroll region, not the pane

## Problem

PR #572 replaced the prompt and composer `<textarea>`s across the app with a new `GrowingTextarea` (`src/components/ui/growing-textarea.tsx`) that measures its own content and grows between `minRows` and `maxRows`, then scrolls and offers a full-size editor behind a ⤢ button. Thirty-one boxes moved over in one pass, across 32 files. Fixed-height boxes outside that scope were deliberately left (`src/components/workspace/RejectDialog.tsx`, `src/components/compliance/ApprovalQueue.tsx`, the marketing enquiry form and others). That part of the PR worked, was browser-smoke-tested, and is not the subject of this doc.

The regression it caused is. The AI Videos and AI Images studio left panels were both built as **three fixed bands inside a pane of fixed height**:

1. the prompt band — no scroll of its own,
2. the settings band — the only scroller, `flex-1 overflow-y-auto min-h-0`,
3. the Generate button — pinned at the bottom.

The pane those bands live in is `h-[calc(100vh-80px)]` (`src/components/ai-videos/AiVideoStudio.tsx:437`, `src/components/ai-images/AiImageStudio.tsx:270`). Its height is fixed, and only band 2 flexes. That is the whole mechanism: **in a fixed-height flex column with exactly one flexing child, every pixel any other child gains is taken directly out of that child.** The prompt band was previously a constant three rows, so the arrangement was stable. Giving the prompt the ability to grow turned band 1 into a variable-height sibling, and band 2 became the pool it drew from.

Measured on a roughly 900px-tall window during the session that found it, the settings band fell from about 380px to about 160px once the prompt was filled. Aspect ratio, duration and resolution — the controls that decide what the run produces and what it costs — ended up in a strip roughly two controls tall. The user could still generate a video; they just could not see what they were about to pay for.

The second-order point, and the reason this is worth writing down: **nothing automated caught it, and nothing automated could have.** Per this session's verification runs, `tsc --noEmit` was clean, 6,926 unit tests passed, and the production build succeeded. The regression surfaced only when a human opened the preview deployment, typed into the prompt, and said the settings area was too small to use. Every gate the repo owns inspects types, module behaviour, or bundle validity. None renders the page at a real viewport height, and the defect exists *only* as rendered geometry at a real viewport height.

## Symptoms

- After typing or pasting a long prompt in the AI Videos or AI Images studio, the settings area below it collapses to roughly 160px. The taller the prompt, the smaller the settings.
- The collapse is proportional and silent: no error, no console warning, no layout-shift jump. The panel looks intentional; it just looks intentionally cramped.
- In the AI Images studio specifically (a separate, pre-existing defect found in the same area), the pinned **Generate** button sits about 58px below the visible bottom of the panel and **cannot be scrolled to** — pinned elements are outside the scroll flow, so no gesture brings it into view.
- Every automated gate is green. The only detector is a human looking at a rendered page.

## What Didn't Work

**The existing gates, all of them.** This is the finding, not a preamble to it. Type-checking cannot see it because the types were never wrong — a `className` string is a valid `className` string whether it produces a usable panel or an unusable one. The unit suite cannot see it because jsdom has no layout engine: the `GrowingTextarea` specs work by stubbing `scrollHeight` from the value's line count (`src/components/ui/growing-textarea.test.tsx:29`), which is exactly the right instrument for "does the component compute the height it says it computes" and exactly the wrong one for "what does that height do to the element next to it". The production build never renders a page at a viewport.

**Mutation-testing the component harder would not have helped either** — the sharpest version of the lesson, because the component's specs *were* mutation-tested and they *did* hold. Per this session's runs: removing `value` from the resize dependency array failed 3 specs, removing the `maxRows` clamp failed 2, and ignoring the CSS max-height failed 1. That is a genuinely non-vacuous suite. It is still structurally incapable of catching this bug, because the bug is not a property of the component. `GrowingTextarea` did precisely what it was asked to do at every call site. The defect lives in the relationship between the component's new height behaviour and an ancestor five levels up that neither the component nor its tests have ever heard of. **A component test can only ever be as wide as the component; sibling squeeze is an ancestor property.**

**Expressing the cap as a smaller `maxRows` does not solve it.** The natural first reach is to lower the ceiling — 14 rows is too many, make it 6. This fails on its own terms: `maxRows` is a **line count**, and a line count cannot express the constraint that actually matters, which is "no more than about half of this panel". A line count has no access to the viewport height, so any value chosen is correct at exactly one window size. Six rows that leave room for the settings on a 1440px monitor still bury them on a 768px laptop, and a value tuned for the laptop wastes half the prompt on the monitor. The constraint is proportional to the container; the knob was absolute.

**Testing at more viewport heights would not have caught it either** (session history). The pre-existing checklist in `docs/solutions/architecture-decisions/ai-studio-horizontal-panel-layout-restructure.md` already says "test at multiple viewport heights — verify zones don't collapse". That is the closest thing the repo had to a guard, and it provably does not fire here: the collapse came from a **content-height change at a fixed viewport**, not from a viewport change. The checklist needs a content-growth item, not a viewport item.

## Solution

Three changes, all in the same PR as the regression, before merge.

**1. Merge bands 1 and 2 into a single scroll region.** The prompt and the settings now live inside one `flex-1 overflow-y-auto min-h-0` wrapper (`src/components/ai-videos/VideoGeneratorForm.tsx:675`, `src/components/ai-images/ImagePromptBar.tsx:171`), with Generate left pinned outside it. A tall prompt now pushes the settings **down** — off the first screenful, recoverable with one scroll — rather than **squeezing** them. The distinction matters: pushed-down content is still full-size and usable once reached; squeezed content is permanently degraded no matter what the user does.

**2. Teach `GrowingTextarea` to honour a CSS `max-height`, and cap both prompts proportionally.** Since `maxRows` cannot express a viewport-relative ceiling, the component now also reads `getComputedStyle(el).maxHeight` and clamps to whichever ceiling is tighter (`src/components/ui/growing-textarea.tsx:140-143`):

```ts
const cssMax = parseFloat(cs.maxHeight)
if (Number.isFinite(cssMax) && cssMax > 0) {
  maxHeight = Math.min(maxHeight, cssMax)
}
```

The leverage: **computed style resolves `vh` and `%` to pixels before you read it.** The component does not need the viewport height, a resize listener, or a new prop — the browser has already done the arithmetic by the time `getComputedStyle` returns. The caller expresses "no more than about half the panel" as one Tailwind class. The `Number.isFinite` guard is what keeps every other call site unaffected: an absent `max-height` computes to `none`, `parseFloat` returns `NaN`, and the clamp is skipped, so `maxRows` alone still governs the other boxes.

Two specs pin both directions: `src/components/ui/growing-textarea.test.tsx:248` asserts a CSS max-height caps growth *below* `maxRows`, and `:262` asserts an absent max-height leaves `maxRows` in charge.

**3. Fix the pre-existing `h-full`-below-a-sibling overhang in the image panel.** `ImagePromptBar`'s root was `flex flex-col h-full` while sitting *below* the model selector inside the panel's flex column — the selector renders at `src/components/ai-images/AiImageStudio.tsx:274` and the bar immediately after at `:276`. `h-full` resolves against the parent's **full** height, not the height remaining after earlier siblings, so the bar was as tall as the entire panel while starting 58px down. Its pinned Generate button hung 58px below the fold, unreachable. The root is now `flex flex-col flex-1 min-h-0` (`src/components/ai-images/ImagePromptBar.tsx:167`).

Note the asymmetry that made this image-studio-only: `VideoGeneratorForm`'s root is still `flex flex-col h-full` (`src/components/ai-videos/VideoGeneratorForm.tsx:667`) and that is correct, because in `AiVideoStudio` the form is the sole child of its panel. **The same class is right in one panel and wrong in the other; only the sibling context distinguishes them.**

## Why This Works

**The merged scroll region changes what "not enough room" costs.** In the three-band arrangement, the pane's fixed height was a budget and band 2 was the only line item that could absorb a change, so the settings paid for the prompt one-for-one. With prompt and settings inside a single scroller, the scroller's content height is free to exceed its box; the overflow goes to scroll rather than to a sibling. The settings never shrink because nothing competes with them for a fixed allocation any more — they are simply further down. Generate stays pinned outside the scroller precisely because it is the one control that must never require a scroll to reach.

**The CSS max-height clamp works because it moves the constraint into the coordinate system the constraint lives in.** "Half the panel" is viewport-relative; `maxRows` is line-relative. No value of the second can express the first across window sizes, so the fix is not a better number but a second, differently-denominated ceiling — and `Math.min` of the two means neither can be violated.

**The clamp is safe to add globally because it is opt-in by absence.** No existing call site had a `max-height`, so the clamp is a no-op for them. A caller opts in by adding one class, and the ceiling that class implies can only ever be *tighter* than `maxRows`, never looser.

**The measurement loop tolerates the new ceiling without oscillating.** `measure()` sets `height: auto`, reads `scrollHeight`, and clamps between `minHeight` and `maxHeight` (`src/components/ui/growing-textarea.tsx:145-152`); the layout effect re-runs on `value` and on `overflowing` (`:159-161`), and the comment at `:156-158` records why that second dependency cannot loop — showing ⤢ adds right padding, padding only makes content taller, so the pass is monotone. Adding a tighter `maxHeight` lowers a bound the loop already respected; it does not introduce a new feedback path.

**`flex-1 min-h-0` is right where `h-full` was wrong** because `flex-1` is defined in terms of *remaining* free space along the main axis — exactly the quantity a second-or-later child needs — while `h-full` (`height: 100%`) is defined against the parent's full content box and is blind to siblings that consumed space above it. `min-h-0` is the necessary companion: a flex item's default `min-height: auto` refuses to shrink below its content, which would reinstate the overrun as soon as content grows.

## Prevention

**The generalizable rule: making a child's height dynamic inside a fixed-height panel silently reallocates space away from its siblings. Audit the ancestors before shipping the child.** This is not a fact about textareas. It applies to any change that turns a constant-height element into a variable-height one — an expanding accordion, a chip list that wraps to a second line, a validation message appearing under a field, a preview thumbnail, a growing composer. If the enclosing panel's height is fixed and exactly one sibling flexes, that sibling is the account being debited, and nothing in the type system, the test suite, or the build will name it.

**Before merging a change that makes an element's height dynamic, walk up the DOM to the nearest fixed-height ancestor and answer three questions.** Is there one — anything with `h-screen`, `h-full` on a sized parent, or an explicit `h-[calc(...)]`? Between that ancestor and the changed element, how many children flex? Is the changed element one of them? If the ancestor's height is fixed and the changed element is *not* the flexing child, every pixel it gains comes out of the one that is.

**The concrete diagnostic — two measurements in a real browser at a real viewport, the only place this class of bug exists.**

First, *does the pane fit the space it is in?*

```js
const r = document.querySelector('SELECTOR').getBoundingClientRect()
console.log({ top: r.top, height: r.height, bottom: r.bottom, viewport: window.innerHeight })
```

`bottom > viewport` means the pane overruns, and anything pinned to its bottom edge is clipped and unreachable rather than merely off-screen. This is exactly how ENG-307 was pinned down: `studioTop: 105, studioHeight: 584, studioBottom: 689, viewport: 664` on a 664px window, against a declared `calc(100vh - 80px)`. **A `calc()` that subtracts a header height is a claim about where the element starts; measure `top` to check the claim, because the 80 and the 105 drift apart the moment page chrome changes and nothing tells you.**

Second, *how many scroll containers does the panel have?*

```js
[...document.querySelectorAll('PANEL_SELECTOR *')]
  .filter(el => {
    const o = getComputedStyle(el).overflowY
    return (o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight
  })
  .forEach(el => console.log(el.className, el.clientHeight, el.scrollHeight))
```

More than one scroller inside a single side panel is a smell in its own right — the user must discover which region a gesture scrolls. Exactly one scroller with fixed-height siblings above it is the shape that produces this bug. The target shape is **one scroll region containing everything that can grow, plus pinned chrome outside it.**

Do both at a short viewport as well as a tall one. Roughly 700px tall is where this family starts to bite, and that is an ordinary laptop window with a browser toolbar.

**Related trap in the same family: `h-full` on any element that is not the first child of a flex column.** It overhangs by exactly the height of the siblings above it, and anything pinned to its bottom hangs that far below the fold. The tell that this is context-dependent rather than a blanket ban: `flex flex-col h-full` is still correct at `src/components/ai-videos/VideoGeneratorForm.tsx:667`, where the form is its panel's only child, while the identical class was wrong at `src/components/ai-images/ImagePromptBar.tsx:167`. **Grepping for `h-full` finds candidates, not defects — the sibling context decides.**

**When a size constraint is proportional to a container, express it in container-relative units and read it from computed style.** Guard the read with `Number.isFinite` so call sites that set no `max-height` are untouched, and take `Math.min` against the existing ceiling so the CSS route can only tighten.

**But scope viewport units to the breakpoint that owns them.**

> **Not merged, as of 2026-08-16.** PR #572 shipped the **unscoped** `max-h-[45vh]` — that is what is on `main` at `src/components/ai-videos/VideoGeneratorForm.tsx:798` and `src/components/ai-images/ImagePromptBar.tsx:194`, and what ENG-306 records. The `lg:`-scoped form described below was found while writing this doc and exists only as an uncommitted working-tree edit. Grep for it on `main` and you will not find it.

The cap was first written as an unscoped `max-h-[45vh]`, which is wrong on the mobile path: `VideoGeneratorForm` and `ImagePromptBar` are not desktop-only components — the phone branch renders `VideoGeneratorForm` inside `CreationSheet` (`src/components/ai-videos/AiVideoStudio.tsx:395-424`) — and `src/app/globals.css` states the house rule outright: "`dvh`, not `vh`: `100vh` on a mobile browser measures the viewport with the URL bar collapsed, i.e. taller than what is actually on screen". The same file also declares itself "the ONLY `env()` / `dvh` / safe-area handling in the codebase. Consume these; do not inline a second copy per component" — so inlining `45dvh` in a component is also wrong. The correct form is `lg:max-h-[45vh]`: the three-band panel the cap protects is desktop-only (`hidden lg:flex`), and below that breakpoint the sheet's own `dvh` cap governs (`.mobile-sheet-cap`, `src/app/globals.css:422-423`). **A viewport unit inherits the breakpoint assumptions of wherever the component is mounted, not the one you had in mind while writing it.**

**Watch `cn()` when adding a size class.** `VideoGeneratorForm` passes the cap through a `cn()` class array, and `globals.css` documents the hazard: `cn()` runs tailwind-merge, which de-duplicates by prefix group, so a future sibling `max-h-*` on the same element silently removes this one.

**Calibrate what the test suite is telling you.** A green suite with strong mutation coverage of a component is evidence about the component, not about the page. Both statements were true here simultaneously. When a change alters *rendered geometry*, the honest verification step is a human — or a real browser — at a real viewport, and the PR should say so, including what was **not** checked. Naming the unverified surface is what makes the gap actionable instead of invisible.

**Know the local blind spot.** Browser automation in this environment cannot set the layout viewport (`resize_window` reports success without changing it), so multi-viewport verification is an owner task performed by a human resizing a real window. That constraint is why ENG-307 was filed rather than fixed inside #572: a one-token layout change to shared page chrome that cannot be checked across sizes is worse than a filed ticket.

## Known open tail

- **The un-audited blast radius is about 32 files; only the two studio panels were checked for sibling squeeze.** `GrowingTextarea` is imported directly by 11 components plus the shared `Textarea` wrapper (`src/components/ui/textarea.tsx`), and any call site passing `maxRows` through that wrapper renders a growing box — 32 files outside the shared UI directory do. `src/components/workspace/ChatPanel.tsx`, `AgentTaskInputCard.tsx`, `ContentDetailPanel.tsx`, `src/components/ai-videos/useRefinementChat.tsx`, `src/components/library/YouTubePostModal.tsx` and `src/components/video/VideoStudio.tsx` all sit in banded or fixed-height containers and were not re-checked. The chat composer was capped at ~12 rows deliberately, but the others inherit whatever their container allows.
- **The `lg:` scoping of the prompt cap is unmerged** — see the Prevention note above. `main` still carries the unscoped `max-h-[45vh]`, which over-measures on the phone path.
- **ENG-307** — both studio shells declare `h-[calc(100vh-80px)]` but start 105px down, overrunning the viewport by 25px and clipping the pinned Generate button below roughly a 690px window. Pre-existing on `main`.
- **Studio height constants are not uniform** (session history): Videos and Images use `h-[calc(100vh-80px)]`; AI Avatars uses `h-[calc(100vh-4rem)]`; Story Studio has an extra scroll container the others lack. Any generalization of the one-scroll-region fix must account for both.

## Related Issues

- ENG-306 — the growing-textarea work this regression shipped inside.
- ENG-307 — the 25px shell overrun, deliberately deferred.
- [`docs/solutions/architecture-decisions/ai-studio-horizontal-panel-layout-restructure.md`](../architecture-decisions/ai-studio-horizontal-panel-layout-restructure.md) — **now partly stale**: it created the three-band structure this fix dismantled, and its layout diagram, its `w-[340px]` note (Videos is `w-[380px]`), its "3-zone left panel" descriptions and its viewport-height checklist item all describe a shape that no longer exists. Read it with this doc beside it.
- [`docs/solutions/best-practices/semantic-token-remap-breaks-affordance-consumers.md`](../best-practices/semantic-token-remap-breaks-affordance-consumers.md) — the same failure class one layer up: a shared primitive changes, every reference stays type-valid, and consumers break in a role-dependent way that CI cannot see. Note one divergence — its rule — "do not re-edit the shared token (other consumers may depend on its new value)" — is not what happened here; extending `GrowingTextarea` with an opt-in-by-absence clamp was the correct move precisely because it could not alter existing consumers.
- [`docs/solutions/ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md`](./ai-studio-left-panel-clipping-behind-sidebar.md) — an earlier layout defect in these exact four components, caused by negative margins rather than sibling squeeze. Shares the files and nothing else, but worth reading before touching these panels.
- [`docs/solutions/ui-bugs/chat-panel-width-collapse-wrapper-div.md`](./chat-panel-width-collapse-wrapper-div.md) — the width-axis cousin: an element sized against a parent that does not supply the dimension.

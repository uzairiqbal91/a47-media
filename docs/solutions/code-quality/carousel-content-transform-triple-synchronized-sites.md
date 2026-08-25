---
title: "Carousel Content Transformations Live in Three Synchronized Sites"
category: code-quality
tags: [carousel, figma-templates, end-slide, duplication, shared-helper, code-review, pr-201, pr-202]
module: Carousel / Figma Templates
symptom: "End-slide CTA override logic copy-pasted across server render, client display, and editor bridge with 'same logic as...' comments — the code announcing its own duplication"
root_cause: "Carousel renders in three places that must produce identical output (server compose, live preview, editable canvas); no shared helper module existed, so the first end-slide transformation landed as three synchronized copies"
date_resolved: 2026-04-19
pr: "#201, #202"
severity: medium
---

# Carousel Content Transformations Live in Three Synchronized Sites

## Problem

PR #201 introduced an end-slide CTA override: for templates whose name matches `/end[_\s-]?slide/i`, force the headline to the template default and map AI-generated `cta_text` into `subtitle`, padding short CTAs to at least ~8 words. The identical logic appeared in three files:

1. `src/app/api/runs/[id]/render-figma-slides/route.ts` — server-side compose pipeline (what ships in the final rendered PNG)
2. `src/components/figma/FigmaSlideDisplay.tsx` — client-side live preview on the create/history screens
3. `src/lib/carousel/carousel-layer-bridge.ts` — converts DB carousel_copy into `Layer[]` for the Konva editor

Each copy contained the same regex, the same `< 8 words` threshold, and the same literal string `' and stay updated on the latest stories'`. The PR even had matching comments that said `// same logic as render-figma-slides/route.ts and carousel-layer-bridge.ts`.

## Root Cause

Carousel rendering fans out to three sites that must agree pixel-for-pixel:

- **Server render** produces the final exported PNG for social posting.
- **Client display** shows a live Konva preview in FinalContentDisplay.
- **Editor bridge** produces the editable Layer[] the user drags around.

All three read the same `content` dict (text values keyed by layer inputName) but none shared a content-transformation module. When the end-slide override was needed, the first implementation got copied twice. Future edits (new CTA rules, new template categories with similar overrides) would silently drift across the three sites.

## Solution

Extract a shared helper with the regex, padding rule, and override pass in one place.

### 1. Shared helper

`src/lib/carousel/end-slide.ts`:

```ts
const END_SLIDE_NAME_REGEX = /end[_\s-]?slide/i
const CTA_MIN_WORDS = 8
const CTA_FALLBACK_SUFFIX = ' and stay updated on the latest stories'

export function isEndSlide(templateName: string): boolean {
  return END_SLIDE_NAME_REGEX.test(templateName)
}

export function padCta(cta: string): string {
  if (!cta) return cta
  if (cta.split(/\s+/).length >= CTA_MIN_WORDS) return cta
  return cta.replace(/\.?\s*$/, '') + CTA_FALLBACK_SUFFIX
}

export function applyEndSlideOverrides(
  template: { name: string; layers: readonly { type: string; inputName?: string | null; textContent?: string | null }[] },
  content: Record<string, string>,
): Record<string, string> {
  if (!isEndSlide(template.name)) return content
  const result = { ...content }
  for (const layer of template.layers) {
    if (layer.type !== 'text' || !layer.inputName) continue
    if (layer.inputName === 'headline' && layer.textContent) {
      result.headline = layer.textContent
    } else if (layer.inputName === 'subtitle') {
      result.subtitle = padCta(result.cta_text || result.subtitle || layer.textContent || '')
    }
  }
  return result
}
```

### 2. Callsite pattern

All three sites now use the same one-liner, applied before any layer-lookup logic:

```ts
// render-figma-slides/route.ts — server compose
const slideContent = applyEndSlideOverrides(template, (slide.content || {}) as Record<string, string>)

// FigmaSlideDisplay.tsx — client preview
const displayContent = applyEndSlideOverrides(template, normalizedContent)

// carousel-layer-bridge.ts — editor bridge
const content = applyEndSlideOverrides(template, normalizeFigmaSlideContent(slide.content || {}, inputLayers))
```

Net LOC: ~60 deleted across the three sites, ~60 added in the new helper. Same line count, but the semantic win is that the regex + padding rule + override dispatch now has exactly one definition.

## Prevention

1. **Whenever you write content-transformation logic for a carousel slide, put it in `src/lib/carousel/` and import it from all three sites.** The three sites are:
   - `src/app/api/runs/[id]/render-figma-slides/route.ts` (loop over `slides`, builds `values: Record<layerId, string>`)
   - `src/components/figma/FigmaSlideDisplay.tsx` (builds `values: Record<layerId, string>` for Konva preview)
   - `src/lib/carousel/carousel-layer-bridge.ts` (`carouselSlideToLayers` — converts DB content to editable Layer[])

2. **If a PR adds logic to one site and comments "same as X"**, the PR is telling you to extract. Don't merge it as-is. Either extract first, or file an immediate follow-up (as we did in #202).

3. **Name and comment the constants once**, not three times. `CTA_MIN_WORDS = 8` with a comment on why. Magic numbers drifting across files produce subtle rendering differences between server export and client preview.

4. **Future shared transformations worth watching for**: text normalization (case, quote smartening), layer-visibility rules, brand-kit substitution, any template-category-specific override (`/hero[_\s-]?slide/i`, `/quote[_\s-]?slide/i`, etc). Each of these is a candidate for the same pattern.

5. **Code review rule**: if a diff touches any two of the three carousel render sites with structurally similar blocks, request an extraction before approving.

## Related Lessons

- **Drop `= null` cargo cult**: `let composedBuffer: Buffer | null = ...; composedBuffer = null` after upload was in the same PR. V8 GC collects bindings at scope exit without hints. Use `const` and let scope do its job.
- **Clear refs on every exit path in hook callbacks**: `handleDragEnd` early-returned on `!interactive || !onLayerChange` without clearing `dragStartRef.current`. Self-heals on next `dragStart`, but a cancelled/no-op drag could leak state. Pattern: read ref into local, null the ref, then branch.
- **RAF-debounce layout-thrashing handlers**: `autoResize` that does `el.style.height = 'auto'; el.style.height = ${el.scrollHeight}px` in an `onChange` handler forces synchronous reflow per keystroke. Wrap in `requestAnimationFrame` with a cancel on unmount.

## Cross-references

- PR #201 — original end-slide CTA fix (introduced the three-site duplication)
- PR #202 — this extraction (follow-up from PR #201 code review)
- `src/lib/carousel/end-slide.ts` — the shared helper module
- `docs/solutions/code-quality/wizard-component-refactoring-type-safety-duplication.md` — adjacent lesson on extracting shared abstractions after organic growth
- `docs/CAROUSEL.md` — carousel rendering pipeline reference (mention this module under "content transformations")

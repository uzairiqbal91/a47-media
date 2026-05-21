---
title: "Re-tokenizing a Brand Color Must Sweep Hardcoded Literals, Not Just Token Definitions"
date: 2026-05-21
problem_type: best_practice
component: frontend
root_cause: config_error
resolution_type: code_fix
severity: medium
category: best-practices
tags:
  - design-tokens
  - color-migration
  - rebrand
  - tailwind
  - css-variables
  - hardcoded-values
summary: >
  A brand-color rebrand that repoints CSS variables and Tailwind tokens does NOT
  reach the same color hardcoded as literals elsewhere — rgba() shadow tints and
  data-viz hex arrays. Always grep the whole codebase for every literal form
  (hex AND rgb/rgba) of the old color, not just the token definitions.
---

# Re-tokenizing a Brand Color Must Sweep Hardcoded Literals, Not Just Token Definitions

## Context

During the May 2026 master-design-system migration, the brand colors changed: coral `#FF3C51`→`#ED2740`, navy `#12122E`→`#1A1D34`. The plan's stated approach was a clean **token-level repoint** ("touches every copy… coral/navy live in four places") and an explicit risk-mitigation of **"no per-file edits"** to keep the dashboard re-skin's blast radius small.

That assumption was wrong about the surface area. The four "places" were only the token *definitions* (`--a47-*` and `--marketing-*` raw hex in `globals.css`, the shadcn HSL triplets, and `colors.a47` in `tailwind.config.ts`). A repoint of those leaves untouched **every place the same color is written as a literal** — which a `grep` for the token names never finds.

## Guidance

When migrating a tokenized color, **after** repointing the token definitions, grep the entire `src/` for *every literal form* of the OLD color and triage each hit:

```bash
# hex form (both cases)
grep -rin '#FF3C51\|#12122E' src/
# rgb/rgba form — the SAME color, invisible to a hex grep and to a token repoint
grep -rn '255,60,81\|255, 60, 81' src/   # #FF3C51 as rgb
```

In this migration the literal grep surfaced **~22 files** the token repoint could not reach, in three categories — triage by category, do not blanket-replace:

1. **UI chrome shadow tints** — `rgba(255,60,81,…)` glows on `button.tsx`, auth pages, etc. → swept to the new coral rgb (`237,39,64`). These are the brand color, just expressed as rgba for a shadow.
2. **Dashboard data-viz hex** — recharts series colors, lens icon palettes (`#FF3C51`/`#12122E`). → swept to the new brand hex (these ARE the documented data-viz palette).
3. **Generation / parity values** — carousel render colors (`template-layers.ts`), figma/social/AI template-generation defaults. → **LEFT untouched.** These bake brand color into *generated output*, a separate decision (analogous to the carousel-font render-parity contract). Changing them alters artifacts, not the app skin.

Keep the originals local and verify after: `grep` the swept files for zero remaining old values, and `grep` the parity files to confirm they were preserved.

## Why This Matters

A token repoint that misses literals ships a **half-migrated, visibly inconsistent** UI: the primary `button.tsx` renders the new coral (`bg-primary`) while its own shadow glow is still tinted with the old coral, and dashboard charts plot the old `#FF3C51` next to new-coral buttons. None of this is caught by `tsc`, unit tests, or a grep for the token names — only a literal sweep + a rendered review finds it.

The deeper point: **"repoint the token" and "migrate the color" are not the same scope.** The token system only governs values that *go through* it. Anyone who hardcoded a literal (or expressed the color in a different notation like rgba) opted out of the token system, so the migration must reach them explicitly.

## When to Apply

Any change to a value that *should* be centralized but historically wasn't fully: brand color rebrands, spacing-scale changes, font swaps where arbitrary `font-['…']` usages exist, radius changes, etc. The same pattern recurred in the font half of this same migration — arbitrary `font-['Saira_Semi_Condensed']` and `font-['Montserrat']` usages had to be swept to `font-display`/`font-sans` before the loaders could be removed.

## Examples

Before (token repoint only — what the plan assumed was sufficient):
```css
/* globals.css :root */
--primary: 352 85% 54%;   /* was 353 100% 62% — #ED2740 */
--a47-red: #ED2740;       /* was #FF3C51 */
```
…but `button.tsx` still shipped:
```tsx
shadow-[0px_10px_15px_rgba(255,60,81,0.2)]   // old coral, untouched by the repoint
```

After (literal sweep, triaged):
```tsx
shadow-[0px_10px_15px_rgba(237,39,64,0.2)]   // new coral
```
```tsx
// LibraryAnalytics.tsx — data-viz hex swept to the documented palette
const SERIES = { video: '#ED2740', audio: '#1A1D34' }
```
```ts
// template-layers.ts — LEFT as-is (generated carousel output, parity contract)
fillColor: '#FF3C51'
```

**Checklist for the next color/token migration:**
- [ ] Repoint token definitions (CSS vars, Tailwind config, shadcn HSL).
- [ ] `grep` `src/` for the OLD value in **every notation**: hex (both cases) and rgb/rgba.
- [ ] Triage hits: UI chrome / data-viz (sweep) vs generation-parity (leave, document why).
- [ ] Re-grep swept files (zero old values) and parity files (preserved).
- [ ] Rendered review — the inconsistency is invisible to `tsc` and unit tests.

See also: `docs/solutions/best-practices/2026-03-25-marketing-design-tokens-extraction.md` (the namespace-separation rationale these tokens follow).

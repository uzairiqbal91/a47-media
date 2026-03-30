---
title: "Marketing Design Tokens — Minimal Extraction from Figma Hex Values"
date: 2026-03-25
problem_type: best_practice
component: frontend_stimulus
root_cause: config_error
resolution_type: code_fix
severity: medium
category: best-practices
tags:
  - design-tokens
  - tailwind
  - css-variables
  - marketing-pages
  - figma-to-code
summary: >
  Existing shadcn HSL tokens didn't match Figma hex values. Created marketing-specific
  CSS variables using exact hex values instead of reusing mismatched shadcn tokens.
---

# Marketing Design Tokens — Minimal Extraction from Figma Hex Values

## Problem

Marketing pages used 50+ hardcoded hex values. The audit scored Theming at 1/4. Needed to tokenize the 8 most-used colors for maintainability without breaking visual parity.

## Root Cause

The existing shadcn semantic tokens (`--muted`, `--background`, `--muted-foreground`) use HSL values that produce **different** colors than the Figma hex values used in marketing pages:

| Token | HSL Produces | Figma Hex | Difference |
|-------|-------------|-----------|------------|
| `--muted: 240 6% 93%` | `#ECECEE` | `#EAEBF2` | More blue in Figma |
| `--background: 210 20% 98%` | `#F9FAFB` | `#FAFAFC` | Close but different hue |
| `--muted-foreground: 240 5% 47%` | `#72727E` | `#4E5068` | Significantly darker/bluer |

Blindly replacing `bg-[#EAEBF2]` with `bg-muted` would shift colors visibly.

## Solution

Created marketing-specific CSS variables using exact hex values:

```css
/* globals.css :root */
--marketing-red: #FF3C51;
--marketing-navy: #12122E;
--marketing-bg: #FAFAFC;
--marketing-surface: #EAEBF2;
--marketing-surface-light: #F5F6FC;
--marketing-text-secondary: #4E5068;
--marketing-text-tertiary: #7D7F91;
--marketing-border: #DADBE5;
```

```ts
// tailwind.config.ts
marketing: {
  red: 'var(--marketing-red)',
  navy: 'var(--marketing-navy)',
  bg: 'var(--marketing-bg)',
  surface: 'var(--marketing-surface)',
  'surface-light': 'var(--marketing-surface-light)',
  'text-secondary': 'var(--marketing-text-secondary)',
  'text-tertiary': 'var(--marketing-text-tertiary)',
  border: 'var(--marketing-border)',
},
```

Usage: `bg-marketing-red`, `text-marketing-navy`, `bg-marketing-surface`, etc.

**Not tokenized** (intentionally): Section-specific accent colors (#F4EDFF, #FFEEED, #E4F1F3, #D5BAFF, #FFF6AA) and rgba shadow values.

## Why This Works

Using exact hex values in CSS variables (not HSL conversion) guarantees pixel-perfect visual parity. The marketing-* namespace avoids collision with shadcn tokens used in dashboard pages. Future color changes only need updating in one place (globals.css).

## Prevention

1. **Always verify HSL accuracy before reusing shadcn tokens** — convert the target hex to HSL and compare with the token's HSL. If they differ, create a domain-specific variable.
2. **Use hex in CSS variables for marketing tokens** — HSL conversion introduces rounding errors for colors that must match Figma exactly.
3. **Namespace domain-specific tokens** — `marketing-*` keeps them separate from `primary`, `muted`, etc.
4. **Only tokenize high-frequency colors** — 8 colors covered 90% of occurrences. Section accents stay inline.

## Related Documentation

- [Responsive patterns](2026-03-25-marketing-pages-mobile-responsive-patterns.md) — companion doc covering the responsive overhaul
- [Figma-first build decision](../architecture-issues/nextjs-marketing-route-group-figma-first-build.md) — original "never use semantic tokens" rule (now overridden)

---
title: "Some 'Raw Hex' Colors Are String-Concatenated for Alpha — Don't 'Tokenize' Them to CSS Variables"
date: 2026-05-24
problem_type: best_practice
component: frontend
root_cause: design_constraint
resolution_type: guidance
severity: medium
category: best-practices
tags:
  - design-tokens
  - color-migration
  - tailwind
  - css-variables
  - inline-style
  - alpha-channel
  - false-positive
summary: >
  A hardcoded hex color is not always a token-bypass to "fix". When the value is
  consumed via string concatenation to build an alpha channel (e.g.
  `${color}15`) or fed to a non-Tailwind inline `style`, it MUST stay a raw hex
  literal — substituting `var(--editorial-teal)` produces invalid CSS
  (`var(--editorial-teal)15`) and the style silently no-ops. tsc and the Tailwind
  build do not catch it; only a rendered review does.
---

# Some "Raw Hex" Colors Are String-Concatenated for Alpha — Don't "Tokenize" Them

## Context

During the PR #243 editorial color sweep (decorative purple/violet → editorial
tokens), a reviewer flagged `FormatPreviewCard.tsx`'s `FORMAT_VISUALS` entries
for using raw hex (`color: '#0E4A5C'`, `color: '#9A3818'`) instead of the
`editorial-teal` / rust CSS-variable tokens that resolve to those same values.
On its face this looks like a textbook token-bypass — the kind of thing the
[color-migration best practice](2026-05-21-rebrand-color-migration-hardcoded-literals.md)
tells you to sweep. It is a **false positive**, and "fixing" it breaks rendering.

## The trap

`FormatPreviewCard` does not apply `visual.color` as a Tailwind class. It builds
an inline `style` and **concatenates a two-char hex alpha suffix** onto the value:

```tsx
// src/components/wizard/right-panels/FormatPreviewCard.tsx
<div style={{ backgroundColor: `${visual.color}15` }}>   {/* #0E4A5C + "15" => #0E4A5C15  (~8% alpha) */}
  <IconComponent style={{ color: visual.color }} />       {/* full-opacity icon */}
</div>
```

`#0E4A5C15` is an 8-digit hex (RRGGBBAA) — a valid CSS color giving a faint tint.
If you "tokenize" `visual.color` to `var(--editorial-teal)`, the same template
produces:

```css
background-color: var(--editorial-teal)15;   /* INVALID — silently ignored */
```

The browser drops the declaration, the icon's tinted background disappears, and
**nothing errors**: `tsc` sees a valid `string` (concatenation is well-typed),
and the Tailwind build never sees it (it's an inline `style`, not a class). Only
a rendered review or screenshot catches the regression.

## Guidance

**Before swapping a hardcoded hex to a token, check HOW the value is consumed.**

- **Consumed whole** in a Tailwind class (`bg-[#0E4A5C]`) or an inline style
  (`style={{ color }}`)? → safe to tokenize.
- **String-built** — concatenated for alpha (`` `${color}15` ``, `` `${color}80` ``),
  sliced, or otherwise manipulated as text? → it **must stay a raw hex literal**.
  CSS variables cannot be string-extended; `var(--x)15` is not a color.

Quick audit before any color-tokenization sweep:

```bash
# Find hex colors that are string-interpolated (the un-tokenizable ones)
grep -rnE '\$\{[a-zA-Z0-9_.]*color[a-zA-Z0-9_.]*\}' src/
# Find hardcoded hex used directly in inline style (usually safe to tokenize)
grep -rnE "style=\{\{[^}]*#[0-9a-fA-F]{6}" src/
```

If you genuinely want the value tokenized for maintainability, the alpha logic
must be refactored too — use `color-mix(in srgb, var(--editorial-teal) 8%, transparent)`
or an `rgb(var(--editorial-teal-rgb) / 0.08)` triplet, never a string append.

## Why it matters

Color-migration sweeps are exactly the context where a well-meaning reviewer (or
an autofixer) "completes the job" by replacing the last raw hex with a token.
This class of value is the one place that move is wrong, and the failure is
invisible to every automated gate. Treat string-concatenated colors as a
deliberate carve-out and leave a one-line comment at the site so the next sweep
doesn't re-flag it.

## Related

- [Re-tokenizing a Brand Color Must Sweep Hardcoded Literals](2026-05-21-rebrand-color-migration-hardcoded-literals.md) — the inverse case (hardcoded literals you *should* sweep)
- [Marketing Design Tokens — Minimal Extraction](2026-03-25-marketing-design-tokens-extraction.md) — which colors were intentionally left un-tokenized and why

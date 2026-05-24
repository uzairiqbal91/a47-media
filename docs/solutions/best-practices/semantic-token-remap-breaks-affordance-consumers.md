---
title: "Semantic design-token remaps silently break state and affordance consumers"
date: 2026-05-24
category: best-practices
module: design-system
problem_type: best_practice
component: frontend_stimulus
severity: medium
applies_when:
  - "Changing what a shadcn/Tailwind semantic token (--accent, --muted, --secondary, --border, --ring) resolves to during a palette, rebrand, or theme migration"
  - "A token's new value no longer fits the semantic role its consumers depend on (accent = attention/highlight; border = visible rule)"
  - "shadcn primitives style focus/hover/selected state via focus:bg-accent and you remap --accent"
  - "Reviewing a sweeping globals.css token diff where tsc --noEmit and next build both pass"
  - "A dark/ink surface reuses a light page-scoped token instead of its surface-scoped sibling"
tags: [design-tokens, shadcn, tailwind, accessibility, theming, semantic-tokens, code-review, css]
components: ["src/app/globals.css", "src/components/ui/dropdown-menu.tsx", "src/components/ui/select.tsx", "src/components/workspace/WorkspaceSidebar.tsx", "tailwind.config.ts"]
related_features: [editorial-design-system, dropdown-menu, select, focus-states]
---

# Semantic design-token remaps silently break state and affordance consumers

## Context

The editorial design-system unification (PR #242) collapsed the product UI onto a single editorial palette by remapping shadcn semantic tokens in `src/app/globals.css`. The most consequential remap: `--accent` went from saturated coral (`#ED2740`, `352 85% 54%`) to a near-white warm gray (`#F4F1EA`, `40 30% 94%`).

Every reference stayed valid — `tsc --noEmit` and `next build` both passed — but the remap silently destroyed UI affordances no compiler can see:

- **Invisible focus/hover on every dropdown and select.** `dropdown-menu.tsx` and `select.tsx` styled the highlighted/focused item with `focus:bg-accent`, chosen because "accent" semantically read as *the attention color*. After the remap, that highlight rendered at ~1.1:1 contrast on the white popover — effectively invisible — app-wide, including keyboard navigation (an a11y regression).
- **Sibling-token mismatch on an ink surface.** `WorkspaceSidebar.tsx` used `border-border` (the light page rule `#D0D0D0`) on an ink `bg-secondary` rail, producing bright dividers, while its siblings `DashboardNav`/`NavSheetContent` correctly used `border-sidebar-border` (`#3D3D3D`).
- **Dead utility classes.** `text-brand`/`bg-brand`/`border-brand` (~80+ occurrences across 8 files) reference a `brand` key that does not exist in `tailwind.config.ts`, so Tailwind drops them and they emit no CSS. The build never complains.

All three were caught only by manual visual review during a code-review pass, not by CI.

## Guidance

Treat a semantic token (`--accent`, `--secondary`, `--muted`, `--border`) as carrying a **role**, not just a value. Remapping the value can leave every reference type-valid while silently changing what the UI communicates. The consumers chosen for a token's role — interactive *state and affordance* (focus, hover, active, selected, disabled) — are the ones that break, because their job is to be *perceptibly different* from the rest state.

When remapping any semantic token, work through this checklist:

1. **Enumerate every consumer before changing the value.** Grep across class names and CSS, e.g. `grep -rn 'bg-accent\|focus:bg-accent\|data-\[state=open\]:bg-accent' src`. For `--accent` this surfaces the menu/select primitives that depend on it for the focus cue.
2. **Separate "decoration" consumers from "affordance" consumers.** A static fill tolerates a value swap. A token used for interactive state (`focus:`, `hover:`, `data-[state=open]:`, `aria-selected:`) must stay perceptibly distinct from the surface it sits on. If the new value loses that contrast, re-point the *consumer* to a token that still provides contrast — do not re-edit the shared token (other consumers may depend on its new value).
3. **Compute contrast against the actual surface, and verify the replacement actually has it.** Do not assume a token *named* "muted" is darker — check the numbers. In this palette `--muted` is `40 14% 93%` and `--accent` is `40 30% 94%`: only 1% apart in lightness, so both are ~1.1:1 on a white popover. A "muted" highlight here is barely more visible than the accent it replaced. A genuinely visible highlight on white needs real separation (a tinted surface such as `bg-primary/10`, or a dedicated hover token darker than ~90% lightness), targeting WCAG's 3:1 non-text contrast minimum for state indicators.
4. **Match the token to the surface the component renders on.** Light-on-dark and dark-on-light surfaces have *different* divider/border tokens (`--border` vs `--sidebar-border`). Before reaching for `border-border`, ask "what background does this element sit on?" When siblings disagree on which token they use for the same visual role, that disagreement is the bug.
5. **Audit for no-op classes after any token/config change.** Tailwind silently drops unknown utilities, and neither `tsc` nor `next build` flags them. Grep every `*-<key>` utility against the keys actually defined in `tailwind.config.ts` (the `*-brand` classes all reference a missing `brand` key).
6. **Do not trust a green build as design verification.** `tsc --noEmit` validates references; `next build` validates compilation. Neither validates rendered contrast, visibility, or that a class produced any CSS. Gate token remaps on a visual pass — open the affected dropdowns and keyboard-navigate them — not on the type-checker.

## Why This Matters

This is a whole class of regression invisible to the toolchain a team usually relies on. A value-only token remap touches one line, passes CI, and ships — yet it can silently break accessibility (focus/hover cues vanish on *every* menu and select), break visual hierarchy on the wrong surfaces (one wrong sibling token, neighbors look fine), and accumulate dead code that gives a false sense styling is applied.

The cost is asymmetric: the change is cheap to make and expensive to detect, because the failure mode is "looks slightly off / unresponsive," not "crashes." Treating tokens as roles — and verifying affordances visually, with real contrast math — is what catches it before users do.

## When to Apply

- Any time you change the *value* of a shared semantic token (`--accent`, `--secondary`, `--muted`, `--border`, `--ring`) in `globals.css` or a theme file — especially a palette unification, rebrand, or dark/light reconciliation.
- When introducing or renaming a key in `tailwind.config.ts` (existing utilities referencing the old/missing key become silent no-ops).
- When a component renders on a non-default surface (an ink rail, a colored callout, a popover over white) and you reach for a generic token like `border-border` or `bg-accent` — confirm the value suits *that* surface.
- During review of any "design system" / "token" PR: a small diff in a `:root` block has an outsized, app-wide blast radius and deserves a visual check of interactive states.

Not needed for one-off, component-local color choices that don't touch shared tokens.

## Examples

**1. Affordance token — re-point the consumer, and prove the replacement is actually visible.** The first remedy moved the menu/select highlight off `--accent`:

```diff
- "... outline-none focus:bg-accent focus:text-accent-foreground ..."
+ "... outline-none focus:bg-muted focus:text-accent-foreground ..."
```

This restores palette-consistency, but it is a *cautionary* example: `--muted` (`40 14% 93%`) is only 1% lighter than `--accent` (`40 30% 94%`), so on the white popover (`--popover: 0 0% 100%`) the highlight is still ~1.1:1 — barely perceptible and below the 3:1 non-text-contrast bar. Renaming the token without doing the contrast math reproduces a softer version of the original bug. A durable fix needs a surface with real separation, e.g. a rust-tinted highlight (`focus:bg-primary/10`, optionally `focus:text-primary`) or a dedicated hover token darker than ~90% lightness — chosen and then *verified visually* on the actual popover.

**2. Surface-aware divider token** (`src/components/workspace/WorkspaceSidebar.tsx`) — the rail is `bg-secondary` (ink), so it needs the dark divider token, matching its siblings:

```diff
- <aside className="... bg-secondary ... border-r border-border">
+ <aside className="... bg-secondary ... border-r border-sidebar-border">
```

`--border` is `0 0% 82%` (`#D0D0D0`, light page rule); `--sidebar-border` is `0 0% 24%` (`#3D3D3D`). Same role ("divider"), different token per surface — and these two values *are* clearly distinct, so this fix holds. The same commit also moved a hardcoded `bg-blue-500` idle dot to the palette token `bg-muted-foreground`.

**3. Silent no-op utilities — grep the config, not the type-checker.** `tailwind.config.ts` has no `brand` key, yet `text-brand`/`bg-brand`/`border-brand` appear ~80+ times across 8 files (`Step6ReviewStoryboard.tsx`, `BrandKitForm.tsx`, …). Each emits zero CSS; elements fall back to inherited styling. `tsc` and `next build` pass clean. Fix: either add `brand` to `theme.extend.colors` (if intended) or migrate the classes to a real palette token (`text-primary` / `text-editorial-rust`). The diagnostic is a grep-against-config audit run after any token or config change.

## Related

- [Re-tokenizing a brand color must sweep hardcoded literals](2026-05-21-rebrand-color-migration-hardcoded-literals.md) — the complementary failure mode of the *same* migration: the token repoint does not reach values hardcoded as literals (`rgba()` shadows, hex arrays). This doc is the inverse — the repoint *reaches* the consumer, but the consumer's semantic intent breaks.
- [Marketing design tokens — minimal extraction from Figma hex values](2026-03-25-marketing-design-tokens-extraction.md) — why the `--marketing-*` namespace was created (HSL vs hex drift); the same semantic-vs-value distinction at the root of this learning.
- [AI Videos page design-system alignment](../ui-bugs/ai-videos-design-system-alignment-2026-03-26.md) — per-page conformance sweep; v3 card hover changed from shadow-lift to border-deepen.

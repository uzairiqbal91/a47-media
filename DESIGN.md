# A47 design system

How the A47 product and site pages look, where each value lives, and the checks that keep them consistent.

- Status: Active. Last refreshed 22 Oct 2026 ([ENG-1248](https://linear.app/a47-media/issue/ENG-1248)).
- Decisions: D1–D10, made by Fish on 20 Oct 2026. They are recorded in the design folder's `01_Strategy/decisions.md`.
- Plan: the design folder's `04_Design/design-system/Design-System-Cleanup_Plan_v1_2026-10-14.md`. Parent ticket [ENG-1457](https://linear.app/a47-media/issue/ENG-1457).
- Figma library: A47 New Direction, `EqAXCLtFdZJ3NY6hgVVzaI`. Tokens on page `00 · Tokens`, components on `01 · Components`, screens indexed on `00 · Screen map`.

Fish approves every value and every component look. Haris reviews every PR into `staging`. Agents run the build, the sync and the checks; they never pick a value.

## Where a value lives

```
tokens/a47.tokens.json        the only record of token values (W3C design-token format)
   │  npm run tokens:build
   ├─► src/styles/tokens.css  generated CSS variables, loaded before globals.css
   ├─► tokens/TOKENS.md       generated token tables (the full list)
   └─► tokens/figma-sync.js   writes the same values into Figma "A47 / Theme"
tailwind.config.ts            names only, pointing at the variables
src/components/ui/            the one place each primitive is built
```

- To change a value, edit `tokens/a47.tokens.json` and run `npm run tokens:build`. `npm run tokens:check` fails if a generated file was edited by hand.
- Never write a hex, `rgb()`, `text-[Npx]`, `rounded-[N]` or `shadow-[…]` in a component. Use a token, a Tailwind name that points at one, or a `type-*` class.
- The full token list is [`tokens/TOKENS.md`](tokens/TOKENS.md). The tables below are the decisions behind it, not a second copy.

## Themes

One look (D1): rust `#973126`, ink `#242424`, background `#F7F8F9`. The old orange `#DE5216` is retired.

Two themes share that base (D2). Same colours and fonts; they differ in how strict the layout and type are.

| Theme | Class | Where | Rules |
|---|---|---|---|
| Product | `.theme-product` | Home, Studios (Image, Video, Audio, Power Studio), Library, Settings, Help, auth, onboarding, the Mission Control client view `/w/…`, Mission Control staff pages and studio | Strict. Only tokens, `type-*` classes and `src/components/ui`. |
| Site | `.theme-site` | Landing `/`, About us, Pricing, Contact, Privacy, Terms, 404, the Mission Control demo | Same tokens. Freer layout and type sizes. The landing stays square-cornered. |

- `.theme-creator` and `.theme-a47` are aliases of `.theme-product` while screens move. They go in Phase 7.
- `theme-a47` sits on `<html>` (ENG-1444), so portalled menus, dialogs and toasts get the product tokens too. A portal `*Content` with no theme class is still counted by the ratchet.
- Legacy, out of scope (D10): the old newsroom and B2B dashboard, the hidden `(marketing)` pages, `/dashboard/clients/…`, and the render and email templates in `src/lib/content`, `src/lib/clip-reel` and `src/lib/email`. Don't restyle them.

## The decisions (D1–D10)

| # | Area | Value |
|---|---|---|
| D1 | Look | One product look: rust `#973126` accent, ink `#242424`, background `#F7F8F9`. |
| D2 | Themes | Product (strict) and Site (freer layout), on one token base. |
| D3 | Stage | The charcoal stage is `#242424` everywhere. `--stage-deep` is an alias of it and goes later. Raised blocks on the stage are `#141414`. |
| D4 | Radius | Control 8px, card 8px, pill 999px. No 14px, 10px or one-off radii. The landing stays square. |
| D5 | Headings | Fraunces for page titles only (`type-display-*`, `type-heading-*`). Inter for everything inside tools. |
| D6 | Type | The `type-*` scale below plus `type-micro` (11/14) for badges, chips and meta. Every `text-[Npx]` maps to the nearest style: 8–11.5px → micro, 12 → caption, 13 → label-sm, 14 → body-sm, 15 → body-md, larger → heading or display, or Site. Fish signs the full mapping before Phase 6. |
| D7 | Status | One pair each, light surface / charcoal stage: error `#B42318` / `#F97066`, success `#067647` / `#47CD89`, warning `#B54708` / `#FDB022`. A badge wash is the light value at 8%. `#DA1241`, `#EF4444`, `#F59E0B`, `#10B981` and Tailwind `red-*`, `emerald-*`, `amber-*` are retired. |
| D8 | Motion | Durations 120 / 200 / 320 ms (`--motion-fast`, `--motion-base`, `--motion-slow`). Easings out `cubic-bezier(0.23, 1, 0.32, 1)` (`--ease-out`) and in-out `cubic-bezier(0.77, 0, 0.175, 1)` (`--ease-in-out`). Reduced motion: no transforms, fades of 120 ms or less. The old newsroom keyframes (`float`, `pulse-soft`, `scan`, `ticker`, `premium-reveal`) are Legacy. |
| D9 | Catalogue | No Storybook. A staff-only React page at `/internal/design-system` on staging shows every component in every state (Phase 5, not built yet). |
| D10 | Scope | Creator product, site pages, the Mission Control client view and the Mission Control studio (`src/components/studio`). Legacy as listed above. |

## Key tokens

The ones people reach for. Everything else is in [`tokens/TOKENS.md`](tokens/TOKENS.md).

| Use | Tailwind | CSS variable | Value |
|---|---|---|---|
| Page ground | `bg-background` | `--background` | `#F7F8F9` |
| White panel, dialog | `bg-card` | `--card` | `#FFFFFF` |
| Field fill | `bg-muted` | `--muted` | `#EEF0F2` |
| Body text | `text-foreground` | `--foreground` | `#242424` |
| Secondary text | `text-muted-foreground` | `--muted-foreground` | `#5F6368` |
| Hairline | `border-border` | `--border` | `#E2E5E9` |
| Control outline | `border-input` | `--input` | `#8C9198` (3:1) |
| Accent, active nav, links | `text-primary` | `--primary` | `#973126` |
| Filled button | `bg-primary-dark` | `--primary-dark` | `#973126`, hover `#242424` |
| Picked or active wash | `bg-accent` | `--accent` | `#973126` at 8% |
| Stage | `bg-stage` | `--stage` | `#242424` |
| Text on stage | `text-stage-foreground` | `--stage-foreground` | `#F7F8F9` |
| Accent on stage | `text-stage-accent` | `--stage-accent` | `#D9735F` |
| Error | `text-destructive` / `text-stage-destructive` | `--destructive` / `--stage-destructive` | `#B42318` / `#F97066` |
| Success | `text-success` / `text-stage-success` | `--success` / `--stage-success` | `#067647` / `#47CD89` |
| Warning | `text-warning` / `text-stage-warning` | `--warning` / `--stage-warning` | `#B54708` / `#FDB022` |
| Radius | `rounded-control`, `rounded-card`, `rounded-pill` | `--radius-control`, `--radius`, `--radius-pill` | 8 / 8 / 999px |
| Motion | `duration-fast/base/slow`, `ease-motion-out/in-out` | `--motion-*`, `--ease-*` | see D8 |

Note: shadcn's `rounded-md` and `rounded-sm` still derive from `--radius` (6px and 4px). Use `rounded-control` for controls; moving the primitives over is Phase 3.

## Type

Use a class, not a size. The classes work anywhere on the page.

| Class | Style | For |
|---|---|---|
| `type-display-lg` | Fraunces 400 · 52/58 | Page hero title |
| `type-heading-lg` | Fraunces 400 · 40/46 | Page title |
| `type-heading-md` | Fraunces 400 · 30/36 | Section title |
| `type-heading-sm` | Fraunces 400 · 24/30 | Panel or dialog title |
| `type-title-lg` | Inter 600 · 18/24 | Card or block title |
| `type-title-md` | Inter 600 · 15/20 | Small title |
| `type-body-lg` | Inter 400 · 17/26 | Lead paragraph |
| `type-body-md` | Inter 400 · 15/22 | Body |
| `type-body-sm` | Inter 400 · 14/20 | Dense body, table cells |
| `type-body-xs` | Inter 400 · 12/18 | Small paragraphs: multi-line text at 11–13 px (chat bubbles, Today reasons, brand notes). Fish, 26 Oct |
| `type-label-md` | Inter 500 · 14/20 | Button and field labels |
| `type-label-sm` | Inter 500 · 13/16 | Small labels |
| `type-nav-md` | Inter 500 · 16/20 | Navigation |
| `type-caption` | Inter 400 · 12/16 | Captions, help text |
| `type-micro` | Inter 500 · 11/14 | Badges, chips, meta (weight 500 waits on Fish) |
| `type-eyebrow` | Inter 600 · 13/16 · 0.08em · uppercase | Eyebrows |
| `type-tab` | Inter 600 · 13/16 · 0.06em · uppercase | Stage tabs |

## Components

One implementation each, in `src/components/ui/`. Screens import these and never `@radix-ui/*` directly. Built on Radix through shadcn; the files are ours to edit.

Core, in the order Phase 3 rebuilds them:

| Component | File | Today |
|---|---|---|
| Button, icon button | `src/components/ui/button.tsx` | `cva` variants. A second set (`a47Button`, `a47IconButton`) lives in `src/components/creation/button-types.ts` and folds into `buttonVariants` first. |
| Input, Textarea | `src/components/ui/input.tsx`, `textarea.tsx`, `growing-textarea.tsx` | One each. |
| Select | `src/components/ui/select.tsx` | One. |
| Tabs | `src/components/ui/tabs.tsx` | One. A segmented control is missing; 19 files hand-roll `role="tablist"`. |
| Dialog, Sheet | `src/components/ui/dialog.tsx`, `sheet.tsx` | One each, but 27 `*Dialog` and 10 `*Modal` wrappers exist. They fold into one Dialog with three layouts: confirm, form, fullscreen preview. |
| Toast | `src/components/shell/AppToaster.tsx` (Sonner) | One toaster. Call `toast()` from `sonner`. |
| Tooltip | `src/components/ui/tooltip.tsx` | One. |
| Badge, Chip | `src/components/ui/badge.tsx` | Badge exists. Chip is TBC. |

Then the A47 pieces, built from the primitives in a new `src/components/patterns/`: media card (on the #1608 card rules), preview, recipe panel, empty state, studio header, generate bar. `patterns/` does not exist yet.

The generated inventory lists every component file, its importers and the routes that reach it: `npm run design:inventory` (Phase 1, ENG-1590).

## The ratchet

`npm run check:design` counts one-off styling per folder under `src/` and fails when any count goes up. The baseline is `scripts/design-drift-baseline.json`.

- It counts raw hex, numeric `rgb()`, `text-[Npx]`, `rounded-[N]`, `shadow-[…]`, Tailwind palette colours, `@radix-ui` imports outside `ui/`, raw `<button>` outside `ui/`, and portal `*Content` with no theme class.
- Allowed: social brand colours, `src/lib/content`, `src/lib/clip-reel`, `src/lib/email`, the token files, tests.
- A PR that removes drift lowers the baseline with `--update`. `--update` refuses while any count is above the baseline.
- GitHub Actions cannot run today (org billing). Run it locally before you push.

PR rule (proposed; Fish and Haris to agree, Phase 8): every PR into `staging` runs `npm run check:design` and adds no new raw values. A look change carries a before/after screenshot and Fish's sign-off.

## Accessibility floor

- Text contrast 4.5:1, control borders 3:1 (`--input` `#8C9198` on white). The stage accent `#D9735F` is 4.85:1 on charcoal.
- Every interactive element is a `Button`, a link, or a Radix primitive, so it has focus and keyboard behaviour.
- Touch targets 44px on phone.
- Respect `prefers-reduced-motion` as in D8.

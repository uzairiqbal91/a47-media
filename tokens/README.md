# Tokens

`a47.tokens.json` is the one record for every colour, radius, type style, shadow and motion value in the product and the site pages (design system Phase 2, ENG-1459). Fish approves every value. Values follow D1–D10 (20 Oct 2026, `01_Strategy/decisions.md` in Fish's folder).

## Change a value

1. Edit `tokens/a47.tokens.json`.
2. `npm run tokens:build`. This writes:
   - `src/styles/tokens.css` (loaded in `src/app/layout.tsx` before `globals.css`)
   - `tokens/TOKENS.md` (the table)
   - `tokens/build/figma-sync.js`
3. Commit the JSON and the generated files together.

Never edit a generated file. `npm run tokens:check` and `scripts/tokens/build-tokens.test.ts` fail when a generated file doesn't match the JSON.

## What goes where

| Layer | In the JSON | In CSS |
|---|---|---|
| base | `base.color.*`, `base.space.*`, `base.shadow.*`, `base.motion.*` | `:root`: `--color-rust` (hex) and `--color-rust-rgb` (channels), `--space-16`, `--shadow-overlay`, `--motion-base`, `--ease-out` |
| semantic | `semantic.*`, named like the Figma variables (`surface/stage`) | `.theme-product`, `.theme-site`, `.theme-creator`: HSL channels such as `--stage: 0 0% 14.1%`, so `bg-stage/90` works on Tailwind 3.4 |
| type | `type.*` | `.type-body-sm` … usable anywhere; inside a theme the selector is 0,2,0 so it beats `.theme-creator h1…h6` |

- `.theme-creator` and `.theme-a47` are the old names. `.theme-creator` is an alias of `.theme-product`; `.theme-a47` no longer changes a value. They go in Phase 7, once nothing uses them.
- The site stylesheets (`landing.css`, `site.css`, `mission-control-demo.css`) read the `--color-*` base values. Only page-only colours stay there, such as the demo's warm paper and the landing's dark-band fill.
- Tailwind reads variables only. New utilities from this file: `bg-success`, `text-warning`, `text-stage-destructive` (an error line on the charcoal stage), `duration-fast|base|slow`, `ease-motion-out|in-out`, `shadow-overlay`.

## Figma sync (after every token merge)

`tokens/build/figma-sync.js` writes the tokens into A47 New Direction (`EqAXCLtFdZJ3NY6hgVVzaI`) › `A47 / Theme` and `A47 / Space`. It then reads them back and reports every difference.

1. Run the file's contents with the Figma MCP `use_figma` tool.
2. Set `DRY_RUN = true` at the top first to see what would change.
3. A clean run returns `inSync: true` with an empty `mismatches` list.

The script never deletes: variables Figma has and the JSON doesn't are listed in `extraInFigma`.

Last run 22 Oct 2026 (this PR):
- 3 variables created: `surface/stage-mesh`, `port/video-text`, `opacity/node-border`.
- 4 code-syntax names fixed: `motion/duration/*` → `--motion-*`, plus `font/heading`.
- Every other value already matched.

## Drift check

`npm run check:design` counts one-off styling per folder. This PR adds three counts:
- `palette`: Tailwind palette colours like `bg-red-500`.
- `radix`: `@radix-ui` imports outside `components/ui`.
- `rawButton`: raw `<button>` outside `components/ui`.

`--record-new` records new counts without accepting any rise.

---
title: "next/og OG image — satori fonts, static new URL asset bundling, and App Router metadata routes"
date: 2026-05-24
category: integration-issues
module: marketing
problem_type: integration_issue
component: tooling
symptoms:
  - "OG card shipped with a broken plus glyph — 15,000+ rendered as a raised dash plus a stray vertical bar"
  - "Co-located SVG icons rendered as empty circles with nothing logged (the failed fetch was swallowed by a .catch(() => null))"
  - "A dynamic new URL(./agents/${slug}.svg, import.meta.url) 404'd on the Vercel edge runtime because webpack never emitted the asset"
  - "Headline overlapped the metrics strip when a flex:1 centered block was taller than its slot"
  - "A stale static opengraph-image.jpg still advertised retired AI Video Studio positioning"
root_cause: wrong_api
resolution_type: code_fix
severity: medium
tags: [next-og, satori, opengraph-image, edge-runtime, import-meta-url, app-router-metadata, font-loading, asset-bundling]
related_components:
  - "src/lib/og/hero-og-image.tsx"
  - "src/app/(marketing)/opengraph-image.tsx"
  - "src/app/opengraph-image.tsx"
  - "src/app/(marketing)/layout.tsx"
  - "src/app/layout.tsx"
---

# next/og OG image — satori fonts, static new URL asset bundling, and App Router metadata routes

## Problem

Building the Open Graph social card for `a47media.com` with `next/og` `ImageResponse` (satori, `runtime = 'edge'`) repeatedly shipped a broken-looking card: a mangled `+` glyph, co-located SVG icons rendering as empty circles with no error, and overlapping text. Because the card is the link preview shown every time the site is shared (social / Slack / iMessage), the failures are public and off-brand — and several of them failed *silently*, so they would have shipped unnoticed.

> Component note: this is a Next.js project, but the `component` enum is Rails-shaped. `tooling` is the nearest fit — the bugs live in build-time asset bundling and the framework's metadata-image machinery, not in business logic.

## Symptoms

- **Mangled `+` glyph:** `15,000+` rendered with a raised dash and a stray vertical bar instead of a clean `+`. Other glyphs fell back unpredictably.
- **Empty icon circles, no error:** six co-located agent SVGs rendered as blank circles; nothing in the Vercel logs because the failed asset fetch was swallowed by `.catch(() => null)`.
- **Silent runtime 404:** the asset URL resolved to nothing at runtime on the edge.
- **Layout overlap:** a `flex: 1; justifyContent: center` block taller than its slot overflowed and the headline overlapped the metrics strip.
- **Stale static card:** an old `src/app/opengraph-image.jpg` still advertised retired "AI Video Studio" positioning.

## What Didn't Work

- **`fontFamily: 'system-ui, sans-serif'` while only registering one font.** Satori has no concept of `system-ui` — it only knows the fonts you pass in the `fonts` array. Glyphs missing from the single registered face fell back unpredictably (the mangled `+`).
- **A dynamic `new URL(..., import.meta.url)`.** Loading per-icon SVGs with a template literal:
  ```tsx
  // BROKEN — not statically analyzable, so webpack emits nothing
  fetch(new URL(`./agents/${slug}.svg`, import.meta.url)).catch(() => null)
  ```
  webpack's `import.meta.url` asset emission only fires when the URL argument is a **static string literal**. A template literal with a variable is invisible to it → no file emitted → the fetch 404s on the edge.
- **Reading from `public/` at runtime.** Next traces *module imports*, not arbitrary `fs`/`fetch` reads of `public/`, so the asset was not reliably present on the Vercel edge runtime.
- **`.catch(() => null)` on the asset fetch.** It turned a hard 404 into a silent empty render — no signal anything was wrong.

> The final card was redesigned to draw everything with inline divs/text (the "WIRE" card) and no longer fetches external SVGs, which sidesteps the asset trap entirely. The lesson below still applies to *any* `next/og` route (or edge function) that loads co-located assets.

## Solution

**1. Register the real fonts explicitly — one entry per weight.** Fetch the Google Fonts CSS, regex out the TTF/OTF `src: url(...)`, and pass the `ArrayBuffer` into `ImageResponse({ fonts })` at the exact weights used in the JSX. Satori does not synthesize weights, so 400 and 600 are separate fetches.

```tsx
async function loadGoogleFont(cssUrl: string): Promise<ArrayBuffer | null> {
  return fetch(cssUrl)
    .then((r) => r.text())
    .then((css) => {
      const match = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)
      return match ? fetch(match[1]).then((r) => r.arrayBuffer()) : null
    })
    .catch(() => null)
}

const [newsreader, inter400, inter600] = await Promise.all([
  loadGoogleFont('https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500&display=swap'),
  loadGoogleFont('https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap'),
  loadGoogleFont('https://fonts.googleapis.com/css2?family=Inter:wght@600&display=swap'),
])

return new ImageResponse(<…/>, {
  ...OG_SIZE,
  // one entry per weight — satori doesn't synthesize them. The `as const` casts
  // and the type-guard filter are required to satisfy next/og's strict `fonts`
  // type while dropping any fetch that failed.
  fonts: [
    newsreader && { name: 'Newsreader', data: newsreader, style: 'normal' as const, weight: 500 as const },
    inter400 && { name: 'Inter', data: inter400, style: 'normal' as const, weight: 400 as const },
    inter600 && { name: 'Inter', data: inter600, style: 'normal' as const, weight: 600 as const },
  ].filter((f): f is NonNullable<typeof f> => Boolean(f)),
})
```

Reference the registered families by name (`'Newsreader, Georgia, serif'`, `'Inter, system-ui, sans-serif'`) — the leading name must match a registered font; the trailing `system-ui` is only a nominal fallback, never the thing satori actually uses.

**2. For co-located assets: keep them beside the route (not in `public/`) and reference each with a static `new URL(...)` literal — never interpolate a variable.** Co-locating is what lets webpack emit the file; `public/` reads aren't traced for the edge runtime.

```tsx
// CORRECT — each literal is statically analyzable, so webpack emits the asset
const iconUrls = [
  new URL('./agents/pulse.svg', import.meta.url),
  new URL('./agents/verify.svg', import.meta.url),
  // …one explicit literal per file, then map over the resolved set
]
```

**3. One shared renderer + thin route wrappers.** Put the entire `ImageResponse` in a shared module so the marketing card and the app-wide card stay identical:

```tsx
// src/lib/og/hero-og-image.tsx
export const OG_SIZE = { width: 1200, height: 630 }
export const OG_ALT = 'A47 Media: The agentic newsroom for digital publishers'
export const OG_CONTENT_TYPE = 'image/png'
export async function renderHeroOgImage(): Promise<ImageResponse> { /* … */ }
```

```tsx
// src/app/(marketing)/opengraph-image.tsx  AND  src/app/opengraph-image.tsx
import { renderHeroOgImage, OG_ALT, OG_SIZE, OG_CONTENT_TYPE } from '@/lib/og/hero-og-image'
export const runtime = 'edge'
export const alt = OG_ALT
export const size = OG_SIZE
export const contentType = OG_CONTENT_TYPE
export default function OpenGraphImage() {
  return renderHeroOgImage()
}
```

This replaced a drifted static `opengraph-image.jpg`. The two `opengraph-image` files coexist: route groups add no URL segment, but Next disambiguates each generated metadata-image route with a hashed suffix — observed `/opengraph-image` (root, used by `/auth/login`, `/dashboard`) vs `/opengraph-image-<hash>` (marketing). The route-group file wins for marketing routes; root applies everywhere else.

**4. Set OG/Twitter text once in the layout.** A page that does not define its own `openGraph`/`twitter` inherits the nearest layout's object **wholesale** (it is *not* field-merged with the page's top-level `description`). Setting `openGraph.title`/`openGraph.description` once in the marketing `layout.tsx` updates the social-card text for every page in the group; the per-page `<meta name="description">` is independent of `og:description`.

**5. Satori layout constraints.** Every `<div>` with multiple children needs an explicit `display: flex`. Replace an unbounded `flex: 1; justifyContent: center` (which overflows and overlaps neighbors when content is taller than its slot) with bounded zones using `justifyContent: 'space-between'` and fixed widths.

## Why This Works

- **webpack static analysis of `import.meta.url`.** The asset-emit transform only recognizes a literal string argument. A variable or template literal is opaque, so no file is emitted and the runtime fetch 404s. Static literals are the only form that bundles.
- **Satori's font model.** Satori renders with *only* the fonts you hand it — there is no real system fallback. Registering the exact families and weights makes the edge render deterministic regardless of the host machine.
- **Next metadata-route disambiguation + openGraph inheritance.** Hashed suffixes let multiple `opengraph-image` files coexist across segments; wholesale (not field-level) inheritance of `openGraph` means the layout is the single lever for a whole route group's social cards.

## Prevention

- **Never put a variable inside `new URL(..., import.meta.url)`.** Enumerate static literals, one per file. Quick grep guard:
  ```bash
  rg "new URL\(\`" src/app   # backtick = dynamic = will silently 404 on edge
  ```
- **Always register fonts explicitly** in the `fonts` array (one entry per weight) and reference those names. Don't trust `system-ui`.
- **Never silently `.catch(() => null)` an asset fetch.** Let a missing co-located asset throw or log so it's loud in build/logs, not a blank render in prod.
- **Share one renderer; never snapshot the card to a static `.jpg`** — static OG assets drift from live positioning (that is exactly how the "AI Video Studio" card went stale).
- **Verify against the generated URL, not the source.** The `og:image` URL carries a content-hash query that changes whenever the card changes:
  ```bash
  curl -s http://localhost:3000/ | grep -oE 'property="og:image" content="[^"]*"'
  # then curl the extracted URL to a .png and open it
  ```
  `chrome-headless-shell` (from the puppeteer cache) is a handy fallback for a live reference screenshot when no Chrome is installed.

## Related Issues

- `docs/solutions/ui-bugs/branding-metadata-favicon-og-image-setup.md` — the earlier static-OG setup that listed dynamic `next/og` `ImageResponse` as a rejected "too complex" alternative. This doc is the dynamic approach done right; consider cross-linking it as the now-viable option.
- `docs/solutions/integration-issues/remotion-bundle-cache-public-dir-mismatch.md` — same class of bug (webpack asset bundling / `public/` resolution) in Remotion.
- `docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md` — Next.js marketing route-group structure.
- Shipped in PR #241 (commit `bcc61fa6`).

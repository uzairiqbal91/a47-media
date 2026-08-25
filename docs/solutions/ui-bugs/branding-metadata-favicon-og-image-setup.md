---
title: "A47 Media Branding & Metadata Setup"
date: 2026-03-24
category: ui-bugs
tags: [favicon, metadata, opengraph, figma-api, next-js, branding, credits]
severity: low
symptoms:
  - "Missing favicon in browser tab"
  - "Outdated 'Publisher Lens' metadata in page title and meta tags"
  - "No OpenGraph image for social media preview"
  - "Missing A47 Media logo assets"
  - "Incorrect default signup credit balance (240 instead of 30)"
root_cause: "Initial app setup had no branding assets and used placeholder metadata"
affected_files:
  - src/app/favicon.ico
  - src/app/icon.png
  - src/app/apple-icon.png
  - src/app/opengraph-image.png
  - src/app/layout.tsx
  - src/lib/credits/constants.ts
  - public/a47-logo.png
  - CLAUDE.md
---

# A47 Media Branding & Metadata Setup

## Problem

The A47 Media Next.js app had several branding gaps:

1. **No favicon** — browser showed default icon
2. **Outdated metadata** — page title still said "Publisher Lens" (old product name)
3. **No OpenGraph image** — social media shares had no preview image
4. **Wrong default credits** — new users got 240 credits instead of 30

## Root Cause

Initial project setup used placeholder metadata and never added branding assets. The `DEFAULT_CREDIT_BALANCE` was set to a testing value (240) rather than production (30).

## Solution

### 1. Favicon & App Icons

Created three files in `src/app/` — Next.js auto-detects them by convention:

| File | Size | Purpose |
|------|------|---------|
| `favicon.ico` | 32x32 | Browser tab icon |
| `icon.png` | 32x32 | Modern browser icon |
| `apple-icon.png` | 180x180 | iOS homescreen icon |

Source: Resized from `favicon1.png` (A47 logo on dark background).

### 2. Metadata Update

Updated `src/app/layout.tsx`:

```typescript
export const metadata: Metadata = {
  title: 'A47 Media - AI Video Studio',
  description: 'Create stunning AI-generated videos in seconds...',
  authors: [{ name: 'A47 Media' }],
  openGraph: {
    title: 'A47 Media - AI Video Studio',
    siteName: 'A47 Media',
    type: 'website',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'A47 Media - AI Video Studio',
  },
}
```

### 3. Static OG Image from Figma

Used Figma API to export the hero section as the OG image:

```bash
# 1. Find the hero frame ID by drilling into the page node tree
GET /v1/files/{key}/nodes?ids={page-node}&depth=2

# 2. Export at 2x scale
GET /v1/images/{key}?ids={hero-node}&format=png&scale=2
```

Then cropped from 3142x1742 to 1200x630 (OG standard) using PIL and saved as `src/app/opengraph-image.png`.

### 4. Logo Wordmark

Fetched "A47 Media" text logo (Frame 3 in Figma nav) via same API pattern → saved to `public/a47-logo.png`.

### 5. Default Credits

```typescript
// src/lib/credits/constants.ts
export const DEFAULT_CREDIT_BALANCE = 30  // was 240
```

All 3 usage points (`dashboard/layout.tsx`, `init-credits.ts`, `api/credits/route.ts`) import this constant.

## Alternative Considered

Initially built a dynamic `opengraph-image.tsx` using `ImageResponse` from `next/og` with custom fonts and JSX layout. Went through 4+ design iterations but the static Figma hero image better represented the brand. Static PNG is simpler and more reliable.

## Key Learnings

1. **Next.js conventions**: `favicon.ico`, `icon.png`, `apple-icon.png`, `opengraph-image.png` in `src/app/` are auto-detected — no config needed
2. **Static OG > Dynamic**: PNG from Figma is simpler, version-controllable, and matches the actual design
3. **Figma API for asset export**: `GET /v1/images/{key}?ids={node}&scale=2&format=png` — useful for keeping assets in sync with design
4. **Centralize constants**: `DEFAULT_CREDIT_BALANCE` in one file, imported everywhere — no scattered magic numbers
5. **Search for old branding**: When rebranding, `grep -r "Publisher Lens" src/` to catch all occurrences

## Prevention

- Document all branding asset locations in CLAUDE.md (done)
- When landing page design changes in Figma, re-export OG image
- Use `grep` to find hardcoded brand references before deploying

## Related Docs

- [CLAUDE.md — Branding & Meta section](../../CLAUDE.md)
- [Credit System Architecture](../architecture-decisions/atomic-credit-system-with-postgres-functions.md)
- [Figma MCP Constraints](../integration-issues/figma-mcp-html-capture-per-page-split.md)
- [Marketing Landing Page Build](../architecture-issues/nextjs-marketing-route-group-figma-first-build.md)

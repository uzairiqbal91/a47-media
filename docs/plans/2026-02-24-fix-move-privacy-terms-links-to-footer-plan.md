---
title: Move Privacy & Terms Links from Header to Footer
type: fix
status: completed
date: 2026-02-24
---

# Move Privacy & Terms Links from Header to Footer

## Overview

The landing page header currently contains clickable Privacy Policy and Terms of Service links, while the footer has the same text as non-functional `<span>` elements. Move the functional links to the footer and remove them from the header.

## Problem Statement

- **Header** (`/src/app/page.tsx:93-106`): Contains `<Link>` elements for Privacy Policy and Terms of Service — these should be removed.
- **Footer** (`/src/app/page.tsx:381-382`): Contains plain `<span>` elements with hover styles but no navigation — these should become functional `<Link>` components.

## Proposed Solution

Single-file change in `/src/app/page.tsx`:

### 1. Remove header links (lines ~93-106)

Remove these two `<Link>` blocks from the header nav:

```tsx
// REMOVE these from the header <div className="flex items-center gap-6">
<Link
  href="/privacy-policy"
  className="text-sm font-semibold text-gray-500 hover:text-[#FF3C51] transition-colors hidden md:block"
>
  Privacy Policy
</Link>
<Link
  href="/terms-of-service"
  className="text-sm font-semibold text-gray-500 hover:text-[#FF3C51] transition-colors hidden md:block"
>
  Terms of Service
</Link>
```

Keep the SIGN IN link — it stays in the header.

### 2. Convert footer spans to links (lines ~381-382)

Replace the `<span>` elements with `<Link>` components:

```tsx
// BEFORE (broken — no navigation)
<span className="hover:text-white transition-colors cursor-pointer">Privacy Policy</span>
<span className="hover:text-white transition-colors cursor-pointer">Terms of Service</span>

// AFTER (functional links)
<Link href="/privacy-policy" className="hover:text-white transition-colors">
  Privacy Policy
</Link>
<Link href="/terms-of-service" className="hover:text-white transition-colors">
  Terms of Service
</Link>
```

Note: `cursor-pointer` is unnecessary on `<Link>` (renders as `<a>` which has pointer cursor by default).

## Acceptance Criteria

- [x] Privacy Policy and Terms of Service links are removed from the landing page header
- [x] SIGN IN link remains in the header
- [x] Footer "Privacy Policy" text is a clickable link navigating to `/privacy-policy`
- [x] Footer "Terms of Service" text is a clickable link navigating to `/terms-of-service`
- [x] No `Link` import removed (still needed for other links on the page)
- [x] Visual styling of footer links matches current hover behavior (gray-400 default, white on hover)

## Context

- **File**: `/src/app/page.tsx` (single file change)
- **Link import**: Already present at top of file (`import Link from 'next/link'`) — used by logo link, SIGN IN, and other elements
- **Related pages**: `PrivacyPolicy.tsx` and `TermsOfService.tsx` components already have functional header+footer link patterns that remain unchanged

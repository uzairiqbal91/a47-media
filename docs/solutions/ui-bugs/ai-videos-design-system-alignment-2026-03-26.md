---
title: AI Videos Page Design System Alignment
problem_type: ui_bug
component: frontend_stimulus
root_cause: config_error
resolution_type: code_fix
severity: medium
date: 2026-03-26
category: ui-bugs
tags:
  - design-system
  - typography
  - shadcn
  - lucide
  - tailwind
  - ai-videos
  - visual-consistency
related_docs:
  - DESIGN.md
  - docs/superpowers/plans/2026-03-26-ai-videos-design-system-alignment.md
---

## Problem

The `/dashboard/ai-videos` page had 20+ DESIGN.md violations across typography, colors, components, spacing, and shadows. The page was built before the design system was formalized (DESIGN.md published Mar 26, 2026), so components relied on ad-hoc styling rather than design tokens.

## Symptoms

- Arbitrary typography sizes (`text-[10px]`, `text-[11px]`) below the DESIGN.md minimum of `text-xs` (12px)
- Non-semantic color tokens (`text-green-600`) instead of status palette (`text-emerald-700`)
- Hand-rolled toggle switch instead of shadcn `<Switch>`
- Inline SVGs instead of Lucide icons (DESIGN.md: "Lucide React only")
- Cards missing shadow (`shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]`) and hover lift
- No panel header or section dividers in the form
- Gallery header too small with no credit balance display
- Unnecessary compact/detailed view toggle adding complexity

## What Didn't Work

1. **Incremental fix approach** -- Violations were too widespread across 9 files. Piecemeal fixes would risk missing violations and require high cognitive overhead to track progress.
2. **Keeping compact gallery view** -- Added `viewMode` prop chain and state management with marginal UX benefit. Users benefited more from always showing full card details.

## Solution

Systematic page-level redesign in 12 commits across 9 component files.

### Key changes

**1. Removed GalleryViewToggle** -- Eliminated `viewMode`/`compact` prop chain. Simplified to single detailed view. Shared component left in codebase (still used by AI Images).

**2. VideoGeneratorForm redesign:**
- Panel header: `Zap` icon + "Video generator" (`text-lg font-display font-semibold`)
- Hand-rolled toggle replaced with shadcn `<Switch>`
- Raw enhance button replaced with `<Button variant="outline">`
- Inline SVGs replaced with Lucide: `Sparkles`, `Zap`, `ImagePlus`, `XIcon`, `Volume2`
- Section dividers: `<div className="border-b border-border" />`
- Generate button: DESIGN.md primary shadow added
- All `text-[10px]`/`text-[11px]` fixed to `text-xs`

**3. VideoCard redesign:**
- `CardShell` wrapper with card shadow + `hover:-translate-y-1` + enhanced hover shadow
- `MetadataBadges` component showing duration/resolution/ratio
- `text-green-600` fixed to `text-emerald-700`
- Hover overlay: `pointer-events-none` to prevent blocking video play events

**4. Gallery header:** Larger heading (`text-lg font-display`), count as badge pill, credit balance with `Zap` icon

**5. Empty state:** `bg-primary/10` icon container with Lucide `Video` in `text-primary`

**6. Review fixes:**
- Optimistic credit balance decrement after generation (prevents stale display)
- Hover play events moved to wrapping div (overlay was blocking mouse events)
- Unused `ChatMessage` import removed
- Non-null assertion replaced with fallback

### Files modified

| File | Changes |
|------|---------|
| `src/app/dashboard/ai-videos/page.tsx` | Pass `creditBalance` prop |
| `src/components/ai-videos/AiVideoStudio.tsx` | Panel width 340->380px, gallery header, credit state |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Full form redesign |
| `src/components/ai-videos/VideoCard.tsx` | CardShell, MetadataBadges, shadows |
| `src/components/ai-videos/VideoHistoryList.tsx` | Empty state, grid gap |
| `src/components/ai-videos/VideoLightbox.tsx` | Typography, color fixes |
| `src/components/ai-videos/VideoRefinementChat.tsx` | Typography fix |
| `src/components/ai-videos/useRefinementChat.tsx` | Typography, Lucide, shadcn Button |
| `src/components/ai-videos/HackathonWelcomeOverlay.tsx` | Button shadow |
| `src/components/shared/LowCreditBanner.tsx` | Border radius |

## Why This Works

The page was non-compliant because it predated DESIGN.md. The fix systematically applied every relevant DESIGN.md section: typography (section 2), spacing (section 3), shadows (section 5), components (section 8), data display (section 9), icons (section 13), motion (section 14), and anti-patterns (section 21). Using shadcn components and Lucide icons reduces custom code surface area while ensuring future design system updates automatically propagate.

## Prevention

1. **Reference DESIGN.md before building UI** -- Link in PR template or code comments
2. **Automated violation detection:**
   ```bash
   grep -r "text-\[1[01]px\]" src/          # Arbitrary small text
   grep -r "text-green-\|text-blue-" src/    # Non-semantic colors
   grep -r "rounded-\[4px\]" src/            # Wrong border radius
   ```
3. **Component preference**: shadcn/ui > Lucide icons > custom. Check "does shadcn have this?" before building custom controls.
4. **Audit legacy pages**: Pages built before DESIGN.md (pre-Mar 26, 2026) need systematic alignment. Use this solution as a template for other pages.
5. **Design system context** (auto memory [claude]): This work is part of a broader overhaul that expanded DESIGN.md from 14 to 22 sections and fixed 1200+ violations across the codebase.

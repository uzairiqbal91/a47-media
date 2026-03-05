---
title: "CLAUDE.md oversized at 25k chars - restructured into focused domain docs"
date: 2026-03-05
category: architecture-decisions
severity: medium
component: docs/CLAUDE.md
tags: [documentation, developer-experience, claude-md, context-window, refactoring]
symptoms:
  - "CLAUDE.md was ~25k characters, too large for quick reference"
  - "Mixed concerns: gotchas, changelogs, file paths, and domain docs in one file"
  - "Difficult to scan for relevant information"
  - "Redundant content between CLAUDE.md and MEMORY.md"
root_cause: "Organic growth without separation of concerns - all project knowledge accumulated in a single file"
resolution: "Split into domain-specific docs (VIDEO-PIPELINE.md, CAROUSEL.md, ARCHITECTURE.md, HISTORY.md), achieving 77% size reduction to ~5.8k chars"
---

# CLAUDE.md Restructuring: 25k to 5.8k Characters

## Problem

The project's `CLAUDE.md` grew to ~25,000 characters over months of development. It accumulated:

- Quick start commands and URLs
- Critical gotchas across 7 domains (database, TypeScript, AI, n8n, carousel, video pipeline, Figma)
- Database conventions (~1.5k chars)
- AI system reference (models, prompts, template selection)
- Key file paths (~4k chars of annotated file tree)
- Code patterns and design system rules
- Environment variables
- Deployment notes
- Current priorities
- "Recently Completed" changelog (~8k chars of session history)
- Active issues, development workflow descriptions, business rules

This made it hard to scan, slow to load into context, and mixed deep reference material with daily-use quick reference.

## Investigation

Analysis revealed several structural problems:

1. **Mixed audiences**: Quick-reference material (commands, URLs, env vars) was interleaved with deep technical reference (video pipeline gotchas, carousel rendering systems).
2. **Changelog bloat**: ~8k chars of "Recently Completed" belonged in HISTORY.md, not the primary instructions file.
3. **Domain-specific sections at top level**: Video pipeline (~3k chars) and carousel rendering (~2k chars) gotchas were highly specialized -- only relevant when working on those subsystems.
4. **File path inventory**: ~4k chars of annotated file tree duplicated what should live in ARCHITECTURE.md.
5. **MEMORY.md overlap**: Auto-memory file repeated information already in CLAUDE.md.

## Root Cause

Organic growth without periodic restructuring. Each development session appended new gotchas, completed items, and reference material to CLAUDE.md because it was the single source of project instructions. No extraction policy existed to move stabilized knowledge into dedicated reference docs.

## Solution

Six files restructured following a "thin root, deep branches" principle:

### 1. CLAUDE.md (~5.8k chars, down from ~25k)

Retained only daily-use material:
- Quick Start (commands, URLs)
- Critical Gotchas trimmed to one-liner essentials per category
- AI models as compact table + prompt file list
- Design system rules abbreviated to key tokens/fonts/components
- Env vars as table
- Deployment notes
- Current priorities and active issues
- Cross-links to detailed docs

### 2. docs/VIDEO-PIPELINE.md (new)

All VPS/video content extracted:
- FFmpeg pitfalls (`-shortest` unreliability, `trimToExactDuration()`)
- OmniHuman 1.5 (concurrency mutex, 10-min timeout)
- Presenter selection data flow
- TTS voice routing (prefix-based model detection)
- B-roll acquisition chain (GCP proxy -> Pexels -> T2I+Ken Burns)
- Smart timestamps, clip scoring, visual orchestrator
- Scene duration rules, crossfade transitions, Remotion overlays
- VPS deployment gotchas

### 3. docs/CAROUSEL.md (new)

Carousel rendering extracted:
- Two rendering systems: ComfyUI vs Figma backend
- Workflow builder static JS registry
- Storage path routing (`Graphic/` vs `GraphicEdits/`)
- Field name alignment, end slide handling
- n8n callback sourceImageUrls injection
- Content quality (maxTokens, enforceTextLimits)

### 4. docs/ARCHITECTURE.md (updated)

Absorbed reference material:
- Complete annotated file tree
- Database conventions (RLS, artifact versioning, carousel/lens storage, soft-delete, triggers)
- Development workflow descriptions (content, search, video, Figma flows)
- Updated AI model table and design system info

### 5. docs/HISTORY.md (updated)

Changelog absorbed:
- All "Recently Completed" entries from Feb 19 through Mar 5, 2026 appended as session summaries

### 6. MEMORY.md (deduplicated)

Removed overlapping entries, kept only unique lessons (template selection, AI module refactor, Next.js 16 build error).

## Verification

- **Size**: 25k -> 5.8k characters (77% reduction)
- **No information lost**: Every section exists in exactly one location
- **Cross-links**: CLAUDE.md references all four domain docs
- **Domain isolation**: Video work loads only video gotchas; carousel work loads only carousel gotchas
- **Scannability**: Root CLAUDE.md fits in a single screen scroll

## Prevention

- **Periodic review**: When CLAUDE.md exceeds ~8k chars, extract domain-specific sections into dedicated docs
- **Changelog discipline**: Append completed items to HISTORY.md directly, not CLAUDE.md
- **Cross-link pattern**: Keep CLAUDE.md as an index with links to deep docs, not a dump of all knowledge
- **MEMORY.md hygiene**: Only store unique lessons not already in CLAUDE.md

## Related Documentation

- `docs/ARCHITECTURE.md` -- Primary reference for file structure, DB conventions, workflows
- `docs/VIDEO-PIPELINE.md` -- Video/VPS-specific gotchas
- `docs/CAROUSEL.md` -- Carousel rendering gotchas
- `docs/HISTORY.md` -- Session history and changelog
- `README.md` (line 23) -- References CLAUDE.md as primary context source

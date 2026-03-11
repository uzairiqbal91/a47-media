# Brainstorm: Update CLAUDE.md & README.md to Current State

**Date:** 2026-03-08
**Status:** Ready for implementation

---

## What We're Building

A documentation refresh to bring CLAUDE.md, README.md, and docs/HISTORY.md up to date with the project's current state (March 8, 2026).

---

## Why This Approach

The "Recently Completed" section in CLAUDE.md has grown to 40+ entries spanning Feb 6 - Mar 8, making it unwieldy. README.md has stale metadata (React 18 instead of 19, Feb 23 date). docs/HISTORY.md hasn't been updated since Feb 11. The approach: trim CLAUDE.md to last 2 weeks, migrate older entries to HISTORY.md, and fix README.md metadata + features.

---

## Key Decisions

1. **CLAUDE.md "Recently Completed"**: Keep only March 1-8 entries (~8 items). Move Feb entries to docs/HISTORY.md as new version sections.

2. **docs/HISTORY.md versioning**: Add v1.1 (Feb 11-28) and v1.2 (Mar 1-8) version sections with condensed summaries of migrated entries.

3. **README.md updates**: Fix React 18 → 19, update date, add carousel editor and recent features to Core Features.

---

## Changes Required

### CLAUDE.md
- Keep "Recently Completed" entries from Mar 1 onward (8 entries)
- Remove Feb 6-28 entries (move to HISTORY.md)
- No structural changes needed — Active Issues section is current and verified

### README.md
- Line 3: "February 23, 2026" → "March 8, 2026"
- Line 7: "React 18" → "React 19"
- Core Features: Add carousel editor (live text, banner editing, user image upload, per-slide re-render)
- Core Features: Add video pipeline improvements (bundle cache, parallel scenes, B-roll scoring)
- Project structure: No changes needed (still accurate)

### docs/HISTORY.md
- Add v1.1 (Feb 11-28, 2026): Platform redesign, audio pipeline, video pipeline, wizard redesign, automation wireup, B-roll acquisition, YouTube proxy, OmniHuman integration, voice design, crossfade transitions
- Add v1.2 (Mar 1-8, 2026): Carousel fixes (text truncation, webhook, re-render 502, editor performance, banner text, user upload, n8n callback), video speed optimization, B-roll quality improvements
- Update "Last Updated" date
- Add session summaries for major work blocks

---

## Open Questions

None — scope is clear.

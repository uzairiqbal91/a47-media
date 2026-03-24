---
status: complete
priority: p1
issue_id: "347"
tags: [code-review, react, hooks, pr-145]
dependencies: []
---

# React Hooks Violation in VideoLightbox — useState After Conditional Return

## Problem Statement

In `VideoLightbox.tsx`, `useState` is called **after** a conditional early return (`if (!video) return null`), violating React's Rules of Hooks. Hooks must be called unconditionally and in the same order on every render. If `video` transitions from truthy to falsy (e.g., navigating beyond the array), React will throw a runtime error: "Rendered fewer hooks than expected."

This is a **crash bug** that causes a white screen in the UI.

## Findings

- **File:** `src/components/ai-videos/VideoLightbox.tsx`, line ~108
- **Pattern:** `useState` called after `if (!video) return null` on line ~105
- **Agents flagged:** Security Sentinel, Performance Oracle, Architecture Strategist, TypeScript Reviewer, Schema Drift Detector (5/5 independent agents)
- **VideoCard.tsx does this correctly** — `useState` is called before early returns

## Proposed Solutions

### Option A: Move useState above early return (Recommended)
```typescript
const [pinnedUrl] = useState(() => video?.video_url)
if (!video) return null
```
- **Pros:** Minimal change, fixes the violation
- **Cons:** None
- **Effort:** Small (1 line move)

### Option B: Use useMemo keyed on video.id
```typescript
const pinnedUrl = useMemo(() => video?.video_url, [video?.id])
if (!video) return null
```
- **Pros:** Re-pins when navigating between videos (better correctness)
- **Cons:** Slightly different semantics than VideoCard
- **Effort:** Small

## Acceptance Criteria

- [ ] No `useState` calls after conditional returns in VideoLightbox
- [ ] Video playback URL pinning still works (no restart on URL swap)
- [ ] React strict mode passes without hooks order warnings

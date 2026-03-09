---
status: pending
priority: p1
issue_id: "121"
tags: [code-review, quality, react, rag]
dependencies: []
---

# handleDrop useCallback Has Empty Dependency Array — Stale Closure Bug

## Problem Statement

In `DocumentUploadZone.tsx` line 205-210, `handleDrop` is wrapped in `useCallback` with an empty dependency array `[]`, but it calls `handleFileUpload` which is not memoized and references `uploadAndProcess` → `onUploadComplete` (a prop).

The drop handler permanently captures the first render's version of `handleFileUpload`. If the parent re-renders with a different `onUploadComplete` callback, files dropped will call the stale version.

## Findings

- **TypeScript Reviewer**: CRITICAL — stale closure will cause dropped files to call wrong callback
- Existing pattern in codebase: other components properly list dependencies

## Proposed Solutions

### Option A: Wrap handleFileUpload in useCallback (Recommended)
```typescript
const handleFileUpload = useCallback(async (file: File) => {
  // ... existing validation + uploadAndProcess call
}, [uploadAndProcess])

const handleDrop = useCallback((e: React.DragEvent) => {
  e.preventDefault()
  setDragOver(false)
  const file = e.dataTransfer.files[0]
  if (file) handleFileUpload(file)
}, [handleFileUpload])
```
- **Pros**: Correct, follows React rules
- **Cons**: Need to also memoize `uploadAndProcess`
- **Effort**: Small
- **Risk**: Low

### Option B: Use ref to avoid stale closure
```typescript
const handleFileUploadRef = useRef(handleFileUpload)
handleFileUploadRef.current = handleFileUpload
```
- **Pros**: No dependency chain needed
- **Cons**: Ref pattern is less idiomatic
- **Effort**: Small
- **Risk**: Low

## Recommended Action

Option A.

## Technical Details

- **Affected file**: `src/components/rag/DocumentUploadZone.tsx`, lines 205-210

## Acceptance Criteria

- [ ] `handleDrop` dependency array includes `handleFileUpload`
- [ ] `handleFileUpload` is memoized with correct dependencies
- [ ] No React ESLint warnings for exhaustive-deps

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #95 code review | |

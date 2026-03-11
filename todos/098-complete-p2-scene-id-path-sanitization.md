---
status: pending
priority: p2
issue_id: "098"
tags: [security, path-traversal, scene-processor, video-worker]
dependencies: []
---

# Sanitize Scene ID Prefix for Filesystem Safety

## Problem Statement
In `scene-processor.ts`, the `prefix` for file paths is derived from AI-generated scene IDs:

```typescript
const prefix = scene.id.replace(/-/g, '_');
```

The `.replace(/-/g, '_')` only replaces hyphens. If the AI model (via prompt injection through article content) returns a scene ID containing path separators (e.g., `../../etc/passwd`), the forward slashes are preserved. Combined with `resolve(workDir, ...)`, files could be written outside the temp directory.

## Findings
- **Sources**: Security Sentinel (MEDIUM #4)
- The scene ID originates from Claude Sonnet responding to system-controlled prompts, not directly from user input
- Exploitability is low but the defense-in-depth gap is real
- `resolve()` prevents simple `..` traversal in most cases but edge cases exist

## Proposed Solution

Replace the prefix sanitization in all 3 scene modes (`scene-processor.ts` lines ~197, ~391, ~511):

```typescript
// BEFORE
const prefix = scene.id.replace(/-/g, '_');

// AFTER — only allow safe filesystem characters
const prefix = scene.id.replace(/[^a-zA-Z0-9_]/g, '_');
```

This catches forward slashes, dots, and any other unexpected characters while keeping valid UUIDs unchanged (UUIDs only contain `[a-f0-9-]`, so replacing `-` and anything non-alphanumeric covers all cases).

## Acceptance Criteria
- [ ] Scene ID prefix allows only `[a-zA-Z0-9_]` characters
- [ ] All 3 mode processors use the safe sanitization
- [ ] Normal UUID-based scene IDs work unchanged
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From security sentinel review |

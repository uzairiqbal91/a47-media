---
status: pending
priority: p2
issue_id: "262"
tags: [code-review, architecture, pr-118]
dependencies: []
---

# TOS Credential Fallback Creates Implicit Coupling with ModelArk

## Problem Statement

In `src/lib/storage/tos-client.ts` lines 12-13:

```typescript
const ak = process.env.TOS_ACCESS_KEY || process.env.BYTEPLUS_AK
const sk = process.env.TOS_SECRET_KEY || process.env.BYTEPLUS_SK
```

`BYTEPLUS_AK`/`BYTEPLUS_SK` are also used by the VPS worker for OmniHuman 1.5 API signing. Sharing credentials between TOS storage and ModelArk API means rotating one could break the other. The fallback makes this coupling implicit.

## Proposed Solutions

### Solution A: Fail Loudly When TOS Enabled Without Dedicated Credentials
When `VIDEO_STORAGE_PROVIDER=tos`, require `TOS_ACCESS_KEY`/`TOS_SECRET_KEY` explicitly. Only fall back to `BYTEPLUS_AK`/`SK` with a warning log.

- **Effort**: Small
- **Risk**: Low — only affects TOS-enabled deployments

## Technical Details

- **Affected files**: `src/lib/storage/tos-client.ts`

## Acceptance Criteria

- [ ] When `VIDEO_STORAGE_PROVIDER=tos` and `TOS_ACCESS_KEY` is not set, log a warning about credential sharing
- [ ] Document the credential relationship in CLAUDE.md env var table

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | Architecture reviewer flagged |

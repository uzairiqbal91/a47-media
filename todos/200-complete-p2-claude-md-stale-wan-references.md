---
status: pending
priority: p2
issue_id: "200"
tags: [code-review, documentation, ai-videos, pr-105]
dependencies: []
---

# CLAUDE.md Stale Wan/DashScope AI Videos References

## Problem Statement

CLAUDE.md still references Wan 2.6 in the Models table for AI Videos, `DASHSCOPE_API_KEY` for "Wan 2.6 T2V", and Active Issues mentions `dashscope-intl.aliyuncs.com` in the SSRF allowlist. DashScope is still used for TTS/T2I, but the AI Videos references are stale after this PR.

## Findings

- **File**: `CLAUDE.md` Models table, Environment Variables table, Active Issues
- Flagged by: architecture-strategist (P2)

## Proposed Solutions

Update CLAUDE.md:
- Remove Wan 2.6 from Models table (or mark as "Removed")
- Clarify `DASHSCOPE_API_KEY` is for TTS/T2I only (not AI Videos)
- Update SSRF allowlist note in Active Issues
- Add `ARK_API_KEY` / `BYTEPLUS_API_KEY` to env vars if not present

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] CLAUDE.md accurately reflects current AI Videos model (Seedance only)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |

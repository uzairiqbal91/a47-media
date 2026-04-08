---
status: complete
priority: p2
issue_id: "353"
tags: [code-review, security, pr-176]
dependencies: []
---

# eval() usage in comparison script

## Problem Statement
`eval()` is used on ffprobe output in `worker/scripts/compare-heygen-omnihuman.ts:191` to parse frame rate fractions like `"30/1"`. While the input comes from ffprobe (trusted), `eval()` is a code injection antipattern that will flag in security scanners. Flagged by 3 review agents (security, TypeScript, architecture).

## Findings
- **Location**: `worker/scripts/compare-heygen-omnihuman.ts`, line 191
- **Code**: `fps: videoStream?.r_frame_rate ? eval(videoStream.r_frame_rate) : 0,`
- **Risk**: Low in practice (ffprobe output, not user-controlled), but bad pattern
- **Agents**: Security Sentinel (MEDIUM), TypeScript Reviewer (CRITICAL), Architecture Strategist (INFO)

## Proposed Solutions

### Option A: Inline fraction parser (Recommended)
```typescript
fps: videoStream?.r_frame_rate
  ? (() => { const [n, d] = videoStream.r_frame_rate.split('/').map(Number); return d ? n / d : n; })()
  : 0,
```
- **Pros**: One-line fix, no new dependencies
- **Cons**: None
- **Effort**: Small (5 min)
- **Risk**: None

## Recommended Action
_To be filled during triage_

## Technical Details
- **Affected files**: `worker/scripts/compare-heygen-omnihuman.ts`

## Acceptance Criteria
- [ ] `eval()` removed from comparison script
- [ ] FPS parsing works for standard ffprobe output formats (`"30/1"`, `"24000/1001"`)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-04-08 | Created from PR #176 code review | Flagged by 3 agents |

## Resources
- PR #176: feat(worker): migrate presenter video from OmniHuman to HeyGen Engine IV

---
status: complete
priority: p2
issue_id: "359"
tags: [code-review, security, quality, pr-177]
dependencies: []
---

# Debug console.log statements left in production code

## Problem Statement
Four debug `console.log` calls dump full user prompts to Vercel function logs in production. Additionally, an existing `NODE_ENV !== 'production'` guard was removed from `dashscope-video-provider.ts`, making request body logging unconditional. Flagged by all 7 review agents.

## Findings
- `src/app/api/ai-videos/enhance-prompt/route.ts` lines 175-178, 188: Logs raw prompt, constructed LLM prompt, and enhanced prompt
- `src/lib/ai/dashscope-video-provider.ts`: `NODE_ENV` guard removed, now logs full DashScope request body unconditionally

## Proposed Solutions
### Option A: Remove debug logs entirely (Recommended)
- **Effort**: Small (5 min)
- **Risk**: None

### Option B: Gate behind NODE_ENV or DEBUG env var
- **Effort**: Small (5 min)

## Acceptance Criteria
- [ ] No unconditional `console.log` of user prompts in production
- [ ] `dashscope-video-provider.ts` has `NODE_ENV` guard restored

---
status: ready
priority: p2
issue_id: "295"
tags: [code-review, simplicity, agent-native, plan-review, mission-control]
dependencies: []
---

# Reduce Agent Tools to MVP Set + Define Missing High-Value Tools

## Problem Statement

Two competing findings:
1. **Simplicity:** 13 tools is too many for launch. Start with 3-5 (generate_full_pipeline, get_workspace_status, complete_task). Add atomic decomposition when operators demonstrate they need to interrupt mid-pipeline.
2. **Agent-Native:** Several high-value user actions have NO agent tool (carousel editing, AI image gen, AI video gen, brand setup). Agent-native parity is 54%.

**Agents:** Code Simplicity Reviewer (S8), Agent-Native Reviewer (F1-F11)

## Proposed Solutions

### Moderate simplification: Binary scoring + all 13 tools
- Keep all 13 agent tools as planned (operators want full agent capability from day one)
- Simplify confidence scoring to binary pass/fail (per #294)
- Add atomic pipeline steps and convenience tools together in Phase 3

### Fix search_articles confusion:
Add `source: 'editorial' | 'web' | 'both'` parameter to distinguish internal articles from Grok web search.

**Effort:** Negative (less work for Phase 3) | **Risk:** Low

## Acceptance Criteria

- [ ] Phase 3 launches with 5 MVP tools
- [ ] Phase 4 tool additions prioritized by operator feedback
- [ ] Plan updated with phased tool rollout

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Simplicity + Agent-Native) | Start with convenience tools, add atomic decomposition when needed |

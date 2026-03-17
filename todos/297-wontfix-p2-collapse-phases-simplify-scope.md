---
status: wontfix
priority: p2
issue_id: "297"
tags: [code-review, simplicity, architecture, plan-review, mission-control]
dependencies: []
---

# Consider Collapsing 4 Phases to 2 + Deferring Agent Chat

## Problem Statement

The Simplicity Reviewer makes a compelling case: the core efficiency gain comes from workspaces + content feed + batch operations (Phase 1+2). A "Generate content" form (pick workspace, articles, formats, quantity, submit) achieves the same throughput as agent chat without agentic loop complexity. The plan as written is 16 weeks, 7 new DB tables, and 13 agent tools.

Multiple agents support this: Architecture Strategist notes "Phases 1+2 alone deliver core operator efficiency gain," and the plan's own Simplicity insight (line 894-895) says "reduce total planned code by ~60%."

**Agents:** Code Simplicity Reviewer (entire analysis), Architecture Strategist (assessment)

## Proposed Solutions

### Option A: Two-phase approach (Recommended)
- **Phase A (Weeks 1-6):** Workspace schema (simplified ownership), workspace CRUD, content feed with binary pass/fail scoring, review actions, Mission Control dashboard with inline queries. Feature-flagged coexistence.
- **Phase B (Weeks 7-12):** Agent chat with 5 MVP tools, background queue execution, Realtime notifications. Only if Phase A validates the workflow.
- **Defer entirely:** Video smart assembly, publishing from feed, agent-assisted onboarding

### Additional simplifications to apply regardless:
- Remove workspace_credits table (keep credits on publisher_id, add workspace_id FK to credit_transactions)
- Remove materialized stats table (inline aggregation query on <250 rows is microseconds)
- Remove conversation windowing/summarization (premature at expected conversation lengths)
- Reduce message types from 6 to 2 (text + error)
- Reduce review_status from 5 to 3 (pending, approved, rejected — published tracked by content_output_posts)
- Replace AgentConfig JSONB with 2 columns: `auto_approve_enabled boolean`, `custom_instructions text`

**Estimated savings:** ~3,000+ lines (~60% of planned new code)

## Acceptance Criteria

- [ ] Decision made on 2-phase vs 4-phase approach
- [ ] Plan updated with chosen simplifications
- [ ] Phase A delivers independent value without Phase B

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Simplicity + Architecture) | "Build workspaces + content feed first. Validate that operators use the feed-based workflow before investing in agent chat infrastructure." |

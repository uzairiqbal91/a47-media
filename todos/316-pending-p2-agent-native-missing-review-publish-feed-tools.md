---
status: pending
priority: p2
issue_id: "316"
tags: [code-review, agent-native, mission-control]
dependencies: []
---

# Agent-Native Gaps: Missing Tools for Review, Publish, Feed, Video Assembly

## Problem Statement

7 of 11 operator capabilities are UI-only with no agent tool wrappers. The agent can generate content but cannot participate in review, publish, or post-production workflows. API routes already exist — they just need tool wrappers.

## Findings

- **Source**: Agent-Native Reviewer (Critical 1-3, Warning 4,7)
- Missing tools: approve/reject content, publish to platforms, list content feed, video assembly ops
- API routes exist: `/api/content-feed/[id]/review`, `/api/content-feed/[id]/publish`, `/api/content-feed`, `/api/w/[workspaceId]/video/[id]/*`
- `get_workspace_status` returns only `id, status, createdAt` — no titles, formats, confidence scores

## Proposed Solutions

### Phase 1 (High priority — closes core review loop):
1. `review_content` tool — wraps review API (approve/reject with reason)
2. `list_content_feed` tool — wraps content feed API with status/format filters
3. `publish_content` tool — wraps publish API (select platforms)

### Phase 2 (Medium priority — video post-production):
4. `get_video_assembly` tool — view scene breakdown
5. `reorder_video_scenes` tool — reorder scenes
6. `render_video` tool — trigger re-render

### Also:
- Enrich `get_workspace_status` with titles, formats, confidence scores
- Update system prompt capabilities section to match available tools

- **Effort**: Medium-Large (Phase 1: 2-3 hours, Phase 2: 2 hours)

## Acceptance Criteria

- [ ] Agent can approve/reject content via tool call
- [ ] Agent can list and filter content feed
- [ ] Agent can publish content to selected platforms
- [ ] get_workspace_status includes titles, formats, scores

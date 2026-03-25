---
status: pending
priority: p3
issue_id: "319"
tags: [code-review, ux, mission-control, agent]
dependencies: []
---

# ChatPanel: Conversation History Not Loaded on Mount

## Problem Statement

ChatPanel starts with empty messages and only shows the current session. Navigating away or refreshing loses the conversation UI (data persists in `agent_messages` DB). No API to fetch conversation history.

## Findings

- **Source**: Architecture Strategist (MEDIUM)
- `src/components/workspace/ChatPanel.tsx` — starts with `messages: []`
- `conversationId` resets to null on remount
- The ChatPanelWrapper (P2 fix) preserves state during tab navigation via CSS `hidden`, but full page refresh loses everything

## Proposed Solutions

### Option A: Load most recent conversation on mount
Add GET endpoint for conversation history, fetch on mount when workspace has existing conversations.

- **Effort**: Medium (1-2 hours — API + client integration)

## Acceptance Criteria

- [ ] ChatPanel loads previous conversation messages on mount
- [ ] Conversation history persists across page refreshes

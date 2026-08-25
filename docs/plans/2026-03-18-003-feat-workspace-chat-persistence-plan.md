---
title: "feat: Workspace Chat Persistence & Conversation History"
type: feat
status: active
date: 2026-03-18
origin: docs/brainstorms/2026-03-18-workspace-chat-persistence-requirements.md
---

# feat: Workspace Chat Persistence & Conversation History

## Overview

Connect the existing server-side chat persistence (agent_messages + agent_conversations) to the frontend. The DB already stores every message — this feature adds reading it back, switching between conversations, and auto-generating titles.

## Problem Statement

Chat messages are persisted server-side but the UI never reads them back. Operators lose all visible chat history on page refresh or workspace switch. No way to start a new conversation or revisit old ones. (see origin: `docs/brainstorms/2026-03-18-workspace-chat-persistence-requirements.md`)

## Proposed Solution

### Phase 1: DB Migration + API Endpoints

#### 1a. Add `title` column to `agent_conversations`

Migration: `ALTER TABLE agent_conversations ADD COLUMN title text;`

(see origin: key decision — AI-generated titles stored on agent_conversations)

#### 1b. New API: List conversations

**`GET /api/agent/[workspaceId]/conversations`**

Returns the last 20 conversations for this workspace, ordered by `created_at DESC`.

Response:
```json
{
  "conversations": [
    { "id": "uuid", "title": "Fashion Carousel Generation", "created_at": "2026-03-18T..." },
    ...
  ]
}
```

- Auth: verify user owns workspace (same pattern as existing chat POST route)
- Uses `createServiceClient()` for RLS bypass after auth check
- If `title` is null, falls back to first user message content (truncated to 60 chars)

#### 1c. New API: Get conversation messages

**`GET /api/agent/[workspaceId]/conversations/[conversationId]/messages`**

Returns all messages for a conversation, ordered by `created_at ASC`.

Response:
```json
{
  "messages": [
    { "id": "uuid", "role": "user", "message_type": "text", "content": "...", "metadata": null, "created_at": "..." },
    ...
  ]
}
```

- Auth: verify user owns workspace AND conversation belongs to workspace
- Load all messages (no pagination for v1 — conversations are capped at ~40 messages by the agent loop)
- Filter to displayable message types: `text`, `tool_call`, `error`, `status` (skip `content_preview`, `structured_choice` if not needed in UI)

### Phase 2: Title Generation

#### 2a. Auto-generate title after first agent response

In `agent-loop.ts`, after the first complete agent text response in a new conversation (no existing title):

1. Check if `agent_conversations.title` is null
2. If null, make a lightweight OpenRouter call: "Generate a 5-8 word title for this conversation" with the user message + first agent response as context
3. Update `agent_conversations.title` with the result
4. Send a new SSE event `{ type: 'conversation_title', title: '...' }` so the frontend can update the dropdown without re-fetching

**Model**: Use the same `callOpenRouter()` with a small/fast model. Keep `maxTokens` low (50).

**Timing**: This happens asynchronously after the first response is streamed — no blocking the user's chat experience.

### Phase 3: ChatPanel UI Updates

#### 3a. Load most recent conversation on mount

When ChatPanel mounts with `messages.length === 0` and `conversationId === null`:
1. Fetch `GET /api/agent/${workspace.id}/conversations?limit=1`
2. If a conversation exists, set `conversationId` and fetch its messages
3. Map DB messages to `ChatMessageData[]` format and set into state
4. If no conversations exist, show the current empty state (agent greeting)

(see origin: R1 — load most recent conversation by default)

#### 3b. Conversation dropdown in header

Replace the static header text with a clickable dropdown:

```
[Fashion Carousel Generation ▾]  [+ New Chat]
```

- Shows current conversation title (or "New Chat" if none)
- Dropdown lists last 20 conversations with title + relative time
- Clicking a conversation: set `conversationId`, fetch its messages, replace `messages` state
- Fetched from `GET /api/agent/${workspace.id}/conversations`
- Use shadcn `DropdownMenu` component

(see origin: R3 — dropdown at top of chat panel)

#### 3c. "New Chat" button

Button in the chat header (next to dropdown or inside it):
- Sets `conversationId = null` and `messages = []`
- The next `handleSend` creates a new conversation (existing behavior when `conversationId` is null)
- The old conversation remains in the dropdown

(see origin: R2 — New Chat button)

#### 3d. Handle `conversation_title` SSE event

When the frontend receives `{ type: 'conversation_title', title: '...' }`:
- Update the header to show the new title
- If the conversation dropdown is cached, update the matching entry

### Phase 4: Cross-workspace persistence

When `workspace.id` changes (operator switches workspaces):
- The ChatPanelWrapper already handles hiding/showing via CSS
- But workspace switch means a full re-mount of the layout
- On mount, Phase 3a logic kicks in: load the new workspace's most recent conversation

(see origin: R6 — persist across navigation)

## Technical Considerations

- **Message format mapping**: DB `agent_messages` rows have `{ role, message_type, content, metadata }`. ChatPanel uses `ChatMessageData` with `{ id, role, messageType, content, metadata }`. The mapping is straightforward — just camelCase the fields.
- **No pagination needed for v1**: Conversations are naturally bounded by the agent loop's 15-iteration limit and 40-message context window. Loading all messages at once is fine.
- **SSE event backward compatibility**: Adding `conversation_title` event type is additive — existing frontend code ignores unknown event types.
- **Title generation cost**: One small OpenRouter call per new conversation. Negligible.

## System-Wide Impact

- **Interaction graph**: New GET endpoints are read-only — no side effects, no callbacks.
- **Error propagation**: Conversation load failure should show the empty state gracefully, not crash the panel.
- **State lifecycle**: No new writes except the `title` column update. Cannot leave orphaned state.
- **API surface parity**: The agent chat POST route is unchanged. New endpoints are additive.

## Acceptance Criteria

### R1: Load History on Mount
- [ ] ChatPanel loads most recent conversation when workspace opens
- [ ] Messages display in correct order (oldest first)
- [ ] Tool call messages render with their results
- [ ] Empty workspace shows the agent greeting (no crash)

### R2: New Chat
- [ ] "New Chat" button visible in chat header
- [ ] Clicking it clears messages and starts a new conversation on next send
- [ ] Old conversation appears in dropdown history

### R3: Conversation Dropdown
- [ ] Dropdown shows last 20 conversations with title + relative time
- [ ] Clicking a conversation loads its messages
- [ ] Current conversation is highlighted/selected
- [ ] Dropdown fetches from API (not hardcoded)

### R4: Auto Title
- [ ] New conversations get an AI-generated title after first exchange
- [ ] Title appears in dropdown and chat header
- [ ] Title updates live via SSE (no page refresh needed)
- [ ] Conversations without title show first message preview as fallback

### R5: Context Maintained
- [ ] Continuing in same conversation threads correctly (existing behavior, no regression)

### R6: Navigation Persistence
- [ ] Switching tabs (Chat → Brand → Chat) preserves conversation
- [ ] Switching workspaces loads correct workspace's history
- [ ] Page refresh loads most recent conversation

### Cross-cutting
- [ ] `title` column migration applied
- [ ] All new endpoints verify workspace ownership
- [ ] No regression to existing chat functionality
- [ ] Design system compliance (Saira headings, semantic tokens)

## Implementation Order

1. **DB migration** — Add `title` column to `agent_conversations`
2. **GET conversations API** — List endpoint with title fallback
3. **GET messages API** — Single conversation message fetch
4. **ChatPanel mount-time load** — Fetch and display recent conversation
5. **Conversation dropdown UI** — shadcn DropdownMenu with conversation list
6. **New Chat button** — Clear state, enable fresh start
7. **Title generation** — Add to agent-loop.ts after first response
8. **SSE title event** — Stream title back to frontend

## Dependencies & Risks

**Dependencies:**
- `agent_conversations` and `agent_messages` tables exist with correct schema (confirmed)
- `callOpenRouter()` available for title generation (confirmed)
- shadcn DropdownMenu component available (confirmed via existing usage)

**Risks:**
- **Long conversations loading slowly**: Mitigated — conversations are naturally bounded by agent loop limits (~30-40 messages max)
- **Title generation failing**: Non-critical — fallback to first message preview. Silently log and continue.
- **Race condition on title update**: Title generation is async. If user switches conversations before title arrives, the SSE event updates stale state. Mitigated by checking `conversationId` matches before applying.

## Sources & References

### Origin
- **Origin document:** [docs/brainstorms/2026-03-18-workspace-chat-persistence-requirements.md](docs/brainstorms/2026-03-18-workspace-chat-persistence-requirements.md) — Key decisions: load most recent conversation by default, dropdown (not sidebar) for history, AI-generated titles, existing DB schema is sufficient.

### Internal References
- ChatPanel: `src/components/workspace/ChatPanel.tsx`
- ChatPanelWrapper: `src/components/workspace/ChatPanelWrapper.tsx`
- Agent chat route: `src/app/api/agent/[workspaceId]/chat/route.ts`
- Agent loop: `src/lib/agent/agent-loop.ts`
- Agent architecture doc: `docs/AGENT-ARCHITECTURE.md`
- ChatMessage types: `src/components/workspace/ChatMessage.tsx`

### Institutional Learnings
- Mission control architecture: `docs/solutions/architecture-decisions/mission-control-ux-redesign-agent-centric-platform.md` — conversation windowing, CAS status transitions, rate limiting patterns

---
date: 2026-03-18
topic: workspace-chat-persistence
---

# Workspace Chat Persistence & History

## Problem Frame
Chat messages are already persisted to the database (`agent_messages` + `agent_conversations` tables), but the chat UI never loads them back. When an operator switches workspaces or refreshes the page, all visible chat history disappears. There's no way to start a new conversation or revisit old ones. The chat feels broken and ephemeral despite having full server-side persistence.

## Requirements

- R1. **Load most recent conversation on mount** — When the chat panel mounts for a workspace, fetch and display the most recent `agent_conversation` and its messages from the database. The operator sees their last conversation immediately.

- R2. **"New Chat" button** — A clear button in the chat header to start a fresh conversation. The current conversation stays in history; a new empty chat opens with a new `conversation_id`.

- R3. **Conversation dropdown** — A dropdown/menu at the top of the chat panel listing past conversations for this workspace. Each entry shows an AI-generated title + relative timestamp (e.g., "Fashion Carousel Generation - 2h ago"). Click to switch conversations and load that conversation's messages.

- R4. **Auto-generate conversation titles** — When a conversation's first exchange completes, generate a short title (5-10 words) and store it on the `agent_conversations` row. Show this in the dropdown and header.

- R5. **Maintain context within a conversation** — When continuing in the same conversation, the agent receives the full history (existing behavior via `conversation_id` threading). This must not regress.

- R6. **Persist across navigation** — Switching tabs (e.g., Chat + Feed → Brand Setup → back) must not lose the current conversation. Switching workspaces loads that workspace's most recent conversation.

## Success Criteria
- Operator refreshes the page and sees their last conversation with all messages
- Operator can start a new chat without losing old ones
- Operator can switch between past conversations via dropdown
- Each conversation has a meaningful auto-generated title
- Switching workspaces loads the correct workspace's history

## Scope Boundaries
- Not building search across conversations
- Not building conversation deletion/archival UI (dropdown is read-only list)
- Not adding conversation sharing or export
- Not changing the agent loop behavior — only the chat UI and data loading
- Title generation can be a simple one-shot prompt, no need for sophisticated summarization

## Key Decisions
- **Load most recent conversation by default**: Operators want continuity, not a blank slate
- **Dropdown (not sidebar)**: Minimal UI footprint — the chat panel is already narrow at 38%
- **AI-generated titles**: Worth the small extra cost for usability over raw timestamps or message previews
- **Existing DB schema is sufficient**: `agent_conversations` + `agent_messages` already have the right structure; just need a `title` column on `agent_conversations`

## Dependencies / Assumptions
- `agent_conversations` table exists with `workspace_id` column
- `agent_messages` table stores all messages with `conversation_id` and `role`
- The `agent_conversations` table may need a `title` column added (migration)
- The agent chat SSE endpoint already returns `conversationId` on first event

## Outstanding Questions

### Deferred to Planning
- [Affects R1][Needs research] What's the exact schema of `agent_conversations` and `agent_messages`? Need to confirm column names for the fetch query.
- [Affects R3][Technical] How many conversations to show in the dropdown? Suggest last 20 with "Load more" or just capped.
- [Affects R4][Technical] Where should title generation happen — inline in the agent loop after first response, or as a separate background call?
- [Affects R1][Technical] Should message loading use pagination (for very long conversations) or load all at once?

## Next Steps
→ `/ce:plan` for structured implementation planning

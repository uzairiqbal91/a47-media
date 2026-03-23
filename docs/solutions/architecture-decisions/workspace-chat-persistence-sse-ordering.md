---
title: "SSE event ordering: emit data events before done"
category: architecture-decisions
date: 2026-03-18
tags: [sse, streaming, agent-loop, chat-persistence]
modules: [agent-loop, ChatPanel]
---

## Problem

Auto-generated conversation titles were never received by the frontend via SSE. The `conversation_title` event was emitted after the `done` event, but `done` triggers `controller.close()` on the ReadableStream, so any subsequent `writer.write()` calls silently fail.

## Root Cause

Title generation was dispatched as a fire-and-forget promise after `done`:

```typescript
writer.write({ type: 'done', messageId: lastMsg?.id || '' })
// Stream closes immediately after runAgentLoop returns

generateConversationTitle(...).catch(() => {})
// This runs AFTER the stream is closed — writes are silently dropped
```

## Solution

Await title generation BEFORE emitting `done`:

```typescript
// Title generation runs while stream is still open
await generateConversationTitle(...).catch(() => {})

// Done event fires last — stream closes after this
writer.write({ type: 'done', messageId: lastMsg?.id || '' })
```

## Prevention

- **SSE ordering rule**: The `done` event must always be the LAST event emitted. Any data that needs to reach the client must be sent before `done`.
- **Never fire-and-forget async work that writes to an SSE stream** — the stream may close before the work completes.
- **Title generation is best-effort** — wrapped in `.catch(() => {})` so it never blocks the response. If it fails, the dropdown falls back to first-message preview.

# Concurrent Agent Chat Threads

**Date:** July 24, 2026  
**Status:** Approved

## Goal

Allow a user to start or open another agent conversation while a task in the
current conversation continues running. The frontend must not impose a
workspace concurrency limit. Existing server-side durability and capacity
controls remain authoritative.

## Current Problem

`ChatPanel` stores one workspace-wide `streaming` flag, `activeTask`, abort
controller, and message stream consumer. While any task stream is attached,
the composer is disabled. Clicking **New Chat** clears the visible conversation
but leaves `streaming` true, so the user cannot send a new instruction.

The workflow transport also treats an explicit `conversationId: null` as a
reason to fall back to the last conversation ID in `sessionStorage`. A request
intended to create a new conversation can therefore be appended to the prior
conversation.

## Design

### Navigation and stream ownership

The open conversation owns the browser's current stream attachment. Starting a
new chat or switching conversations detaches that browser stream by aborting its
reader, but does not call the task cancellation endpoint. The durable workflow
continues on the server.

Each stream attachment receives a monotonically increasing local scope token.
State updates from a stream are accepted only while its token is still current.
This prevents late chunks and cleanup callbacks from a detached stream from
changing the newly opened conversation's messages, task status, composer state,
feed placeholders, or abort controller.

Opening a conversation asks the existing active-task endpoint for its current
task. If one exists, the panel reconnects to its durable stream. Otherwise the
conversation is immediately writable.

### New conversations

The transport distinguishes three conversation states:

- A string ID means append to that conversation.
- Explicit `null` means omit `conversation_id` and create a new conversation.
- `undefined` permits the transport's legacy session-storage recovery fallback.

The **New Chat** action passes explicit `null`, detaches the current stream,
clears the open conversation state, and enables the composer immediately.

### Sending and stopping

Sending is blocked only while the currently open conversation has an attached
or active task. A background task in another conversation does not block it.

**Stop** remains an explicit cancellation action for the currently open task.
Navigation never invokes Stop and never cancels server-side work.

No new frontend task count or concurrency limit is introduced.

## Error Handling

An intentional detach abort is silent. Network failures for the current stream
continue to produce the existing connection-lost message. Errors or completion
from stale stream scopes are ignored by the open conversation.

The backend remains responsible for rejecting a second nonterminal task in the
same conversation and for any operational compute-capacity policy.

## Testing

Regression coverage will verify:

1. A user can click **New Chat** and send while the previous conversation's
   stream remains open.
2. Detaching does not call the cancellation endpoint.
3. Late chunks from the detached stream do not appear in the new conversation.
4. Explicit `conversationId: null` omits `conversation_id` even when session
   storage contains an older conversation.
5. Conversation IDs still work for normal replies and reconnect recovery.
6. Existing cancellation, approval, input-wait, and message reconciliation
   tests continue to pass.

## Out of Scope

- Changing the backend compute-slot policy.
- Rendering simultaneous live token streams for multiple hidden conversations.
- Adding a workspace-wide task monitor or running badges to the conversation
  list.
- Allowing multiple nonterminal tasks inside the same conversation.

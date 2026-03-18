---
status: complete
priority: p2
issue_id: "309"
tags: [code-review, performance, mission-control, agent]
dependencies: []
---

# SSE Stream Lacks Server-Side Client Disconnect Detection

## Problem Statement

When a client disconnects (navigates away, closes tab), the SSE stream's `ReadableStream` is cancelled by the browser, but the agent loop continues making OpenRouter API calls and DB writes until natural completion or 300s timeout. Wasted compute on abandoned chats.

## Findings

- **Source**: Performance Oracle (P1-10), Architecture Strategist
- **File**: `src/app/api/agent/[workspaceId]/chat/route.ts:147-190`
- **File**: `src/lib/agent/agent-loop.ts:42` — `signal` parameter exists but SSE route doesn't pass AbortSignal
- The stream `catch { // Stream might be closed }` silently swallows enqueue failures

## Proposed Solutions

### Option A: Pass AbortSignal from ReadableStream cancel callback
```typescript
const abortController = new AbortController()
const stream = new ReadableStream({
  async start(streamController) { /* existing */ },
  cancel() { abortController.abort() },
})
// Pass abortController.signal to runAgentLoop
```
- **Pros**: Zero-cost when client stays connected, immediate abort on disconnect
- **Effort**: Small (10 lines)

Also add ChatPanel unmount cleanup:
```typescript
useEffect(() => () => { abortRef.current?.abort() }, [])
```

## Acceptance Criteria

- [ ] Agent loop stops when client disconnects
- [ ] OpenRouter API calls are aborted via signal
- [ ] ChatPanel cleans up AbortController on unmount

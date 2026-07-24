# Concurrent Agent Chat Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users start and navigate between agent conversations while other conversation tasks continue durably in the background.

**Architecture:** Treat the browser stream as an attachment to the currently open conversation, not as a workspace-wide task lock. Navigation invalidates and aborts only the local stream reader; a scope token prevents stale callbacks from mutating the newly selected conversation. Explicit `null` conversation routing creates a new thread without consulting session storage.

**Tech Stack:** React 19, TypeScript, Next.js 16, AI SDK Workflow transport, Vitest, Testing Library

## Global Constraints

- Do not add a frontend concurrency limit.
- Do not change the backend compute-slot policy.
- Navigation must never call the task cancellation endpoint.
- **Stop** must continue to cancel the currently open task.
- Preserve the existing uncommitted dispatch-status and tool-row deduplication changes in `ChatPanel.tsx` and its tests.

---

### Task 1: Make Explicit New-Conversation Routing Unambiguous

**Files:**
- Modify: `src/lib/agent/client/a47-workflow-chat-transport.ts:142-150`
- Test: `src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts`

**Interfaces:**
- Consumes: `A47WorkflowChatTransportOptions.conversationId?: string | null`
- Produces: request behavior where `null` omits `conversation_id`, `string` sends it, and `undefined` may recover it from session storage

- [ ] **Step 1: Write the failing transport test**

Add a test which stores an old conversation ID, constructs the transport with
`conversationId: null`, sends a user message, and asserts that the parsed
request body does not have a `conversation_id` property.

```ts
it('does not reuse a stored conversation when explicit null requests a new chat', async () => {
  const keys = a47AgentTaskStorageKeys(workspaceId)
  sessionStorage.setItem(keys.conversationId, conversationId)
  const fetchImpl = vi.fn(async () => new Response(
    sseStream([{ type: 'finish', finishReason: 'stop' }]),
  ))
  const transport = createA47WorkflowChatTransport({
    workspaceId,
    conversationId: null,
    fetch: fetchImpl,
  })

  await readAll(await transport.sendMessages({
    chatId: 'new-request',
    messages: [{
      id: 'user-new',
      role: 'user',
      parts: [{ type: 'text', text: 'start fresh' }],
    }] as UIMessage[],
    trigger: 'submit-message',
    messageId: undefined,
    abortSignal: undefined,
  }))

  const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
  expect(body).not.toHaveProperty('conversation_id')
})
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
npm run test:run -- src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts
```

Expected: FAIL because the request body contains the stored conversation ID.

- [ ] **Step 3: Implement the three-state routing**

Build the request body so the fallback is used only when the option is
`undefined`.

```ts
conversation_id: options.conversationId === undefined
  ? sessionStorage.getItem(keys.conversationId) ?? undefined
  : options.conversationId ?? undefined,
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run the command from Step 2.

Expected: all transport tests PASS.

- [ ] **Step 5: Commit the transport regression fix**

```bash
git add src/lib/agent/client/a47-workflow-chat-transport.ts \
  src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts
git commit -m "fix(agent): create explicit new chat conversations"
```

### Task 2: Detach Background Streams Without Cancelling Tasks

**Files:**
- Modify: `src/components/workspace/ChatPanel.tsx:149-584`
- Test: `__tests__/components/workspace/ChatPanel-workflow.test.tsx`

**Interfaces:**
- Consumes: the existing durable task stream, active-task endpoint, and cancellation endpoint
- Produces: `detachCurrentStream(): void`, which invalidates the current stream scope, aborts its reader, clears only open-view streaming state, and never calls the cancellation endpoint

- [ ] **Step 1: Write the failing concurrent-thread regression test**

Use an open `ReadableStream` for the first conversation, click **New Chat**,
assert the composer becomes enabled, send a second instruction, and assert no
cancel request was made.

```ts
it('starts a new chat while the previous durable task keeps running', async () => {
  let firstController: ReadableStreamDefaultController<unknown>
  mocks.reconnectToStream.mockResolvedValue(new ReadableStream({
    start(controller) {
      firstController = controller
      controller.enqueue({ type: 'text-start', id: 'first' })
      controller.enqueue({ type: 'text-delta', id: 'first', delta: 'First task output' })
    },
  }))

  render(<ChatPanel />)
  expect(await screen.findByText('First task output')).toBeInTheDocument()

  fireEvent.click(screen.getByTitle('New Chat'))
  const input = await screen.findByPlaceholderText(/Message Acme agent/)
  expect(input).toBeEnabled()
  fireEvent.change(input, { target: { value: 'Run a second task' } })
  fireEvent.click(screen.getByTitle('Send'))

  await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
  expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(
    '/api/agent/workspace-1/tasks/task-1/cancel',
    expect.anything(),
  )
  firstController!.close()
})
```

- [ ] **Step 2: Run the component test and verify RED**

Run:

```bash
npm run test:run -- __tests__/components/workspace/ChatPanel-workflow.test.tsx
```

Expected: FAIL because the textarea remains disabled after **New Chat**.

- [ ] **Step 3: Add a stale-stream isolation assertion**

Extend the regression with a late first-stream chunk after **New Chat** and
assert it is not rendered in the new conversation.

```ts
firstController!.enqueue({
  type: 'text-delta',
  id: 'first',
  delta: ' stale background output',
})
expect(screen.queryByText(/stale background output/)).not.toBeInTheDocument()
```

- [ ] **Step 4: Implement scoped stream attachments**

Add a monotonically increasing scope ref and helpers:

```ts
const streamScopeRef = useRef(0)

const detachCurrentStream = useCallback(() => {
  streamScopeRef.current += 1
  abortRef.current?.abort()
  abortRef.current = null
  setStreaming(false)
  setActiveTask(null)
  setPendingGeneration(false)
}, [setPendingGeneration])
```

Each send or reconnect captures a new scope. Pass it to
`consumeWorkflowStream`; before every UI mutation and in async completion
handlers, return or skip when `streamScopeRef.current !== scope`.

Call `detachCurrentStream()` before clearing state in `handleNewChat` and
`switchConversation`. Do not call `handleStop`.

Ensure stream `finally` blocks clear `abortRef` and `streaming` only when their
captured scope is still current.

- [ ] **Step 5: Run component tests and verify GREEN**

Run the command from Step 2.

Expected: all ChatPanel workflow tests PASS, including existing Stop,
approval, input-wait, dispatch-status, and tool-deduplication cases.

- [ ] **Step 6: Commit the ChatPanel regression fix**

```bash
git add src/components/workspace/ChatPanel.tsx \
  __tests__/components/workspace/ChatPanel-workflow.test.tsx
git commit -m "fix(agent): allow concurrent chat threads"
```

### Task 3: Verify the Integrated Frontend Behavior

**Files:**
- Verify only; no planned production changes

**Interfaces:**
- Consumes: Tasks 1 and 2
- Produces: evidence that transport routing, durable reconnection, and ChatPanel behavior remain compatible

- [ ] **Step 1: Run focused agent-chat tests**

```bash
npm run test:run -- \
  src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts \
  __tests__/components/workspace/ChatPanel-workflow.test.tsx \
  __tests__/components/workspace/ChatPanel-reconcile.test.tsx
```

Expected: all tests PASS with no unhandled stream errors.

- [ ] **Step 2: Run TypeScript checking**

```bash
npx tsc --noEmit
```

Expected: no errors in the files changed by this plan. The repository currently
has unrelated baseline errors in generated `.next/types`, integration tests,
research-topic tests, and X access-token tests.

- [ ] **Step 3: Inspect the final diff**

```bash
git diff --check HEAD~2..HEAD
git status --short
```

Expected: no whitespace errors and no accidental changes outside the planned
files. Any pre-existing unrelated working-tree changes remain preserved.

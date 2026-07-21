'use client'

import { useChat } from '@ai-sdk/react'
import { WorkflowChatTransport } from '@ai-sdk/workflow'
import {
  getToolName,
  isToolUIPart,
  type DynamicToolUIPart,
  type ToolUIPart,
  type UIMessage,
} from 'ai'
import { useEffect, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

function storageKeys(workspaceId: string) {
  const prefix = `a47-workflow-spike:${workspaceId}`
  return {
    runId: `${prefix}:run-id`,
    taskId: `${prefix}:task-id`,
    conversationId: `${prefix}:conversation-id`,
  }
}

function jsonPreview(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function ApprovalTool({
  workspaceId,
  taskId,
  part,
}: {
  workspaceId: string
  taskId: string | null
  part: ToolUIPart | DynamicToolUIPart
}) {
  const [comment, setComment] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  if (part.state === 'output-available') {
    return <pre className="mt-3 whitespace-pre-wrap text-xs">{jsonPreview(part.output)}</pre>
  }
  if (part.state === 'output-error') {
    return <p className="mt-3 text-sm text-destructive">{part.errorText}</p>
  }

  async function submit(approved: boolean) {
    if (!taskId) return
    setSubmitting(true)
    setResult(null)
    try {
      const response = await fetch(`/api/agent/${workspaceId}/workflow-spike/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId,
          toolCallId: part.toolCallId,
          approved,
          comment: comment.trim() || undefined,
        }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error ?? 'Approval failed')
      setResult(approved ? 'Approval submitted; the workflow is resuming.' : 'Rejection submitted.')
    } catch (error) {
      setResult(error instanceof Error ? error.message : 'Approval failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mt-3 space-y-3">
      <p className="text-xs text-muted-foreground">
        An active configured approver other than the task author must decide.
      </p>
      <Input
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        placeholder="Optional approval note"
        maxLength={1_000}
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={!taskId || submitting} onClick={() => submit(true)}>
          Approve probe
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!taskId || submitting}
          onClick={() => submit(false)}
        >
          Reject
        </Button>
      </div>
      {result && <p className="text-xs text-muted-foreground">{result}</p>}
    </div>
  )
}

function ToolPart({
  workspaceId,
  taskId,
  part,
}: {
  workspaceId: string
  taskId: string | null
  part: UIMessage['parts'][number]
}) {
  if (!isToolUIPart(part)) return null
  const toolName = getToolName(part)

  return (
    <div className="my-3 rounded-sm border border-black/10 bg-background p-3">
      <div className="flex items-center justify-between gap-3">
        <code className="text-xs font-semibold">{toolName}</code>
        <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{part.state}</span>
      </div>
      {'input' in part && part.input !== undefined && (
        <pre className="mt-3 whitespace-pre-wrap text-xs text-muted-foreground">
          {jsonPreview(part.input)}
        </pre>
      )}
      {toolName === 'request_publish_approval' ? (
        <ApprovalTool workspaceId={workspaceId} taskId={taskId} part={part} />
      ) : part.state === 'output-available' ? (
        <pre className="mt-3 whitespace-pre-wrap text-xs">{jsonPreview(part.output)}</pre>
      ) : part.state === 'output-error' ? (
        <p className="mt-3 text-sm text-destructive">{part.errorText}</p>
      ) : null}
    </div>
  )
}

function Message({
  workspaceId,
  taskId,
  message,
}: {
  workspaceId: string
  taskId: string | null
  message: UIMessage
}) {
  return (
    <article className="rounded-sm border border-black/10 bg-card p-4">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {message.role}
      </p>
      {message.parts.map((part, index) => {
        if (part.type === 'text') {
          return <p key={index} className="whitespace-pre-wrap text-sm leading-6">{part.text}</p>
        }
        return (
          <ToolPart
            key={'toolCallId' in part ? part.toolCallId : index}
            workspaceId={workspaceId}
            taskId={taskId}
            part={part}
          />
        )
      })}
    </article>
  )
}

function WorkflowChat({
  workspaceId,
  initialRunId,
}: {
  workspaceId: string
  initialRunId: string | null
}) {
  const keys = useMemo(() => storageKeys(workspaceId), [workspaceId])
  const [input, setInput] = useState('')
  const [runId, setRunId] = useState(initialRunId)
  const [taskId, setTaskId] = useState<string | null>(() => sessionStorage.getItem(keys.taskId))
  const [conversationId, setConversationId] = useState<string | null>(() =>
    sessionStorage.getItem(keys.conversationId),
  )

  const transport = useMemo(() => {
    const captureHeaders: typeof fetch = async (request, init) => {
      const response = await fetch(request, init)
      const nextRunId = response.headers.get('x-workflow-run-id')
      const nextTaskId = response.headers.get('x-a47-task-id')
      const nextConversationId = response.headers.get('x-a47-conversation-id')
      if (nextRunId) {
        sessionStorage.setItem(keys.runId, nextRunId)
        setRunId(nextRunId)
      }
      if (nextTaskId) {
        sessionStorage.setItem(keys.taskId, nextTaskId)
        setTaskId(nextTaskId)
      }
      if (nextConversationId) {
        sessionStorage.setItem(keys.conversationId, nextConversationId)
        setConversationId(nextConversationId)
      }
      return response
    }

    return new WorkflowChatTransport({
      api: `/api/agent/${workspaceId}/workflow-spike`,
      fetch: captureHeaders,
      maxConsecutiveErrors: 5,
      onChatEnd: () => {
        sessionStorage.removeItem(keys.runId)
        setRunId(null)
      },
      prepareSendMessagesRequest: ({ messages, body, headers, credentials }) => ({
        body: {
          ...body,
          messages,
          conversation_id: sessionStorage.getItem(keys.conversationId) ?? undefined,
        },
        headers,
        credentials,
      }),
      prepareReconnectToStreamRequest: ({ headers, credentials }) => {
        const activeRunId = sessionStorage.getItem(keys.runId)
        if (!activeRunId) throw new Error('No active workflow run id')
        return {
          api: `/api/agent/${workspaceId}/workflow-spike/${encodeURIComponent(activeRunId)}/stream`,
          headers,
          credentials,
        }
      },
    })
  }, [keys, workspaceId])

  const { messages, sendMessage, status, error } = useChat({
    resume: Boolean(initialRunId),
    transport,
  })
  const busy = status === 'submitted' || status === 'streaming'

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
      <section className="flex min-h-0 flex-col rounded-sm border border-black/10 bg-background">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 ? (
            <div className="rounded-sm border border-dashed border-black/15 p-5 text-sm text-muted-foreground">
              Try “inspect the workspace”, “run the fake paid action”, or “request publish approval”.
            </div>
          ) : messages.map((message) => (
            <Message key={message.id} workspaceId={workspaceId} taskId={taskId} message={message} />
          ))}
          {error && <p className="text-sm text-destructive">{error.message}</p>}
        </div>
        <form
          className="space-y-3 border-t border-black/10 p-4"
          onSubmit={(event) => {
            event.preventDefault()
            const text = input.trim()
            if (!text || busy || runId) return
            void sendMessage({ text })
            setInput('')
          }}
        >
          <Textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Send one instruction to a durable workflow run…"
            maxLength={10_000}
            rows={3}
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">Status: {status}</span>
            <Button type="submit" disabled={!input.trim() || busy || Boolean(runId)}>
              Start durable turn
            </Button>
          </div>
        </form>
      </section>

      <aside className="space-y-4 rounded-sm border border-black/10 bg-card p-4 text-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Active run</p>
          <code className="mt-2 block break-all text-xs">{runId ?? 'none'}</code>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Task</p>
          <code className="mt-2 block break-all text-xs">{taskId ?? 'unknown'}</code>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Conversation</p>
          <code className="mt-2 block break-all text-xs">{conversationId ?? 'new'}</code>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Share the run ID with a second configured approver. They can reconnect from this page and
          decide a pending approval without receiving the task author’s identity from the browser.
        </p>
      </aside>
    </div>
  )
}

export function WorkflowAgentSpike({
  workspaceId,
  enabled,
}: {
  workspaceId: string
  enabled: boolean
}) {
  const keys = useMemo(() => storageKeys(workspaceId), [workspaceId])
  const [ready, setReady] = useState(false)
  const [initialRunId, setInitialRunId] = useState<string | null>(null)
  const [manualRunId, setManualRunId] = useState('')

  useEffect(() => {
    setInitialRunId(sessionStorage.getItem(keys.runId))
    setReady(true)
  }, [keys])

  if (!enabled) {
    return (
      <div className="p-6">
        <div className="max-w-2xl rounded-sm border border-amber-400/40 bg-amber-50 p-5 text-sm text-amber-950">
          This developer spike is disabled. Set <code>ENABLE_AGENT_WORKFLOW_SPIKE=true</code> only in
          an environment configured for Workflow DevKit and the isolated agent-runtime database role.
        </div>
      </div>
    )
  }

  if (!ready) return <div className="p-6 text-sm text-muted-foreground">Loading workflow state…</div>

  return (
    <div className="flex h-full min-h-[720px] flex-col gap-5 p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">ENG-19 spike</p>
          <h1 className="mt-1 font-display text-2xl font-semibold">Durable agent turn</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Isolated from production chat. One instruction creates one durable, reconnectable workflow run.
          </p>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            const value = manualRunId.trim()
            if (!value) return
            sessionStorage.setItem(keys.runId, value)
            sessionStorage.removeItem(keys.taskId)
            window.location.reload()
          }}
        >
          <Input
            value={manualRunId}
            onChange={(event) => setManualRunId(event.target.value)}
            placeholder="Reconnect another run ID"
            className="w-64"
          />
          <Button type="submit" variant="outline">Reconnect</Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              sessionStorage.removeItem(keys.runId)
              sessionStorage.removeItem(keys.taskId)
              window.location.reload()
            }}
          >
            Clear
          </Button>
        </form>
      </header>

      <WorkflowChat workspaceId={workspaceId} initialRunId={initialRunId} />
    </div>
  )
}

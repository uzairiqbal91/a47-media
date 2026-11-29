'use client'

import { Fragment, useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { useChat } from '@ai-sdk/react'
import { useWorkspace } from './WorkspaceProvider'
import { useFirstPiece } from './useFirstPiece'
import { FirstPieceVerdict } from './FirstPieceVerdict'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { ChatMessage, type ChatMessageData } from './ChatMessage'
import {
  Bot,
  Send,
  Square,
  ChevronDown,
  Plus,
  MessageSquare,
  Loader2,
  Paperclip,
  X,
  Archive,
  ArchiveRestore,
  Search,
  Film,
  FileText,
} from 'lucide-react'
import type { ChatSearchResult } from '@/lib/agent/chat-search'
import { toast } from 'sonner'
import { uploadChatAttachment } from '@/app/w/[workspaceId]/actions'
import {
  createA47WorkflowChatTransport,
  type ActiveAgentTaskSnapshot,
  type PendingClarifyingQuestions,
} from '@/lib/agent/client/a47-workflow-chat-transport'
import { CLIENT_OUT_OF_USAGE_QUESTION, chatSendErrorNotice } from '@/lib/agent/client/chat-send-errors'
import {
  QUEUE_GIVE_UP_NOTICES,
  QUEUE_WAITING_NOTICE,
  QUEUE_WAITING_ON_QUESTION_NOTICE,
  queueGiveUpReason,
  queueOwnsThisTab,
  retryDelayMs,
  type QueueGiveUpReason,
  type QueuedSend,
} from '@/lib/agent/client/chat-send-queue'
import { postAgentTaskInput } from '@/lib/agent/client/post-task-input'
import {
  formatAnswersForModel,
  type ClarifyingAnswer,
  type ClarifyingQuestion,
} from '@/lib/agent/clarifying-questions'
import {
  MAX_CHAT_ATTACHMENTS_PER_TURN,
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_CHAT_VIDEO_BYTES,
  CHAT_VIDEO_ACCEPT,
  chatVideoContentType,
  CHAT_DOCUMENT_ACCEPT,
  CHAT_ACCEPTED_FILES_SENTENCE,
  MAX_CHAT_DOCUMENT_BYTES,
  chatDocumentContentType,
  attachmentOnlyMessage,
  type ChatAttachmentRef,
} from '@/lib/agent/chat-attachments'
import { uploadChatVideo } from '@/lib/workspace/upload-chat-video'
import {
  formatAgentTaskProgress,
  isChatChromeIdleStatus,
  isWaitingForComputeSlot,
  resolveChatStopChrome,
  streamingHeaderActivityLabel,
} from '@/lib/agent/progress-labels'
import { COMPUTE_SLOT_TIMEOUT_ERROR_CODE } from '@/lib/agent/durable/contracts'
import { clientVisibleUserContent } from '@/lib/automation/client-visible-instruction'

import { AgentTaskStatus } from './AgentTaskStatus'
import { AgentApprovalCard } from './AgentApprovalCard'
import { DelayedTaskInputCard, isAskOperatorHold } from './AgentTaskInputCard'
import { ClarifyingQuestions, ClarifyingQuestionsSummary, type ClarifyingQuestionsHandle } from './ClarifyingQuestions'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { WORKSPACE_SPLIT_HEADER_CLASS } from './panel-chrome'
import { useChatSwitcher, type ConversationSummary } from './useChatSwitcher'
import {
  uiMessagesToChatMessages,
  CONTENT_PRODUCING_TOOLS,
  settleRunningToolParts,
  retainUnpersistedStreamedMessages,
  isSoloOperatorThread,
  type ChatUserMessageMetadata,
} from './chat-ui-messages'
import { groupToolMessagesForDisplay, type ToolGroupStep } from './chat-tool-group'
import { ChatPieceLinks } from './ChatPieceLinks'
import { useAgentReplyAnnouncement } from './chat-reply-announcement'
import { DeskLearnedHabitsButton } from './DeskLearnedHabitsButton'
import { readChatComposer, writeChatComposer, type UnsentChatSend } from './chat-composer-storage'
import type { ChatPieceLink } from '@/lib/agent/chat-piece-links'

interface DbMessage {
  id: string
  role: string
  message_type: string
  content: string
  metadata: Record<string, unknown> | null
  senderName?: string | null
  isOwn?: boolean
  fromAutomation?: boolean
}

export function mapDbMessage(m: DbMessage): ChatMessageData {
  const messageType = m.message_type as ChatMessageData['messageType']
  const metadata = m.metadata || undefined
  const visible = m.role === 'user'
    ? clientVisibleUserContent(m.content, {
      fromAutomation: m.fromAutomation ?? metadata?.fromAutomation,
    })
    : { content: m.content, fromAutomation: false }
  return {
    id: m.id,
    role: m.role === 'agent' ? 'agent' : m.role === 'user' ? 'user' : 'system',
    messageType,
    content: visible.content,
    senderName: m.senderName ?? null,
    fromAutomation: visible.fromAutomation,
    ...(typeof m.isOwn === 'boolean' ? { isOwn: m.isOwn && !visible.fromAutomation } : {}),
    // A tool_call loaded from history is a COMPLETED past action — flag it done so it never renders
    // as a perpetual spinner after a page refresh (the persisted content is "Calling <tool>").
    metadata:
      messageType === 'tool_call' ? { ...(metadata ?? {}), done: true } : metadata,
  }
}

/** The chat tools whose video is made in the background after the turn ends. */
const BACKGROUND_VIDEO_TOOLS = new Set(['make_reel', 'make_slideshow'])
/** How often, and for how long, a chat waiting on such a video looks for what it says next. */
export const BACKGROUND_VIDEO_POLL_MS = 20_000
export const BACKGROUND_VIDEO_WATCH_MS = 15 * 60_000

/**
 * Andre, 15 Oct — a video started in this chat is made after the turn ends, and when it fails early the
 * chat is told in a message written minutes later (staging: it showed only once the chat was reopened).
 * True while the last tool of the chat started such a video and at most the agent's own note on it
 * has come since: the chat keeps looking until the next message lands. PURE.
 */
export function awaitsBackgroundVideo(messages: readonly ChatMessageData[]): boolean {
  const toolOf = (m: ChatMessageData) => (typeof m.metadata?.toolName === 'string' ? m.metadata.toolName : m.messageType === 'tool_call' ? m.content.split(':')[0].trim() : '')
  let last = -1
  messages.forEach((m, i) => { if (m.messageType === 'tool_call') last = i })
  if (last < 0 || !BACKGROUND_VIDEO_TOOLS.has(toolOf(messages[last]))) return false
  const after = messages.slice(last + 1)
  return after.length <= 1 && after.every((m) => m.role === 'agent')
}

/**
 * #360.2 (R7) — end-of-turn reconcile MERGES by DB id instead of swapping the whole list.
 *
 * The agent loop persists every user/agent/tool_call message before `done`, so `dbMessages` is the
 * authoritative set (deduped here by id, defensively). What it does NOT persist is the client-only
 * "✅ Content ready" completion note (`done-*`), so we re-append the surviving ones — losing them was
 * the visible #360.2 bug. The transient `status-*`/`err-*` bubbles and the streamed client bubbles
 * (`agent-*`/`tool-*`/`user-*`) are dropped HERE: each is superseded by its authoritative DB row —
 * the ones the DB does not yet account for stay alive on the SDK side instead, which is
 * `retainUnpersistedStreamedMessages`'s job (ENG-491). Carrying a row in both lists would
 * duplicate it. Merging (rather than a wholesale `setMessages(dbMessages)`) also
 * keeps the DB-backed rows' keys stable across the reconcile, removing the remount flicker.
 */
export function reconcileMessages(
  prev: ChatMessageData[],
  dbMessages: ChatMessageData[],
): ChatMessageData[] {
  const seen = new Set<string>()
  const merged: ChatMessageData[] = []
  for (const m of dbMessages) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    merged.push(m)
  }
  for (const m of prev) {
    if (m.id.startsWith('done-') && !seen.has(m.id)) {
      seen.add(m.id)
      merged.push(m)
    }
  }
  return merged
}

function promoteDispatchingTask(
  task: ActiveAgentTaskSnapshot | null,
): ActiveAgentTaskSnapshot | null {
  if (task?.status !== 'dispatching') return task
  return {
    ...task,
    status: 'running',
    currentStage: task.currentStage === 'dispatching' ? 'running' : task.currentStage,
  }
}

/** The last question set answered in this panel. Keyed by task: wait sequences restart per task. */
export interface AnsweredQuestionSet {
  taskId: string
  waitSequence: number
}

/** Local decisions the poll must not undo — it reads the server, which has not seen them yet. */
export interface LocalTaskEdits {
  answered: AnsweredQuestionSet | null
  decidedApprovalIds: readonly string[]
}

/**
 * ENG-491 — MERGE a server snapshot into task state. Not a replacement: the poll reads a row that
 * has not yet seen what the operator just did, so applying it verbatim walks their actions back.
 *
 * Three things are preserved or corrected on the way in:
 *
 * 1. **Answered waits.** A poll in flight when an answer is posted still carries that wait, and
 *    re-opening the card on top of the reply box is the same defect from the other side. Matched on
 *    the SAME task — wait sequences restart per task, so a bare number would let one task's
 *    answered sequence suppress the next task's genuine question 1, forever. The task is then shown
 *    as RESUMING rather than left on `waiting`, because `AgentTaskStatus` hides `waiting` outright:
 *    stripping the card without that would leave a blank panel, which is the very symptom this
 *    ticket exists to remove.
 *
 * 2. **Decided approvals.** `AgentApprovalCard` removes an approval optimistically once its POST
 *    lands. The server still lists it, so restoring the array remounts a live, clickable card for a
 *    decision already made — and a second click posts a second decision.
 *
 * 3. **`streamTailIndex`.** The active-task route does not return it (only the stream's response
 *    header carries it), so a raw snapshot writes `null` over the value `onStreamTailIndex` set and
 *    a later reconnect asks for the wrong offset.
 *
 * Returns `current` unchanged when nothing moved, so an 8-second poll on a long task does not
 * re-render the panel — and does not hand `ClarifyingQuestions`/`AgentApprovalCard` fresh array
 * identities — every tick for minutes on end.
 */
export function mergePolledTaskSnapshot(
  current: ActiveAgentTaskSnapshot | null,
  snapshot: ActiveAgentTaskSnapshot,
  local: LocalTaskEdits,
): ActiveAgentTaskSnapshot {
  let next = promoteDispatchingTask(snapshot) as ActiveAgentTaskSnapshot

  next = {
    ...next,
    streamTailIndex: next.streamTailIndex ?? current?.streamTailIndex ?? null,
    approvals: next.approvals.filter((a) => !local.decidedApprovalIds.includes(a.id)),
  }

  const answered = local.answered
  const wait = next.inputWaitSequence ?? next.pendingQuestions?.waitSequence ?? null
  if (
    answered
    && answered.taskId === next.taskId
    && wait !== null
    && wait <= answered.waitSequence
  ) {
    next = {
      ...next,
      status: 'running',
      currentStage: 'resuming',
      statusReason: null,
      inputWaitSequence: null,
      pendingQuestions: null,
    }
  }

  return sameTaskSnapshot(current, next) ? (current as ActiveAgentTaskSnapshot) : next
}

/**
 * ENG-495 — after Stop, the next active-task poll still returns the same row as `cancelling`
 * (non-terminal on the server). Re-adopting it put the chip back on "Stopping".
 */
export function shouldAdoptPolledTaskAfterStop(
  stopRequested: boolean,
  stoppedTaskId: string | null,
  snapshot: { taskId: string } | null,
): boolean {
  if (!stopRequested) return true
  if (!snapshot) return false
  return snapshot.taskId !== stoppedTaskId
}

/** Field-wise compare of the parts the panel renders. Cheap, and avoids a per-tick re-render. */
function sameTaskSnapshot(
  a: ActiveAgentTaskSnapshot | null,
  b: ActiveAgentTaskSnapshot,
): boolean {
  if (!a) return false
  return a.taskId === b.taskId
    && a.createdAt === b.createdAt
    && a.status === b.status
    && a.currentStage === b.currentStage
    && a.statusReason === b.statusReason
    && a.waitSequence === b.waitSequence
    && a.streamTailIndex === b.streamTailIndex
    && a.inputWaitSequence === b.inputWaitSequence
    && (a.progress ?? null) === (b.progress ?? null)
    && JSON.stringify(a.pendingQuestions) === JSON.stringify(b.pendingQuestions)
    && JSON.stringify(a.approvals) === JSON.stringify(b.approvals)
}

/**
 * ENG-491 — one decision for a finish chunk with a reason: stay on the task, or hand over.
 *
 * The stream ending is not the turn ending. These three stays used to be adjacent early-returns in
 * `handleTurnFinish`; one sticky arm (`answeredWaitRef` as a standing resume) looped reconnects
 * after the operator had already continued. Keep the policy here so the callback stays a dispatch.
 */
type FinishStay =
  | { kind: 'parked'; task: ActiveAgentTaskSnapshot }
  | { kind: 'pending_resume'; taskId: string }
  | { kind: 'hold_card' }
  | { kind: 'handover' }

function stayAfterFinish(input: {
  parked: ActiveAgentTaskSnapshot | null
  current: ActiveAgentTaskSnapshot | null
  pendingResume: { taskId: string } | null
}): FinishStay {
  if (input.parked) return { kind: 'parked', task: input.parked }
  if (
    input.pendingResume
    && input.current
    && input.pendingResume.taskId === input.current.taskId
  ) {
    return { kind: 'pending_resume', taskId: input.pendingResume.taskId }
  }
  if (input.current?.status === 'waiting' && input.current.statusReason === 'user_input') {
    return { kind: 'hold_card' }
  }
  return { kind: 'handover' }
}

function formatRelativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(dateStr).toLocaleDateString()
}

/**
 * How many times one turn may re-open a dropped stream. Each buys another `maxDuration` (800s since ENG-1016) of
 * listening, so five bounds a turn nothing will ever finish to about an hour of reconnecting instead
 * of forever. Real turns land far inside it: the longest measured is 470s, or two attaches.
 */
const MAX_STREAM_REATTACHES = 5

/** Statuses where "Online" is the honest badge — the task is over. Mirrors `AgentTaskStatus`. */
const TERMINAL_TASK_STATUSES = new Set(['completed', 'failed', 'cancelled'])

/** ENG-1719 — shown under the box when Enter is pressed while the agent is still on the last message. */
export const AGENT_STILL_WORKING_NOTE = 'The agent is still working. Send this when it finishes.'

export const ACTIVE_TASK_POLL_MS = 15_000
/**
 * ENG-848 — while the task is actually working, ask every 3 s instead of every 15 s. Two reasons:
 * the progress line ("Painting the slides (3 of 5 done)") is only as fresh as this poll, and when the
 * stream has closed during a long tool call this poll is what notices the turn finished — at 15 s
 * with two misses required, the final reply could land up to 30 s late. A task waiting on a person
 * or on nothing goes back to 15 s, and so does a hidden tab.
 */
export const ACTIVE_TASK_FAST_POLL_MS = 3_000
export const ACTIVE_TASK_GONE_POLLS = 2
/** ENG-2474 — how long a "Getting the questions ready…" hold is polled at the fast cadence. */
export const QUESTION_SET_FAST_POLL_WINDOW_MS = 60_000

const WORKING_TASK_STATUSES = new Set(['queued', 'dispatching', 'running'])

export function activeTaskPollDelayMs(
  task: (Pick<ActiveAgentTaskSnapshot, 'status'> & Partial<Pick<ActiveAgentTaskSnapshot, 'statusReason' | 'currentStage' | 'pendingQuestions'>>) | null,
  tabHidden: boolean,
): number {
  if (tabHidden || !task) return ACTIVE_TASK_POLL_MS
  // ENG-2474 — "Getting the questions ready…" lasts seconds (the set is written right after the
  // park), so it is polled like work in progress, not like a wait on a person.
  if (awaitingQuestionSet(task)) return ACTIVE_TASK_FAST_POLL_MS
  return WORKING_TASK_STATUSES.has(task.status) ? ACTIVE_TASK_FAST_POLL_MS : ACTIVE_TASK_POLL_MS
}

/**
 * ENG-2474 — the task has parked on `ask_operator` and its question set has not reached this tab
 * yet: the panel shows "Getting the questions ready…" until a poll brings the set. PURE.
 */
export function awaitingQuestionSet(
  task: (Pick<ActiveAgentTaskSnapshot, 'status'> & Partial<Pick<ActiveAgentTaskSnapshot, 'statusReason' | 'currentStage' | 'pendingQuestions'>>) | null,
): boolean {
  return Boolean(task
    && task.status === 'waiting'
    && task.statusReason === 'user_input'
    && isAskOperatorHold(task.currentStage)
    && !task.pendingQuestions)
}

/** The running step's trailing line: what the pipeline is doing, then how long it has taken. */
export function runningStepProgressLabel(
  progress: string | null | undefined,
  elapsedLabel: string | null,
): string | null {
  const parts = [progress?.trim() || null, elapsedLabel].filter((part): part is string => Boolean(part))
  return parts.length > 0 ? parts.join(' · ') : null
}
/**
 * ENG-780 — gaps between the post-finish park re-checks: 2.5 s, then 7.5 s, then 15 s after the
 * stream closed. An object rather than a bare array so a test can shorten the gaps in place.
 */
export const PARK_RECHECK_DELAYS = { ms: [2_500, 5_000, 7_500] }
const DEAD_TURN_NOTICE =
  "This turn stopped before it finished. If the article already appeared in the feed, it's saved — you can keep going."
const SLOW_TURN_NOTICE =
  "This turn is taking too long. If the article already appeared in the feed, it's saved — you can keep going."

interface PendingAttachment {
  id: string
  name: string
  previewUrl: string
  path?: string
  uploading: boolean
  /** ENG-566 — a video chip shows a film icon and the file size, never an `<img>`. ENG-978 — a document a page icon. */
  kind?: 'image' | 'video' | 'document'
  /** Human-readable size, shown on a video chip so a slow upload reads as "big" rather than "stuck". */
  sizeLabel?: string
}

/** MB, one decimal under 10 — enough for "why is this slow", not a precision claim. */
function fileSizeLabel(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`
}

function revokeBlobPreview(attachment: PendingAttachment) {
  if (attachment.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(attachment.previewUrl)
  }
}

function SwitcherNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-3 py-3 type-micro text-muted-foreground">
      {children}
    </div>
  )
}

function ConversationRow({
  conv,
  isCurrent,
  onSelect,
  action,
  onAction,
  busy,
}: {
  conv: ConversationSummary
  isCurrent: boolean
  onSelect: (conv: ConversationSummary) => void
  action: 'archive' | 'restore'
  onAction: (conv: ConversationSummary) => void
  busy: boolean
}) {
  const archived = Boolean(conv.archived_at)
  const ActionIcon = action === 'archive' ? Archive : ArchiveRestore
  const actionLabel = action === 'archive' ? 'Archive chat' : 'Restore chat'
  return (
    <div className={`group flex items-start rounded-md transition-colors ${
      isCurrent ? 'bg-primary/5' : 'hover:bg-muted/50'
    }`}>
      <button
        onClick={() => onSelect(conv)}
        className="flex min-h-[44px] lg:min-h-0 min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left text-foreground"
      >
        <MessageSquare className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-sans text-xs font-medium">
            {conv.title}
            {archived && (
              <span className="ml-1.5 rounded border border-border px-1 py-px align-middle type-micro uppercase text-muted-foreground">
                Archived
              </span>
            )}
          </p>
          <p className="mt-0.5 font-sans type-micro text-muted-foreground">
            {archived && conv.archived_at
              ? `Archived ${formatRelativeTime(conv.archived_at)}${
                  conv.archivedBy ? ` by ${conv.archivedBy.name}` : ''
                }`
              : `${formatRelativeTime(conv.created_at)}${
                  conv.owner ? ` · started by ${conv.owner.name}` : ''
                }`}
          </p>
        </div>
      </button>
      <button
        type="button"
        title={actionLabel}
        aria-label={actionLabel}
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation()
          onAction(conv)
        }}
        /**
         * ENG-439 U15 (R11) — 24px and hover-only is a desktop affordance twice over: a thumb
         * cannot hit it and a touch screen has no hover to reveal it with. Below `lg` it is a
         * normal 44px control that is simply THERE; the reveal-on-hover behaviour is kept, scoped
         * to `lg`, where a pointer exists to trigger it.
         */
        className="mr-1.5 mt-0 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded text-muted-foreground opacity-100 transition-opacity hover:bg-muted hover:text-foreground disabled:opacity-50 lg:mt-1.5 lg:h-6 lg:w-6 lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100"
      >
        {busy
          ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
          : <ActionIcon className="h-3.5 w-3.5" />}
      </button>
    </div>
  )
}

function SearchResultRow({
  result,
  onSelect,
}: {
  result: ChatSearchResult
  onSelect: (result: ChatSearchResult) => void
}) {
  return (
    <button
      onClick={() => onSelect(result)}
      className="flex w-full items-start gap-2 rounded-md px-3 py-2 text-left text-foreground transition-colors hover:bg-muted/50"
    >
      <MessageSquare className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-sans text-xs font-medium">
          {result.title}
          {result.archived && (
            <span className="ml-1.5 rounded border border-border px-1 py-px align-middle type-micro uppercase text-muted-foreground">
              Archived
            </span>
          )}
        </p>
        <p className="mt-0.5 line-clamp-2 font-sans type-micro text-muted-foreground">
          {result.snippetSegments.length > 0
            ? result.snippetSegments.map((segment, index) =>
                segment.match ? (
                  <mark key={index} className="rounded-sm bg-primary/15 px-0.5 text-foreground">
                    {segment.text}
                  </mark>
                ) : <span key={index}>{segment.text}</span>)
            : result.snippet}
        </p>
        <p className="mt-0.5 font-sans type-micro text-muted-foreground">
          {result.senderName ? `${result.senderName} · ` : ''}
          {formatRelativeTime(result.createdAt)}
        </p>
      </div>
    </button>
  )
}


/**
 * ENG-478 — reads the question set off the active-task payload.
 *
 * Fails CLOSED to `null`: a malformed set renders nothing and the operator gets the plain reply
 * box, which still works. Rendering a half-parsed set would put an unanswerable card over the only
 * way to reply.
 */
function parsePendingQuestions(value: unknown): PendingClarifyingQuestions | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (!Array.isArray(row.questions) || row.questions.length === 0) return null
  const questions: ClarifyingQuestion[] = []
  for (const entry of row.questions) {
    if (!entry || typeof entry !== 'object') return null
    const item = entry as Record<string, unknown>
    if (typeof item.question !== 'string' || !Array.isArray(item.options)) return null
    const options = item.options.filter((option): option is string => typeof option === 'string')
    if (options.length < 2) return null
    questions.push({ question: item.question, options })
  }
  return {
    id: String(row.id ?? ''),
    waitSequence: Number(row.waitSequence ?? 0),
    questions,
    expiresAt: String(row.expiresAt ?? ''),
    // Fails CLOSED: an older server that does not send the field yields a read-only card rather
    // than an interactive one whose every click ends in a 403.
    canAnswer: row.canAnswer === true,
  }
}

function snapshotFromActiveTask(value: unknown): ActiveAgentTaskSnapshot | null {
  const task = (value as { task?: Record<string, unknown> | null })?.task
  if (!task) return null
  return {
    taskId: String(task.id),
    createdAt: typeof task.createdAt === 'string' ? task.createdAt : null,
    status: task.status as ActiveAgentTaskSnapshot['status'],
    currentStage: typeof task.currentStage === 'string' ? task.currentStage : null,
    statusReason: (task.waitReason ?? null) as ActiveAgentTaskSnapshot['statusReason'],
    waitSequence: Number(task.waitSequence ?? 0),
    streamTailIndex: Number.isInteger(task.streamTailIndex) ? Number(task.streamTailIndex) : null,
    inputWaitSequence: Number.isInteger(task.inputWaitSequence) ? Number(task.inputWaitSequence) : null,
    pendingQuestions: parsePendingQuestions(task.pendingQuestions),
    progress: typeof task.progress === 'string' && task.progress.trim() ? task.progress.trim() : null,
    approvals: Array.isArray(task.pendingApprovals)
      ? task.pendingApprovals.map((approval) => {
          const row = approval as Record<string, unknown>
          return {
            id: String(row.id),
            toolCallId: typeof row.toolCallId === 'string' ? row.toolCallId : null,
            actionType: String(row.actionType),
            safeSummary: String(row.safeSummary),
            quotedMaxCredits: Number.isFinite(row.quotedMaxCredits as number)
              ? Number(row.quotedMaxCredits)
              : undefined,
            expiresAt: typeof row.expiresAt === 'string' ? row.expiresAt : undefined,
          }
        })
      : [],
  }
}

export function ChatPanel() {
  const isPhone = useIsPhoneViewport()
  const {
    workspace,
    viewerName,
    bumpFeedRefresh,
    feedRefreshKey,
    setPendingGeneration,
    setActiveConversationId,
    chatOpenRequest,
    clearChatOpenRequest,
    takeChatOpenOrigin,
  } = useWorkspace()
  /**
   * ENG-214 — the rendered list is composed, not owned:
   *   dbMessages  authoritative persisted rows (history load + end-of-turn reconcile)
   *   useChat     the LIVE turn — the SDK owns it, we only project it (`uiMessagesToChatMessages`)
   *   notes       client-only bubbles the server never persists (errors, `done-*` completion notes)
   * The live turn is cleared into `dbMessages` on finish — all but the tail the server has not
   * persisted yet (`retainUnpersistedStreamedMessages`), so a row is never in two of them at once
   * and never in neither.
   */
  const [dbMessages, setDbMessages] = useState<ChatMessageData[]>([])
  const [notes, setNotes] = useState<ChatMessageData[]>([])
  /**
   * ENG-1213 — the composer and a not-yet-accepted send start from this tab's last copy of them.
   * A panel reset in the first seconds after a workspace opens (a shell remount, a reload) used to
   * take the typed text with it and abort the send it was in, so the operator's first message
   * vanished with no row and no run. See `chat-composer-storage.ts`.
   */
  const [restoredComposer] = useState(() => readChatComposer(workspace.id))
  const [input, setInput] = useState(
    () => restoredComposer?.draft || restoredComposer?.unsent?.text || '',
  )
  const [unsentSend, setUnsentSend] = useState<UnsentChatSend | null>(
    () => restoredComposer?.unsent ?? null,
  )
  const unsentSendRef = useRef(unsentSend)
  unsentSendRef.current = unsentSend
  useEffect(() => {
    writeChatComposer(workspace.id, { draft: input, unsent: unsentSend })
  }, [input, unsentSend, workspace.id])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [conversationTitle, setConversationTitle] = useState<string | null>(null)
  // Whether the viewer may post in the LOADED conversation (R13). A new chat (null id) is always
  // replyable; a loaded conversation follows its `canReply` flag from the conversations API.
  const [canReply, setCanReply] = useState(true)
  const [loadedArchived, setLoadedArchived] = useState(false)
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [jumpNote, setJumpNote] = useState<string | null>(null)
  const [pendingJump, setPendingJump] = useState<{ convId: string; messageId: string } | null>(null)
  /** ENG-1002 — the pieces each reply made, for the OPEN conversation only (keyed so a switch never shows another chat's). */
  const [pieceLinks, setPieceLinks] = useState<{ conversationId: string; links: Record<string, ChatPieceLink[]> } | null>(null)
  const [activeTask, setActiveTask] = useState<ActiveAgentTaskSnapshot | null>(null)
  /** ENG-495 — operator asked this tab to stop; chrome goes idle even if the row is still cancelling. */
  const [stopRequested, setStopRequested] = useState(false)
  // ENG-478 — the clarifying-question walk-through's transient UI state.
  const [answeringQuestions, setAnsweringQuestions] = useState(false)
  const [questionError, setQuestionError] = useState<string | null>(null)
  const [questionStep, setQuestionStep] = useState<{ index: number; total: number } | null>(null)
  const [answeredInterviews, setAnsweredInterviews] = useState<Array<{
    questions: readonly ClarifyingQuestion[]
    answers: readonly ClarifyingAnswer[]
  }>>([])
  const clarifyingRef = useRef<ClarifyingQuestionsHandle | null>(null)
  /** ENG-491 — the last set answered here; keeps a late poll from re-opening the card. */
  const answeredWaitRef = useRef<AnsweredQuestionSet | null>(null)
  /**
   * One-shot resume after a human continue. `answeredWaitRef` must NOT double as this: that ref
   * lives until the conversation switches, so a later real finish would reconnect forever.
   * Set on answer/approval; `listenToTaskStream` clears it when it actually starts a resume;
   * `handleTurnFinish` consumes it only if the original stream was still open at click time.
   */
  const pendingResumeRef = useRef<{ taskId: string } | null>(null)
  /**
   * Reconnect to a task whose stream has already closed (a parked ask, then an answer).
   * Assigned once `chatRef` exists; the answer POST is declared above that.
   */
  const listenToTaskStreamRef = useRef<(taskId: string) => void>(() => {})

  /**
   * Posts a completed answer set to the SAME endpoint a typed reply uses.
   *
   * "No separate code path for the answer" is an acceptance criterion, not a preference: a clicked
   * answer and a typed one must wake the task identically or the two diverge the first time one of
   * them is changed. The prose in `message` is what the model reads; `answers` is the structured
   * record the ask-quality measurement reads.
   */
  const submitClarifyingAnswers = useCallback(async (
    taskId: string,
    waitSequence: number,
    questions: readonly ClarifyingQuestion[],
    answers: readonly ClarifyingAnswer[],
  ) => {
    setAnsweringQuestions(true)
    setQuestionError(null)
    try {
      await postAgentTaskInput({
        workspaceId: workspace.id,
        taskId,
        waitSequence,
        message: formatAnswersForModel(questions, answers),
        answers,
      })
      setQuestionStep(null)
      setAnsweredInterviews((prev) => [...prev, { questions, answers }])
      // ENG-491 — record it BEFORE the state write: the poll now applies server snapshots, and one
      // already in flight can still be carrying the set that was just answered.
      answeredWaitRef.current = { taskId, waitSequence }
      setActiveTask((current) => current
        ? {
            ...current,
            status: 'dispatching',
            currentStage: 'resuming',
            statusReason: null,
            pendingQuestions: null,
          }
        : current)
      // The parked turn already closed its stream. Without this, the server keeps writing and
      // the panel stays on the last line until a reload runs `loadActiveTask`.
      pendingResumeRef.current = { taskId }
      listenToTaskStreamRef.current(taskId)
    } catch (error) {
      setQuestionError(error instanceof Error ? error.message : 'Could not send your answers')
    } finally {
      setAnsweringQuestions(false)
    }
  }, [workspace.id])
  const activeTaskRef = useRef(activeTask)
  activeTaskRef.current = activeTask
  const stopRequestedRef = useRef(false)
  const stoppedTaskIdRef = useRef<string | null>(null)
  /** ENG-491 — approvals decided here; the poll's snapshot has not seen the decision yet. */
  const decidedApprovalsRef = useRef<string[]>([])
  /** ENG-491 — one-shot re-check after a finish, for the race where the row flips late. */
  const parkRecheckRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /**
   * ENG-491 — the local edits above are all scoped to ONE conversation's task. Carrying them across
   * a switch would suppress the next conversation's genuine question or approval, and that failure
   * is silent: the card simply never appears again.
   */
  const resetLocalTaskEdits = useCallback(() => {
    answeredWaitRef.current = null
    pendingResumeRef.current = null
    decidedApprovalsRef.current = []
    stopRequestedRef.current = false
    stoppedTaskIdRef.current = null
    setStopRequested(false)
    setStartedTaskId(null)
    setAnsweredInterviews([])
    if (parkRecheckRef.current) {
      clearTimeout(parkRecheckRef.current)
      parkRecheckRef.current = null
    }
  }, [])
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  /**
   * Identity of the SDK chat instance. A LOADED conversation keys by its id; a fresh chat keys by a
   * local nonce that deliberately OUTLIVES the server assigning a conversation id mid-turn — re-keying
   * on that header would tear down the hook and drop the reply being streamed into it.
   */
  const [chatKey, setChatKey] = useState(() => `new-${crypto.randomUUID()}`)
  const switchGenerationRef = useRef(0)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  /** The growing content INSIDE the scroller — the box whose height changes are worth watching. */
  const messagesContentRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const attachInputRef = useRef<HTMLInputElement>(null)
  const conversationIdRef = useRef<string | null>(conversationId)
  const recoveredConversationRef = useRef<string | null>(null)
  const streamScopeRef = useRef(0)

  // Share the open conversation with the workspace so the Chat+Feed panel scopes to this session.
  useEffect(() => {
    conversationIdRef.current = conversationId
    setActiveConversationId(conversationId)
  }, [conversationId, setActiveConversationId])

  const shouldAutoScrollRef = useRef(true)
  /** ENG-499 — set by a send, consumed by the next scroll: animate that jump, not the stream. */
  const smoothScrollOnceRef = useRef(false)

  /**
   * ONE transport for the life of this chat instance, as `useChat` requires. Everything that varies
   * per TURN (the conversation id the server mints mid-stream, this turn's attachments) is read
   * through a getter at request time — see `A47WorkflowChatTransportOptions`.
   */
  const turnAttachmentsRef = useRef<ChatAttachmentRef[] | null>(null)
  const clientRequestIdRef = useRef<string | null>(null)
  /** ENG-540 — the text of the send in flight, so a refusal can put it back in the composer. */
  const refusableTextRef = useRef('')
  /**
   * ENG-540 — a send the server refused, waiting for the conversation to free up.
   *
   * State AND ref: the banner renders from the state, while the retry loop and the transport's
   * `clientRequestId` getter read the ref, because both run outside the render that set it.
   */
  const [queuedSend, setQueuedSend] = useState<QueuedSend | null>(null)
  const queuedSendRef = useRef<QueuedSend | null>(null)
  queuedSendRef.current = queuedSend
  /**
   * Set by `onError` when the failure was a 429, read by the retry loop and by `handleTurnFinish`.
   * Cleared before every attempt rather than by its readers, so one attempt's verdict cannot be
   * consumed by whichever of them happens to run first.
   */
  const busyRefusalRef = useRef(false)
  /**
   * ENG-1144 — set for ONE re-send after staff choose "Run on A47" on a client-out-of-usage refusal;
   * the transport adds `runOnA47: true` to that body, and the accepted turn clears it.
   */
  const runOnA47Ref = useRef(false)
  const [a47Offer, setA47Offer] = useState<{ text: string } | null>(null)
  /**
   * ENG-540 — the task THIS tab started, as opposed to one it is only watching.
   *
   * Every tab on a conversation sees the same live task, which is right for a progress badge and
   * wrong for a question: a tab whose own send was refused did not raise that question, cannot see
   * what it is about, and is being asked to answer for a turn somebody else's typing started.
   */
  const [startedTaskId, setStartedTaskId] = useState<string | null>(null)
  const startedTaskIdRef = useRef<string | null>(null)
  startedTaskIdRef.current = startedTaskId
  const chatKeyRef = useRef(chatKey)
  chatKeyRef.current = chatKey
  const refreshConversationsRef = useRef<(() => void) | null>(null)
  const resumeTaskIdRef = useRef<string | null>(null)
  /** Owns the reconnect fetch, which `chat.stop()` cannot reach — see `reconnectSignal`. */
  const resumeAbortRef = useRef<AbortController | null>(null)
  /**
   * Re-attaches spent on the CURRENT turn, reset the moment one finishes properly. Each buys another
   * `maxDuration` (800s) of listening, so this bounds a turn nothing will ever finish to about an hour
   * of reconnecting rather than forever. See `handleTurnFinish`.
   */
  const reattachCountRef = useRef(0)
  /** `handleTurnFinish` is defined above `loadActiveTask` and needs to call it. */
  const loadActiveTaskRef = useRef<((conversationId: string) => Promise<void>) | null>(null)
  const deadTurnHandledRef = useRef(false)

  const transport = useMemo(() => {
    // Captured, then compared against the ref: a response for a chat the operator has already
    // switched away from must not write its task id into the panel they are now looking at.
    const owner = chatKey
    const isCurrent = () => chatKeyRef.current === owner
    return createA47WorkflowChatTransport({
      workspaceId: workspace.id,
      conversationId: () => conversationIdRef.current,
      initialStartIndex: -50,
      taskId: () => resumeTaskIdRef.current,
      reconnectSignal: () => resumeAbortRef.current?.signal,
      attachments: () => turnAttachmentsRef.current ?? undefined,
      // ENG-540 — the queued id wins. A retry MUST carry the id its first attempt was refused
      // under: that is what makes `create_agent_turn` resolve it to the same task instead of
      // opening a second one. The `??` fallback below is a real hazard for a retry — a fresh uuid
      // per attempt would be a fresh turn per attempt — so the queue never relies on it.
      clientRequestId: () => queuedSendRef.current?.clientRequestId
        ?? clientRequestIdRef.current
        ?? crypto.randomUUID(),
      runOnA47: () => runOnA47Ref.current,
      onTaskId: (taskId) => {
        runOnA47Ref.current = false
        // ENG-1213 — the server has the message now; a reset must not hand it back to re-send.
        // Matched by request id, because a RECONNECT (opening a chat with a live task) also carries
        // a task id and says nothing about a message that never left.
        const sentId = clientRequestIdRef.current
        setUnsentSend((current) => (current && current.clientRequestId === sentId ? null : current))
        if (!isCurrent()) return
        // ENG-540 — a task id means the server accepted the send, so a queued one is no longer
        // queued. This is the release point rather than the end of `regenerate()`, which does not
        // resolve until the whole reply has streamed — the banner would sit there for the entire
        // turn. A refusal never reaches here: the 429 carries no task header.
        if (queuedSendRef.current) {
          queuedSendRef.current = null
          setQueuedSend(null)
        }
        // This tab's own turn, which is what makes its questions this tab's to answer.
        setStartedTaskId(taskId)
        // ENG-1016 — and the task a dropped stream reconnects to. When a send's response ends
        // without `finish`, the transport re-asks `/tasks/<id>/stream` itself, and the id comes from
        // this ref. Left as it was, that was null on a new chat (so the chat id was used: a 400) or
        // the task this conversation was opened on, and the turn fell back to the error path.
        resumeTaskIdRef.current = taskId
        setActiveTask((current) => current
          ? { ...current, taskId }
          : {
              taskId,
              createdAt: new Date().toISOString(),
              status: 'dispatching',
              currentStage: 'dispatching',
              statusReason: null,
              waitSequence: 0,
              streamTailIndex: null,
              approvals: [],
            })
      },
      onConversationId: (nextConversationId) => {
        if (!isCurrent()) return
        conversationIdRef.current = nextConversationId
        recoveredConversationRef.current = nextConversationId
        setConversationId(nextConversationId)
        setActiveConversationId(nextConversationId)
        refreshConversationsRef.current?.()
      },
      onStreamTailIndex: (streamTailIndex) => {
        if (!isCurrent()) return
        setActiveTask((current) => current ? { ...current, streamTailIndex } : current)
      },
      onChatEnd: () => {
        // ENG-491 — deliberately EMPTY, and not the place to clear the task.
        //
        // The stream ending is not the task ending: a turn that pauses to ask the operator
        // something closes its stream and parks in `waiting`. `setActiveTask(null)` here asserted
        // the opposite and killed the active-task poll, whose first guard reads exactly that value
        // — so nothing was left that could ever discover the question. `handleTurnFinish` owns the
        // decision now, and owns it ALONE: `@ai-sdk/workflow` calls this callback only when a
        // finish chunk arrived (`onFinish(gotFinish)`), which is the same condition that gives
        // `onFinish` its `finishReason`. Doing the work in both fired two concurrent reads of the
        // same row and let their writes race.
      },
    })
  }, [chatKey, setActiveConversationId, workspace.id])

  const chatRef = useRef<ReturnType<typeof useChat> | null>(null)

  const appendNote = useCallback((content: string) => {
    setNotes((current) => [
      ...current,
      { id: `err-${crypto.randomUUID()}`, role: 'system', messageType: 'error', content },
    ])
  }, [])

  /**
   * End of turn. The persisted rows become authoritative and the SDK's copy of the turn is dropped
   * DOWN TO whatever the server has not saved yet, so a message is never rendered from both sources
   * at once and never disappears because the save had not landed. If the refetch fails the streamed
   * rows are deliberately LEFT in place — a visible turn beats an empty one.
   *
   * Gated on `finishReason`, which is set only by a `finish` chunk — the exact condition the old
   * `case 'finish'` reconciled on. `onFinish` also fires for an abort, an error and a stream that
   * merely closes (a dropped durable connection mid-task), and in all three the task may still be
   * running: swapping in DB rows there would erase output the server has not persisted yet.
   */
  const refreshPersistedMessages = useCallback(async () => {
    const conversation = conversationIdRef.current
    if (!conversation) return
    const scope = streamScopeRef.current
    try {
      const response = await fetch(
        `/api/agent/${workspace.id}/conversations/${conversation}/messages`,
      )
      if (!response.ok) return
      // Typed rather than left as `any`: `response.json()` returns `any`, which made `mapped` any
      // and the `.filter` callback below an implicit-any parameter — a hard error under
      // `noImplicitAny`, and `next build` type-checks this file. Annotation only; no behaviour
      // changes.
      const data = (await response.json()) as { messages?: DbMessage[] } | null
      if (
        streamScopeRef.current !== scope
        || conversationIdRef.current !== conversation
        || !data?.messages
      ) return
      const mapped = data.messages.map(mapDbMessage)
      setDbMessages((prev) => reconcileMessages(prev, mapped))
      // ENG-491 — NOT `setMessages([])`. The `finish` chunk is emitted when the model stream ends,
      // and `agent-turn` persists after it, so this refetch can legitimately read a set that is
      // still missing the tail of the turn. Blanking the SDK there deleted agent text the operator
      // had already read — including a generation failure and the agent's retry — which is why the
      // messages reappeared on reload. Keep exactly what the server has not accounted for.
      const streamed = chatRef.current?.messages ?? []
      chatRef.current?.setMessages(retainUnpersistedStreamedMessages(streamed, mapped))
      const persistedInterviews = mapped.filter((message) => (
        message.messageType === 'structured_choice'
        || message.metadata?.toolName === 'ask_operator'
      )).length
      setAnsweredInterviews((prev) => (
        persistedInterviews >= prev.length ? [] : prev.slice(persistedInterviews)
      ))
    } catch {
      // Best effort — the streamed turn stays on screen until the next load.
    }
  }, [workspace.id])

  /**
   * ENG-491 — read the task WITHOUT re-attaching, and adopt it only if it has PARKED.
   *
   * Two deliberate restrictions, both learned the hard way in review:
   *
   * `loadActiveTask` cannot be reused here because it calls `resumeStream()`. A waiting task has no
   * stream to join, so that ends immediately and calls back into the same handler — a loop.
   *
   * And only `waiting` is adopted. `src/workflows/agent-turn.ts` emits the UI `finish` chunk when
   * the model stream ends, then persists the turn's rows (each a durable step), and only THEN calls
   * `markTaskTerminal` (the title comes after it since ENG-848). So for seconds after a perfectly ordinary turn ends,
   * this endpoint still answers `running`. Adopting that would re-install a progress spinner on a
   * finished turn, which the 8-second poll would then take two missed ticks to clear — trading the
   * bug this ticket is about for a new one on every single turn.
   */
  const fetchParkedTask = useCallback(async (): Promise<ActiveAgentTaskSnapshot | null> => {
    const conversation = conversationIdRef.current
    if (!conversation) return null
    const scope = streamScopeRef.current
    try {
      const response = await fetch(
        `/api/agent/${workspace.id}/conversations/${conversation}/active-task`,
      )
      if (!response.ok) return null
      const snapshot = snapshotFromActiveTask(await response.json())
      // The scope guard `loadActiveTask` already carries: `handleStop`, `settleDeadTurn` and
      // `detachCurrentStream` all bump it and clear the task WITHOUT changing the conversation id,
      // so a response in flight across one of those would re-install a task the panel just settled
      // — and restart the poll, whose first guard reads exactly that value.
      if (streamScopeRef.current !== scope || conversationIdRef.current !== conversation) return null
      // Narrower than "any wait" on purpose. `ChatPanel-workflow.test.tsx` pins the invariant that
      // a finished stream hands its rows over to the database, and an APPROVAL wait already relies
      // on that handover. Only a `user_input` park — the case this ticket is about, and the one
      // whose rows are demonstrably not persisted yet — is allowed to skip it.
      if (!snapshot || snapshot.status !== 'waiting' || snapshot.statusReason !== 'user_input') {
        return null
      }
      return mergePolledTaskSnapshot(null, snapshot, {
        answered: answeredWaitRef.current,
        decidedApprovalIds: decidedApprovalsRef.current,
      })
    } catch {
      return null
    }
  }, [workspace.id])
  const fetchParkedTaskRef = useRef(fetchParkedTask)
  fetchParkedTaskRef.current = fetchParkedTask

  const settleDeadTurn = useCallback((notice: string) => {
    if (deadTurnHandledRef.current) return
    deadTurnHandledRef.current = true
    void (async () => {
      // ENG-780 — a task PARKED on a question is not dead. Stamping its steps "stopped" and
      // clearing the task took the card off the screen while the server still held the turn;
      // with no card and no stream the poll stopped, so nothing brought it back, and a message
      // typed afterwards queued behind a wait only a reload could reveal. Ask first: if the
      // server says `waiting` on `user_input`, show the card and keep listening.
      const parked = await fetchParkedTaskRef.current?.() ?? null
      if (parked) {
        deadTurnHandledRef.current = false
        setActiveTask(parked)
        return
      }
      const chat = chatRef.current
      if (chat) {
        const next = settleRunningToolParts(chat.messages, 'all-failed')
        if (next !== chat.messages) chat.setMessages(next)
        void chat.stop()
      }
      resumeAbortRef.current?.abort()
      resumeAbortRef.current = null
      setActiveTask(null)
      setPendingGeneration(false)
      appendNote(notice)
    })()
  }, [appendNote, setPendingGeneration])

  const handleTurnFinish = useCallback(async (
    { isAbort, finishReason }: { isAbort: boolean; finishReason?: string },
  ) => {
    // ENG-540 — the send landed, so its words are in the history and must never be handed back to
    // the composer by a later failure that has nothing to do with them.
    refusableTextRef.current = ''
    if (isAbort) return
    // ENG-540 — a refused send never opened a turn, so there is nothing of ours to re-attach to.
    // The branch below would run anyway (a 429 leaves no `finishReason`) and `loadActiveTask` would
    // adopt the OTHER tab's task: a spinner and a Stop button for work this tab does not own, and a
    // `refreshPersistedMessages` that empties `chat.messages` — the exact array `regenerate()` needs
    // the refused message to still be in.
    if (busyRefusalRef.current) return
    if (!finishReason) {
      // THE STREAM CLOSED BUT THE TURN DID NOT END.
      //
      // Both the chat route and the reconnect route cap at `maxDuration` (300 then; 800 since ENG-1016), and a turn that
      // researches and then generates routinely outlives that: the two measured tonight ran 389s
      // and 470s. At 300s the request simply ends. Nothing errors, `finishReason` is absent, and
      // the early return below is correct — the server is still working and its rows are not
      // final, so swapping in database state here would erase output that has not landed yet.
      //
      // What was missing is what happens NEXT. `loadActiveTask` re-attaches, but it runs once per
      // conversation behind `recoveredConversationRef`, so after that first mount nothing ever
      // reconnected. The panel kept a spinner for a turn that had already finished, and a refresh —
      // which reads the database instead of the stream — showed the article had been there all
      // along. Raising the ceiling only moves the cliff; a turn can always outlast one request.
      //
      // So re-attach. If the task is still running we get a fresh stream for its remaining time; if
      // it finished while we were disconnected, `loadActiveTask` finds no active task, clears the
      // spinner, and pulls the persisted messages in. Bounded, because a re-attach that cannot stop
      // is a poll: five reconnections cover about an hour, far past any real turn. Past that bound a
      // still-running spinner is the hang. A `waiting` turn ending its stream is the wait-card path.
      if (reattachCountRef.current >= MAX_STREAM_REATTACHES) {
        if (activeTaskRef.current?.status !== 'waiting') {
          settleDeadTurn(SLOW_TURN_NOTICE)
        }
        return
      }
      reattachCountRef.current += 1
      const conversation = conversationIdRef.current
      if (conversation) void loadActiveTaskRef.current?.(conversation)
      return
    }
    reattachCountRef.current = 0

    // ENG-491 — a `finish` chunk ends the STREAM, and the task behind it may have PARKED on a
    // question rather than completed. Ask before deciding, because the two need opposite handling:
    // a finished turn hands over to the database, a parked one must not, since the loop has not
    // written that turn's rows yet and reconciling against them is what blanked the transcript.
    const parked = await fetchParkedTaskRef.current?.() ?? null
    const stay = stayAfterFinish({
      parked,
      current: activeTaskRef.current,
      pendingResume: pendingResumeRef.current,
    })
    switch (stay.kind) {
      case 'parked':
        setActiveTask(stay.task)
        // Merge strips an already-answered wait to `resuming`. That is the same stream-closed
        // moment as a fresh answer: the server is about to write again, and nobody is listening.
        if (stay.task.status !== 'waiting') listenToTaskStreamRef.current(stay.task.taskId)
        return
      case 'pending_resume':
        pendingResumeRef.current = null
        listenToTaskStreamRef.current(stay.taskId)
        return
      case 'hold_card':
        // Poll already has the card; the row has not flipped on this read. Do not wipe.
        return
      case 'handover':
        break
      default: {
        const _exhaustive: never = stay
        return _exhaustive
      }
    }

    setPendingGeneration(false)
    setActiveTask(null)
    bumpFeedRefresh()
    refreshConversationsRef.current?.()
    await refreshPersistedMessages()

    // Late re-checks, for the race where the row has not flipped to `waiting` by the time the
    // stream closed. Bounded to three shots and adopting only a parked task, so the worst it can
    // do is surface a card a beat late — never resurrect a spinner on a finished turn.
    //
    // ENG-780 — three, not one. After a handover the panel holds no task and no stream, so the
    // 15-second poll does not run; a row that flipped after the single 2.5-second shot was never
    // seen, and the card only appeared after a reload (watched on staging, 2026-09-21 11:58 UTC).
    if (parkRecheckRef.current) clearTimeout(parkRecheckRef.current)
    const recheck = (attempt: number) => {
      if (attempt >= PARK_RECHECK_DELAYS.ms.length) return
      parkRecheckRef.current = setTimeout(() => {
        parkRecheckRef.current = null
        void fetchParkedTaskRef.current?.().then((late) => {
          if (late) setActiveTask(late)
          else recheck(attempt + 1)
        })
      }, PARK_RECHECK_DELAYS.ms[attempt])
    }
    recheck(0)
  }, [bumpFeedRefresh, refreshPersistedMessages, setPendingGeneration, settleDeadTurn])

  const chat = useChat({
    id: chatKey,
    transport,
    onFinish: handleTurnFinish,
    // ENG-540 — the error was DISCARDED here (note the empty parameter list this replaces), so a
    // send the server refused with 429 was reported as a dropped connection. The two need opposite
    // actions from the operator: wait for the running turn, versus retry now.
    onError: (error) => {
      const { notice, agentBusy, outOfUsage } = chatSendErrorNotice(error)
      // Read into a local BEFORE clearing: a state updater runs when React gets to it, by which
      // point the reset below (and `handleTurnFinish`, which the SDK calls in its `finally`) have
      // already emptied the ref, and the restore would put back an empty string.
      const refused = refusableTextRef.current
      refusableTextRef.current = ''
      busyRefusalRef.current = agentBusy
      runOnA47Ref.current = false
      // ENG-1144 — the client is out of usage. No turn started; staff decide whether A47 pays.
      if (outOfUsage === 'client' && refused) {
        setA47Offer({ text: refused })
        return
      }
      if (outOfUsage) {
        appendNote(notice)
        if (refused) setInput((current) => current || refused)
        return
      }
      // A retry was refused again. The loop that fired it owns what happens next; saying anything
      // here would stack one notice per attempt.
      if (agentBusy && queuedSendRef.current) return
      const clientRequestId = clientRequestIdRef.current
      if (agentBusy && refused && clientRequestId) {
        setQueuedSend({
          clientRequestId,
          chatKey: chatKeyRef.current,
          text: refused,
          startedAt: Date.now(),
        })
        return
      }
      // Layer 1, unchanged, for everything the queue cannot take: a failure we cannot identify (it
      // may already have started a turn, so re-arming the composer invites a duplicate), and a
      // refusal with nothing to re-send. Never clobber something the operator has typed since.
      appendNote(notice)
      if (agentBusy && refused) setInput((current) => current || refused)
    },
  })
  chatRef.current = chat

  /**
   * ENG-540 — take the queued send back out and return it to the operator.
   *
   * The refused bubble is dropped as part of this. `sendMessage` pushed it before the request went
   * out and the failure left it there, so putting the same words back in the composer WITHOUT
   * removing it shows the operator their message twice — once as something they apparently said,
   * once as something they have not sent yet.
   */
  const releaseQueuedSend = useCallback((notice?: string) => {
    const queued = queuedSendRef.current
    queuedSendRef.current = null
    setQueuedSend(null)
    if (!queued) return
    const active = chatRef.current
    if (active) {
      const messages = active.messages
      if (messages[messages.length - 1]?.role === 'user') {
        active.setMessages(messages.slice(0, -1))
      }
      active.clearError()
    }
    if (notice) appendNote(notice)
    setInput((current) => current || queued.text)
  }, [appendNote])

  /** ENG-1144 — staff chose "Run on A47": re-send the refused message once, flagged. */
  const runOfferOnA47 = useCallback(async () => {
    const active = chatRef.current
    setA47Offer(null)
    if (!active || active.messages[active.messages.length - 1]?.role !== 'user') return
    runOnA47Ref.current = true
    try {
      await active.regenerate()
    } catch {
      runOnA47Ref.current = false
    }
  }, [])

  /** ENG-1144 — not on A47: take the message back out and return the words to the composer. */
  const declineA47Offer = useCallback(() => {
    const offer = a47Offer
    setA47Offer(null)
    const active = chatRef.current
    if (active) {
      const messages = active.messages
      if (messages[messages.length - 1]?.role === 'user') active.setMessages(messages.slice(0, -1))
      active.clearError()
    }
    if (offer) setInput((current) => current || offer.text)
  }, [a47Offer])

  const cancelQueuedSend = useCallback(() => {
    // No note: the operator asked for this, and their text reappearing in the box says it happened.
    releaseQueuedSend()
  }, [releaseQueuedSend])

  /**
   * ENG-540 — is this conversation genuinely still working?
   *
   * The queue's give-up decision hangs on this. `fetchParkedTask` cannot answer it: that one
   * deliberately reports only a `waiting`/`user_input` park and returns null for a running turn,
   * which is the exact case the queue waits on.
   *
   * An unreadable answer counts as BUSY. A probe that failed is not evidence that nothing is
   * running, and treating it as such would hand the operator their text back mid-turn — the bug
   * this replaced. The ten-minute backstop still bounds the wait if the probe is wrong forever.
   */
  const conversationIsBusy = useCallback(async (): Promise<boolean> => {
    const cached = activeTaskRef.current
    if (cached && !TERMINAL_TASK_STATUSES.has(cached.status)) return true
    const conversation = conversationIdRef.current
    if (!conversation) return false
    try {
      const response = await fetch(
        `/api/agent/${workspace.id}/conversations/${conversation}/active-task`,
      )
      if (!response.ok) return true
      const snapshot = snapshotFromActiveTask(await response.json())
      return Boolean(snapshot && !TERMINAL_TASK_STATUSES.has(snapshot.status))
    } catch {
      return true
    }
  }, [workspace.id])

  /**
   * ENG-540 — the queue itself.
   *
   * Re-sends the refused turn on a backoff until the conversation frees up. `regenerate()` rather
   * than `sendMessage()` because the refused message is still in `chat.messages`: regenerate keeps
   * it and repeats the request (ai@7 slices to `messageIndex + 1` for a user message), where a
   * second `sendMessage` would push a duplicate bubble for every attempt.
   *
   * How long it waits is decided by the SERVER, not by a clock here. The first version stopped at a
   * flat two minutes and so gave up on healthy work — a long article turn outlives that easily, and
   * the operator got their text back while the reason for the wait was still running in the other
   * tab. Now a refusal only counts against the queue when nothing on the conversation explains it.
   *
   * Safety does not rest on this loop being careful. `create_agent_turn` resolves a repeat of the
   * same `client_request_id` to the same task before it ever checks whether the conversation is
   * busy, so even a loop that fired ten times a second could not open a second turn.
   */
  useEffect(() => {
    if (!queuedSend) return
    let cancelled = false
    let attempt = 0
    /** Consecutive refusals with no live turn behind them. Reset by any sighting of one. */
    let unexplainedRefusals = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    const giveUp = (reason: QueueGiveUpReason) => {
      releaseQueuedSend(QUEUE_GIVE_UP_NOTICES[reason])
    }
    const verdict = () => queueGiveUpReason(
      { startedAt: queuedSend.startedAt, unexplainedRefusals },
      Date.now(),
    )

    const attemptSend = async () => {
      if (cancelled) return
      const expired = verdict()
      if (expired) {
        giveUp(expired)
        return
      }
      const active = chatRef.current
      const messages = active?.messages ?? []
      // Both guards are about re-sending into the wrong place. A conversation switch re-keys the
      // chat; a transcript reconciliation can empty the array `regenerate()` reads from, and it
      // throws on an empty one.
      if (
        !active
        || chatKeyRef.current !== queuedSend.chatKey
        || messages[messages.length - 1]?.role !== 'user'
      ) {
        giveUp('dropped')
        return
      }
      busyRefusalRef.current = false
      attempt += 1
      try {
        await active.regenerate()
      } catch {
        if (!cancelled) giveUp('dropped')
        return
      }
      if (cancelled) return
      // Anything other than a refusal, including a success this loop did not observe, is not ours
      // to keep holding.
      if (!busyRefusalRef.current) {
        queuedSendRef.current = null
        setQueuedSend(null)
        return
      }
      // Refused again — so ask whether that refusal has a running turn behind it. This is the
      // difference between waiting out a long piece of work and waiting on nothing.
      const busy = await conversationIsBusy()
      if (cancelled) return
      unexplainedRefusals = busy ? 0 : unexplainedRefusals + 1
      const stop = verdict()
      if (stop) {
        giveUp(stop)
        return
      }
      timer = setTimeout(() => { void attemptSend() }, retryDelayMs(attempt))
    }

    timer = setTimeout(() => { void attemptSend() }, retryDelayMs(0))
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [queuedSend, releaseQueuedSend, conversationIsBusy])

  /** ENG-540 — a queue belongs to one conversation; switching away abandons it. */
  useEffect(() => {
    setQueuedSend(null)
  }, [chatKey])

  /**
   * ENG-491 — listen again after a wait. Answering (or a finish that lands on an already-answered
   * wait) is a human continuing the same task; refill the re-attach allowance the same way Send
   * does. Skip while the original stream is still open so we do not double-read the same run.
   */
  const listenToTaskStream = useCallback((taskId: string) => {
    reattachCountRef.current = 0
    deadTurnHandledRef.current = false
    resumeTaskIdRef.current = taskId
    const currentChat = chatRef.current
    if (!currentChat) return
    if (currentChat.status === 'streaming' || currentChat.status === 'submitted') return
    // This call is the resume. Consume the one-shot so a later real finish hands over to the DB.
    pendingResumeRef.current = null
    resumeAbortRef.current?.abort()
    resumeAbortRef.current = new AbortController()
    void Promise.resolve(currentChat.resumeStream()).catch(() => {
      // Same as `loadActiveTask`: a dropped reconnect is not worth wiping the panel.
    })
  }, [])
  listenToTaskStreamRef.current = listenToTaskStream

  const streaming = chat.status === 'submitted' || chat.status === 'streaming'

  /**
   * The rendered list: persisted rows, then the live turn the SDK owns, then client-only notes.
   *
   * ENG-212 groups it in ONE place, after composition rather than per-source: a turn's tool rows
   * arrive from the SDK while it streams and from `dbMessages` after the reconcile, so grouping
   * either source alone would collapse the accordion at the seam. Composing first also means the
   * history load and the post-reconcile path are covered by the same call, with no third site to
   * keep in sync.
   */
  const messages = useMemo(
    () =>
      groupToolMessagesForDisplay([
        ...dbMessages,
        ...uiMessagesToChatMessages(chat.messages),
        ...notes,
      ]),
    [chat.messages, dbMessages, notes],
  )
  const soloOperatorThread = useMemo(() => isSoloOperatorThread(messages), [messages])
  // ENG-507 — read each finished agent reply out to a screen reader (the live region under the transcript).
  const replyAnnouncement = useAgentReplyAnnouncement({ messages, streaming, loading: loadingMessages, resetKey: chatKey })

  /**
   * ENG-212 / ENG-213 — header badge tracks the newest tool_group's running step
   * (Thinking… → TOOL_LABELS → Writing…). Mid-stream client retry stays deferred;
   * see ENG-188 / ENG-24 in Linear and git history.
   */
  const activity = useMemo(() => {
    let runningToolLabel: string | null = null
    let runningToolGroupId: string | null = null
    let sawToolGroup = false
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].messageType !== 'tool_group') continue
      sawToolGroup = true
      const steps = (messages[i].metadata?.steps as ToolGroupStep[] | undefined) ?? []
      const running = steps.find((s) => s.status === 'running')
      runningToolLabel = running ? running.label : null
      runningToolGroupId = running ? messages[i].id : null
      break
    }
    return {
      label: streamingHeaderActivityLabel({ streaming, runningToolLabel, sawToolGroup }),
      // NOT gated on `streaming`. A multi-minute durable tool call runs with the HTTP stream
      // CLOSED — the work continues in the workflow, so `streaming` is false for exactly the
      // window ENG-499 is about. Gating here put the duplicate chip back on every long run while
      // the unit test, which asserts during an open stream, stayed green.
      runningToolGroupId,
    }
  }, [messages, streaming])
  // ENG-1001 — a turn queued for a compute slot has an open stream with nothing in it, so the
  // stream's "Thinking" is false. The queue label below (header and bubble) takes over instead.
  const queuedForSlot = isWaitingForComputeSlot(activeTask)
  const activityLabel = queuedForSlot ? null : activity.label

  const [elapsedNow, setElapsedNow] = useState(() => Date.now())
  useEffect(() => {
    if (
      !activeTask
      || (activeTask.status === 'waiting' && !queuedForSlot)
      || isChatChromeIdleStatus(activeTask.status)
    ) return
    setElapsedNow(Date.now())
    const timer = setInterval(() => setElapsedNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [activeTask?.taskId, activeTask?.status, queuedForSlot])

  const elapsedLabel = useMemo(() => {
    const startedAt = Date.parse(activeTask?.createdAt ?? '')
    if (!Number.isFinite(startedAt) || elapsedNow - startedAt < 15_000) return null
    const seconds = Math.max(0, Math.floor((elapsedNow - startedAt) / 1_000))
    const minutes = Math.floor(seconds / 60)
    const remainder = seconds % 60
    return `${minutes > 0 ? `${minutes}m ` : ''}${remainder}s elapsed`
  }, [activeTask?.createdAt, elapsedNow])

  /**
   * ENG-491 — "Online" means idle, and it was being shown over live work.
   *
   * The badge read `chat.status` alone. A parked turn has no open stream, so `streaming` is false
   * and the badge said "Online" while the agent sat waiting for an answer — the audit's third
   * symptom, and one an earlier draft of this fix wrongly claimed to have closed by keeping
   * `activeTask` alive. Keeping the task alive is necessary but not sufficient: the badge has to
   * READ it. Terminal statuses fall through to "Online", which is then true.
   */
  const headerTaskLabel = useMemo(() => {
    if ((streaming && !queuedForSlot) || !activeTask) return null
    if (isChatChromeIdleStatus(activeTask.status)) return null
    const { primary } = formatAgentTaskProgress({
      status: activeTask.status,
      currentStage: activeTask.currentStage,
      statusReason: activeTask.statusReason,
    })
    return primary ? `${primary}...` : null
  }, [activeTask, queuedForSlot, streaming])

  const stopChrome = useMemo(() => resolveChatStopChrome({
    streaming,
    activityLabel,
    taskStatus: activeTask?.status ?? null,
    headerTaskLabel,
    stopRequested,
  }), [activeTask?.status, activityLabel, headerTaskLabel, stopRequested, streaming])

  /**
   * ENG-1719 — the agent is still on the last message: the stream is open, or the task is working
   * with the stream closed (the header then shows the task's stage, e.g. "Writing the words...").
   * The same rule that swaps Send for Stop.
   */
  const turnLive = stopChrome.showStopControl
  /** ENG-1719 — Enter was pressed during a live turn; the words stayed in the box. */
  const [busyNote, setBusyNote] = useState(false)
  useEffect(() => {
    if (!turnLive) setBusyNote(false)
  }, [turnLive])

  /**
   * ENG-540 — the composer is locked while a send is held, EXCEPT when a question is on screen.
   *
   * Two rules meet here. The queue locks the box because the operator's words are already held and
   * typing over them invites a duplicate. ENG-478 D4 says the box is never locked while a question
   * is pending, because typing into it is how a free-text answer is given. The question wins: it is
   * what ends the wait, and a queue that blocks its own release is just a stuck panel.
   */
  const questionIsOurs = queueOwnsThisTab(queuedSend, activeTask?.taskId ?? null, startedTaskId)
  const questionAwaitingAnswer = Boolean(activeTask?.pendingQuestions?.canAnswer) && questionIsOurs
  const queueLocksComposer = queuedSend !== null && !questionAwaitingAnswer

  /**
   * The running step row already says what this bubble would say, so the bubble is the duplicate
   * (findings 17/26). `needs_reconciliation` is the exception — that is an ATTENTION state the
   * step row has no way to show, and suppressing it would hide the only warning the operator gets.
   */
  const suppressTaskStatus =
    !!activity.runningToolGroupId
    && activeTask?.status !== 'needs_reconciliation'
    // ENG-1001 — mid-turn, the approval or long step's row is still "running", but the turn is
    // queued for a slot; only the bubble says so.
    && !queuedForSlot

  /** Last observed offset and content height, so a scroll event can be read as a MOVE, not a spot. */
  const lastScrollTopRef = useRef(0)
  const lastScrollHeightRef = useRef(0)
  /** While our own smooth jump is in flight, the scroll events it fires are ours, not the operator's. */
  const programmaticUntilRef = useRef(0)

  /**
   * ENG-499 — scroll the container we hold a ref to, not the sentinel inside it.
   *
   * `scrollIntoView` kept passing here and failing in the browser, and jsdom cannot show why: there
   * it is a mock that never misses. In a real page it picks its own scrolling box by walking
   * ancestors, and `behavior: 'auto'` then defers to that box's computed `scroll-behavior` — which
   * `globals.css` sets to `smooth` on `html`. So "instant" was not necessarily instant and the
   * element that moved was not necessarily this list. Writing `scrollTop` has neither degree of
   * freedom: one known box, no animation, no CSS. The sentinel stays as the fallback for the only
   * case this cannot serve — when the list is not itself the thing that scrolls.
   */
  const scrollChatToBottom = useCallback((smooth: boolean) => {
    const container = messagesContainerRef.current
    if (!container) return
    if (container.scrollHeight <= container.clientHeight + 1) {
      messagesEndRef.current?.scrollIntoView?.({
        behavior: smooth ? 'smooth' : 'instant',
        block: 'end',
      })
      return
    }
    programmaticUntilRef.current = Date.now() + (smooth ? 800 : 0)
    if (smooth && typeof container.scrollTo === 'function') {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
    } else {
      container.scrollTop = container.scrollHeight
    }
  }, [])

  const handleMessagesScroll = useCallback(() => {
    const container = messagesContainerRef.current
    if (!container) return
    const { scrollTop, scrollHeight, clientHeight } = container
    const previousTop = lastScrollTopRef.current
    const previousHeight = lastScrollHeightRef.current
    lastScrollTopRef.current = scrollTop
    lastScrollHeightRef.current = scrollHeight

    // At the bottom is armed, whoever put us there.
    if (scrollHeight - scrollTop - clientHeight <= 80) {
      shouldAutoScrollRef.current = true
      return
    }

    // Our own smooth send jump fires `scroll` for every frame of its animation, and read mid-flight
    // those frames look exactly like the operator moving. They are not evidence about them.
    if (Date.now() < programmaticUntilRef.current) return

    // ENG-499 — away from the bottom only counts as leaving when the operator moved UP under their
    // own power. Two other things drag `scrollTop` down with nobody touching the wheel: the
    // animation above, and content DISAPPEARING — a note cleared, the task card suppressed by the
    // running step row — after which the browser clamps the offset to a shorter page. Reading
    // either as "they scrolled away" disarms the follow one frame after a send armed it, and the
    // whole reply then streams in below the fold.
    if (scrollTop < previousTop && scrollHeight >= previousHeight) {
      shouldAutoScrollRef.current = false
    }
  }, [])

  // Streamed text updates an existing message, so count-based scrolling misses most of a reply.
  useEffect(() => {
    if (!shouldAutoScrollRef.current) return
    // ENG-499 — the jump that brings the operator's OWN message on screen animates; nothing else.
    //
    // Streaming re-runs this effect per chunk, and `smooth` there queues an animation the next
    // chunk immediately restarts, so the view crawls behind the text. Instant is correct for that.
    // It is wrong for the send jump, which can cross a whole conversation in one frame and reads as
    // the page snapping out from under you.
    //
    // Gated on the last row being the user's, NOT on the flag alone: `handleSend` clears the notes
    // and the task card BEFORE the message is appended, and that render reaches this effect first.
    // Spending the flag there animated a scroll with nothing new to show and left the real jump
    // instant — which is the "still sudden" report, from a fix that looked right in review.
    const smooth = smoothScrollOnceRef.current
      && messages[messages.length - 1]?.role === 'user'
    if (smooth) smoothScrollOnceRef.current = false
    scrollChatToBottom(smooth)
  }, [messages, scrollChatToBottom])

  /**
   * ENG-499 — a React render is not the only way this list gets taller, and the effect above only
   * sees renders. Markdown blocks, tool chips and avatars settle their height a beat after the
   * render that added them; a delta that merely makes an existing line wrap adds height without
   * changing anything this component renders differently. Each of those leaves the view a little
   * short of the bottom, which over a long reply is the whole difference between following the
   * stream and watching it disappear under the composer. Watching the content box catches all of
   * them for the price of one observer.
   */
  useEffect(() => {
    const content = messagesContentRef.current
    if (!content || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (!shouldAutoScrollRef.current) return
      // A send jump owns the view for its animation; do not cut it short with an instant snap.
      if (smoothScrollOnceRef.current || Date.now() < programmaticUntilRef.current) return
      scrollChatToBottom(false)
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [scrollChatToBottom])

  // First chunk of real output means the task is past dispatch, whatever the snapshot still says.
  useEffect(() => {
    if (chat.status === 'streaming') setActiveTask(promoteDispatchingTask)
  }, [chat.status])

  // Feed placeholder follows the visible steps, not the SDK's leftover `input-available` parts.
  useEffect(() => {
    const generating = messages.some((message) => {
      if (message.messageType !== 'tool_group') return false
      const steps = (message.metadata?.steps as ToolGroupStep[] | undefined) ?? []
      return steps.some((step) => (
        step.status === 'running' && CONTENT_PRODUCING_TOOLS.has(step.toolName)
      ))
    })
    setPendingGeneration(generating)
  }, [messages, setPendingGeneration])

  const streamingRef = useRef(streaming)
  streamingRef.current = streaming

  // Hung open streams never fire onFinish. Do not call loadActiveTask here — that aborts a live resume.
  useEffect(() => {
    if (!conversationId) return
    let cancelled = false
    let misses = 0
    let seenTaskId: string | null = null
    // ENG-2474 (review of PR 2928) — one read at a time: a poll on the tab's return must not race the
    // tick's, or one moment's "no task" would count as both of the two misses.
    let inFlight = false
    const poll = async () => {
      if (cancelled || inFlight) return
      if (!streamingRef.current && !activeTaskRef.current) return
      inFlight = true
      try {
        const response = await fetch(
          `/api/agent/${workspace.id}/conversations/${conversationId}/active-task`,
        )
        if (!response.ok || cancelled) return
        const body = await response.json() as {
          task?: unknown
          latest?: { id?: string; status?: string; errorCode?: string | null } | null
        }
        const snapshot = snapshotFromActiveTask(body)
        if (snapshot) {
          if (!shouldAdoptPolledTaskAfterStop(
            stopRequestedRef.current,
            stoppedTaskIdRef.current,
            snapshot,
          )) {
            setActiveTask(null)
            return
          }
          misses = 0
          seenTaskId = snapshot.taskId
          // ENG-491 — APPLY it. This poll was already fetching the payload that carries the
          // clarifying question set and using it only as a liveness ping, so the one component
          // that learns a task has parked on a question threw that away every poll tick. The
          // card could not appear until a reload re-ran `loadActiveTask`.
          setActiveTask((current) => mergePolledTaskSnapshot(current, snapshot, {
            answered: answeredWaitRef.current,
            decidedApprovalIds: decidedApprovalsRef.current,
          }))
          return
        }
        if (!seenTaskId && !activeTaskRef.current?.taskId) return
        misses += 1
        if (misses < ACTIVE_TASK_GONE_POLLS) return
        const latestStatus = body.latest?.status
        // ENG-1001 — a turn that waited out the whole slot queue wrote its own plain explanation
        // into the conversation. Pull it in; the generic dead-turn notice would talk over it.
        const explainedFailure = latestStatus === 'failed'
          && body.latest?.errorCode === COMPUTE_SLOT_TIMEOUT_ERROR_CODE
        // ENG-2474 — the turn is over, but this conversation's NEXT turn needs this poll: it is the
        // only thing that brings an ask_operator question set to the screen. `cancelled = true`
        // here stopped it until the conversation was switched or the page reloaded, so a later
        // question sat on "Getting the questions ready…" (production, 29 Nov, twice). Go quiet
        // instead: with no task and no stream, the next ticks return before fetching.
        seenTaskId = null
        misses = 0
        if (latestStatus === 'completed' || latestStatus === 'cancelled' || explainedFailure) {
          resumeAbortRef.current?.abort()
          resumeAbortRef.current = null
          void chatRef.current?.stop()
          setActiveTask(null)
          setPendingGeneration(false)
          void refreshPersistedMessages()
          return
        }
        settleDeadTurn(DEAD_TURN_NOTICE)
      } catch {
        // Next tick retries.
      } finally {
        inFlight = false
      }
    }
    // ENG-848 — the interval ticks at the FAST cadence and a tick polls only once the cadence the
    // task needs right now has elapsed: every tick while it works, every fifth while it waits on a
    // person or the tab is hidden. The gap follows the task's state without restarting this effect.
    // ENG-2474 — measured on the clock, not by counting ticks: a browser slows a background tab's
    // timers to one a minute, and five counted ticks then meant five minutes before a question set
    // could land. A tab coming back into view asks at once.
    let lastPollAt = Date.now()
    // The fast cadence of a question hold is for the seconds until its set is written. A hold that
    // outlasts that (an expired or unreadable set) goes back to the slow cadence.
    let hold: { key: string; since: number } | null = null
    const pollNow = () => {
      lastPollAt = Date.now()
      void poll()
    }
    const timer = setInterval(() => {
      const task = activeTaskRef.current
      const holdKey = task && awaitingQuestionSet(task) ? `${task.taskId}:${task.waitSequence}` : null
      if (holdKey !== hold?.key) hold = holdKey ? { key: holdKey, since: Date.now() } : null
      const holdIsOld = hold !== null && Date.now() - hold.since > QUESTION_SET_FAST_POLL_WINDOW_MS
      const due = holdIsOld
        ? ACTIVE_TASK_POLL_MS
        : activeTaskPollDelayMs(task, typeof document !== 'undefined' && document.visibilityState === 'hidden')
      // The tick's own jitter is allowed for, so a FAST cadence still polls on every tick.
      if (Date.now() - lastPollAt < due - ACTIVE_TASK_FAST_POLL_MS / 2) return
      pollNow()
    }, ACTIVE_TASK_FAST_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') pollNow()
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      clearInterval(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    }
  }, [conversationId, workspace.id, refreshPersistedMessages, setPendingGeneration, settleDeadTurn])

  // Andre, 15 Oct — a video this chat started is still being made after the turn: look for its next
  // message (a failure note) every so often, for a while, so it appears without reopening the chat.
  const waitingOnVideo = !activeTask && awaitsBackgroundVideo(dbMessages)
  useEffect(() => {
    if (!waitingOnVideo) return
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void refreshPersistedMessages()
    }, BACKGROUND_VIDEO_POLL_MS)
    const stop = setTimeout(() => clearInterval(timer), BACKGROUND_VIDEO_WATCH_MS)
    return () => {
      clearInterval(timer)
      clearTimeout(stop)
    }
  }, [waitingOnVideo, refreshPersistedMessages])

  // A feed INSERT while a producing tool is still spinning: the piece landed, the stream never said so.
  const seenFeedKeyRef = useRef(feedRefreshKey)
  useEffect(() => {
    if (feedRefreshKey === seenFeedKeyRef.current) return
    seenFeedKeyRef.current = feedRefreshKey
    const chat = chatRef.current
    if (!chat) return
    const next = settleRunningToolParts(chat.messages, 'oldest-content-done')
    if (next !== chat.messages) chat.setMessages(next)
  }, [feedRefreshKey])

  const detachCurrentStream = useCallback(() => {
    streamScopeRef.current += 1
    resumeAbortRef.current?.abort()
    resumeAbortRef.current = null
    // ENG-1213 — a send still in flight that the server has not accepted is aborted by the stop
    // below. Hand its words back to the composer (never over anything typed since), and forget its
    // id so a reconnect to another chat's live task cannot read as this send being accepted.
    const sendInFlight = chatRef.current?.status === 'submitted'
    const unsent = unsentSendRef.current
    void chatRef.current?.stop()
    if (sendInFlight && unsent && clientRequestIdRef.current === unsent.clientRequestId) {
      setInput((current) => current || unsent.text)
    }
    clientRequestIdRef.current = null
    setActiveTask(null)
    setPendingGeneration(false)
    setNotes([])
    // Deliberate: detaching is a decision to stop listening to this turn, so the re-attach path must
    // not resurrect it. `chat.stop()` surfaces as an abort, which returns before the counter is
    // read — this is belt and braces for the switch/unmount paths that also bump the scope.
    reattachCountRef.current = MAX_STREAM_REATTACHES
  }, [setPendingGeneration])

  // Detach on unmount so a background turn cannot write into a panel that is gone.
  useEffect(() => () => {
    streamScopeRef.current += 1
    resumeAbortRef.current?.abort()
    if (parkRecheckRef.current) clearTimeout(parkRecheckRef.current)
    void chatRef.current?.stop()
    // ENG-439 U5 — clearing the pending pair is part of detaching, not an extra.
    //
    // Below `lg` this component now UNMOUNTS on a route change (it used to be CSS-hidden and stay
    // mounted), so this cleanup runs mid-generation for the first time. Aborting the stream without
    // clearing `pendingGeneration` strands the Feed's "Creating content…" placeholder for the rest
    // of the session: nothing else can clear it, because `useInFlightRunWatcher`'s clear arm is
    // claim-checked against its own ADOPTED_RUN_GENERATION sentinel and will not touch a chat's.
    setPendingGeneration(false)
  }, [setPendingGeneration])

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    if (dropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [dropdownOpen])

  const loadActiveTask = useCallback(async (nextConversationId: string) => {
    const scope = ++streamScopeRef.current
    try {
      const response = await fetch(
        `/api/agent/${workspace.id}/conversations/${nextConversationId}/active-task`,
      )
      if (!response.ok) return
      const snapshot = snapshotFromActiveTask(await response.json())
      if (
        conversationIdRef.current !== nextConversationId
        || streamScopeRef.current !== scope
      ) return
      setActiveTask(snapshot)
      if (!snapshot) {
        // No active task: either this conversation was idle all along, or — on the re-attach path
        // above — the turn ended during the window where nothing was listening. The second case
        // still owes the operator the messages it produced while disconnected, and the spinner is
        // already cleared by the `setActiveTask(null)` above.
        await refreshPersistedMessages()
        return
      }

      // NOT a place to refill the re-attach allowance, however tempting: this function is itself
      // the re-attach, and resetting here made the bound unreachable — attach, stream ends without
      // finishing, re-attach, counter back to zero, forever. It hung the test suite before it could
      // ever have hung a browser. The allowance is refilled only where a HUMAN acts: sending a
      // message, or opening a conversation.

      // The stream endpoint is addressed by TASK while this chat is keyed by conversation, so the
      // id the SDK will pass is the wrong one — the transport reads this ref instead.
      resumeTaskIdRef.current = snapshot.taskId
      resumeAbortRef.current = new AbortController()
      await chatRef.current?.resumeStream()
    } catch {
      // Active-task recovery is best effort; persisted messages remain visible.
    }
  }, [workspace.id, refreshPersistedMessages])
  loadActiveTaskRef.current = loadActiveTask

  useEffect(() => {
    if (!conversationId || recoveredConversationRef.current === conversationId) return
    recoveredConversationRef.current = conversationId
    // Opening a conversation is a human deciding to watch it — a fresh allowance, including after
    // `detachCurrentStream` spent the previous one on the way out of the last conversation.
    reattachCountRef.current = 0
    deadTurnHandledRef.current = false
    resetLocalTaskEdits()
    void loadActiveTask(conversationId)
  }, [conversationId, loadActiveTask])

  // Switch to a different conversation
  const switchConversation = useCallback(async (conv: ConversationSummary) => {
    const generation = ++switchGenerationRef.current
    detachCurrentStream()
    shouldAutoScrollRef.current = true
    setDropdownOpen(false)
    conversationIdRef.current = conv.id
    recoveredConversationRef.current = conv.id
    setConversationId(conv.id)
    setConversationTitle(conv.title)
    setCanReply(conv.canReply ?? true)
    setLoadedArchived(Boolean(conv.archived_at))
    // Re-keying `useChat` gives the new conversation its own Chat instance, which is what discards
    // the previous one's streamed turn — the panel never re-renders another chat's messages.
    setChatKey(conv.id)
    resumeTaskIdRef.current = null
    setDbMessages([]) // Clear while loading
    setLoadingMessages(true)
    setJumpNote(null)
    setAttachments((current) => {
      current.forEach(revokeBlobPreview)
      return []
    })
    reattachCountRef.current = 0
    deadTurnHandledRef.current = false
    resetLocalTaskEdits()

    try {
      const res = await fetch(
        `/api/agent/${workspace.id}/conversations/${conv.id}/messages`
      )
      if (!res.ok) throw new Error('Failed to fetch messages')
      const data = await res.json()
      if (
        generation !== switchGenerationRef.current
        || conversationIdRef.current !== conv.id
      ) return

      setDbMessages((data.messages || []).map(mapDbMessage))
      void loadActiveTask(conv.id)
    } catch (err) {
      console.error('Error loading conversation:', err)
      if (generation !== switchGenerationRef.current) return
      setPendingJump(null)
      setDbMessages([{
        id: `err-load-${conv.id}`,
        role: 'system',
        messageType: 'error',
        content: 'Could not load this chat’s messages. Reopen it from the switcher to retry.',
      }])
    } finally {
      if (generation === switchGenerationRef.current) setLoadingMessages(false)
    }
  }, [detachCurrentStream, loadActiveTask, workspace.id])

  // Start a new chat
  const handleNewChat = useCallback(() => {
    switchGenerationRef.current += 1
    detachCurrentStream()
    shouldAutoScrollRef.current = true
    conversationIdRef.current = null
    recoveredConversationRef.current = null
    setConversationId(null)
    setConversationTitle(null)
    setCanReply(true) // a fresh chat is always yours to type in
    setLoadedArchived(false)
    setActiveTask(null)
    stopRequestedRef.current = false
    stoppedTaskIdRef.current = null
    setStopRequested(false)
    setChatKey(`new-${crypto.randomUUID()}`)
    resumeTaskIdRef.current = null
    setDbMessages([])
    setAnsweredInterviews([])
    setJumpNote(null)
    setPendingJump(null)
    setLoadingMessages(false)
    setAttachments((current) => {
      current.forEach(revokeBlobPreview)
      return []
    })
    setDropdownOpen(false)
    inputRef.current?.focus()
  }, [detachCurrentStream])

  const switcher = useChatSwitcher({
    workspaceId: workspace.id,
    dropdownOpen,
    onArchivedConversation: useCallback((archivedId: string) => {
      if (conversationIdRef.current === archivedId) handleNewChat()
    }, [handleNewChat]),
    onRestoredConversation: switchConversation,
  })
  const {
    conversations,
    loadingList,
    listError,
    refreshConversations,
    retryLoadList,
    switcherTab,
    setSwitcherTab,
    archivedConversations,
    loadingArchived,
    archivedError,
    refreshArchived,
    archivingIds,
    handleArchive,
    handleUnarchive,
    searchQuery,
    setSearchQuery,
    searchResults,
    searching,
    searchError,
    retrySearch,
  } = switcher

  // The switcher is defined below the transport that has to refresh it (the server mints the
  // conversation id mid-stream, and the new chat has to appear in the list), so it is reached
  // through a ref rather than by hoisting the hook above everything it depends on.
  refreshConversationsRef.current = refreshConversations

  const handleSelectResult = useCallback(async (result: ChatSearchResult) => {
    setJumpNote(null)
    setDropdownOpen(false)
    // A unique hit is a completed search, so reopening shows the conversation list. When several
    // hits exist, preserve the query so the operator can inspect another result without retyping.
    if (searchResults?.length === 1) setSearchQuery('')
    const known = conversations.find((conversation) => conversation.id === result.conversationId)
      ?? archivedConversations.find((conversation) => conversation.id === result.conversationId)
    setPendingJump(result.messageId
      ? { convId: result.conversationId, messageId: result.messageId }
      : null)
    await switchConversation({
      id: result.conversationId,
      title: result.title,
      created_at: result.createdAt,
      canReply: known?.canReply ?? true,
      owner: known?.owner ?? null,
      archived_at: known?.archived_at ?? (result.archived ? result.createdAt : null),
      archivedBy: known?.archivedBy ?? null,
    })
  }, [archivedConversations, conversations, searchResults?.length, switchConversation])

  useEffect(() => {
    if (!pendingJump || loadingMessages) return
    if (pendingJump.convId !== conversationId) {
      setPendingJump(null)
      return
    }
    setPendingJump(null)
    const element = messagesContainerRef.current?.querySelector(
      `[data-message-id="${CSS.escape(pendingJump.messageId)}"]`,
    )
    if (!element) {
      setJumpNote('That match is older than the messages loaded in this chat.')
      return
    }
    // ENG-1002 fix-up — opening a chat arms stick-to-bottom, and the list keeps settling its height
    // after this render; each settle snapped back to the bottom and cancelled a smooth jump before
    // it moved. Disarm the follow first (scrolling back to the bottom re-arms it), then write the
    // offset on the list itself, as `scrollChatToBottom` does (ENG-499).
    shouldAutoScrollRef.current = false
    const container = messagesContainerRef.current
    if (container && container.scrollHeight > container.clientHeight + 1) {
      const target = element.getBoundingClientRect()
      const offset = target.top - container.getBoundingClientRect().top
      const centring = Math.max(0, (container.clientHeight - target.height) / 2)
      container.scrollTop = Math.max(0, container.scrollTop + offset - centring)
    } else {
      element.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
    element.classList.add('ring-2', 'ring-primary/50')
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => {
      element.classList.remove('ring-2', 'ring-primary/50')
      highlightTimerRef.current = null
    }, 2_000)
  }, [conversationId, loadingMessages, messages, pendingJump])

  /**
   * ENG-1002 — a piece asked to open the chat that made it. Taken once (cleared by nonce), then the
   * same path a search hit takes: open the conversation and scroll to the request that made it.
   */
  useEffect(() => {
    if (!chatOpenRequest) return
    clearChatOpenRequest(chatOpenRequest.nonce)
    const { conversationId: targetId, messageId } = chatOpenRequest
    setJumpNote(null)
    setDropdownOpen(false)
    setPendingJump(messageId ? { convId: targetId, messageId } : null)
    if (conversationIdRef.current === targetId) {
      // No switch, so the feed never reads the origin: drop it, or it would spare the piece on a later one.
      takeChatOpenOrigin?.()
      return
    }
    void switchConversation({
      id: targetId,
      title: chatOpenRequest.title,
      created_at: '',
      canReply: chatOpenRequest.canReply,
      owner: null,
      archived_at: chatOpenRequest.archived ? 'archived' : null,
      archivedBy: null,
    })
  }, [chatOpenRequest, clearChatOpenRequest, switchConversation, takeChatOpenOrigin])

  /**
   * ENG-1002 — the "Open piece" chips. Re-read when the chat opens, when its persisted rows change
   * (a turn ended) and when a piece lands in the feed — a piece can finish after the reply that asked
   * for it. Separate from the transcript so refreshing it can never rewrite a message on screen.
   */
  const persistedCount = dbMessages.length
  useEffect(() => {
    if (!conversationId || loadingMessages) return
    let cancelled = false
    // Through a resolved promise so even a fetch that throws synchronously lands in the catch.
    Promise.resolve()
      .then(() => fetch(`/api/agent/${workspace.id}/conversations/${conversationId}/pieces`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { links?: Record<string, ChatPieceLink[]> } | null) => {
        if (cancelled || !data?.links) return
        setPieceLinks({ conversationId, links: data.links })
      })
      .catch(() => {
        // Best effort: a chat without chips is still the chat.
      })
    return () => {
      cancelled = true
    }
  }, [conversationId, loadingMessages, persistedCount, feedRefreshKey, workspace.id])

  const addFiles = useCallback(async (files: FileList | File[] | null) => {
    const list = files ? Array.from(files) : []
    if (list.length === 0) return
    if (attachments.length >= MAX_CHAT_ATTACHMENTS_PER_TURN) {
      toast.error(`Up to ${MAX_CHAT_ATTACHMENTS_PER_TURN} attachments per message`)
      return
    }

    let room = MAX_CHAT_ATTACHMENTS_PER_TURN - attachments.length
    for (const file of list) {
      if (room <= 0) {
        toast.error(`Only ${MAX_CHAT_ATTACHMENTS_PER_TURN} attachments per message — the rest were skipped`)
        break
      }
      // ENG-566 — a video takes a different route entirely (direct to storage, then a server-side
      // sniff), so the kind is decided here, once, before anything is uploaded.
      // Must match the upload route's ALLOWED_UPLOAD_TYPES, which must match the bucket. Offering a
      // type the bucket refuses turns into a raw storage error at the PUT.
      const isVideo = chatVideoContentType(file.name, file.type) !== null
      // ENG-978 — a PDF or Word report; sniffed and read at finalize like a video is sniffed.
      const isDocument = !isVideo && chatDocumentContentType(file.name, file.type) !== null
      const isImage = /^image\/(png|jpe?g|webp|gif)$/i.test(file.type)
      if (!isVideo && !isImage && !isDocument) {
        toast.error(`"${file.name}" isn't a supported file — attach ${CHAT_ACCEPTED_FILES_SENTENCE}`)
        continue
      }
      const cap = isVideo ? MAX_CHAT_VIDEO_BYTES : isDocument ? MAX_CHAT_DOCUMENT_BYTES : MAX_CHAT_ATTACHMENT_BYTES
      if (file.size > cap) {
        toast.error(
          isVideo
            ? `"${file.name}" is ${fileSizeLabel(file.size)} — videos must be under ${MAX_CHAT_VIDEO_BYTES / 1024 / 1024} MB`
            : isDocument
              ? `"${file.name}" is ${fileSizeLabel(file.size)} — documents must be under ${MAX_CHAT_DOCUMENT_BYTES / 1024 / 1024} MB. Export a smaller copy (or just the pages you need).`
              : `"${file.name}" is over 10MB`,
        )
        continue
      }

      room -= 1
      const id = crypto.randomUUID()
      // A video chip renders a film icon, so it needs no object URL to hold open.
      const previewUrl = isVideo || isDocument ? '' : URL.createObjectURL(file)
      setAttachments((current) => [
        ...current,
        {
          id,
          name: file.name,
          previewUrl,
          uploading: true,
          kind: isVideo ? 'video' : isDocument ? 'document' : 'image',
          ...(isVideo || isDocument ? { sizeLabel: fileSizeLabel(file.size) } : {}),
        },
      ])
      let revokePreview = false
      try {
        if (isVideo || isDocument) {
          const result = await uploadChatVideo(workspace.id, file, isDocument ? 'document' : 'video')
          if (result.ok) {
            setAttachments((current) => current.map((attachment) => (
              // The composer chip draws a film icon; the link is for the sent message's tile (ENG-841).
              attachment.id === id
                ? { ...attachment, uploading: false, path: result.path, previewUrl: result.signedUrl }
                : attachment
            )))
          } else {
            toast.error(result.error)
            setAttachments((current) => current.filter((attachment) => attachment.id !== id))
          }
          continue
        }
        const formData = new FormData()
        formData.append('file', file)
        const result = await uploadChatAttachment(workspace.id, formData)
        if (result.ok) {
          revokePreview = Boolean(result.signedUrl)
          setAttachments((current) => current.map((attachment) => (
            attachment.id === id
              ? {
                  ...attachment,
                  uploading: false,
                  path: result.path,
                  previewUrl: result.signedUrl || attachment.previewUrl,
                }
              : attachment
          )))
        } else {
          toast.error(result.error)
          setAttachments((current) => current.filter((attachment) => attachment.id !== id))
          revokePreview = true
        }
      } catch {
        toast.error(`Could not upload "${file.name}"`)
        setAttachments((current) => current.filter((attachment) => attachment.id !== id))
        revokePreview = true
      } finally {
        if (revokePreview) URL.revokeObjectURL(previewUrl)
      }
    }
  }, [attachments.length, workspace.id])

  const removeAttachment = useCallback((id: string) => {
    setAttachments((current) => {
      const target = current.find((attachment) => attachment.id === id)
      if (target) revokeBlobPreview(target)
      return current.filter((attachment) => attachment.id !== id)
    })
  }, [])

  const handlePromoteAttachment = useCallback(async (path: string) => {
    try {
      const response = await fetch(`/api/w/${workspace.id}/brand-kit/assets/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
      const result = await response.json().catch(() => ({}))
      if (response.ok && result.stylePreview) {
        // ENG-2419 — one of a style round's painted slides that no set uses yet.
        toast(result.message || 'This picture is one of the slides A47 painted for a style round, so it was not added as a brand photo.')
      } else if (response.ok && result.alreadyInBrandKit) {
        toast('Already in the brand kit')
      } else if (response.ok) {
        toast.success('Saved to the brand kit — it will steer future visuals')
      } else {
        toast.error(result.error || 'Could not save to the brand kit')
      }
    } catch {
      toast.error('Could not save to the brand kit')
    }
  }, [workspace.id])

  /**
   * `overrideText` (ENG-477 U7) lets the first-article turn be sent without going through the
   * composer's state. It is a parameter rather than a second send function on purpose: a parallel
   * path would have to re-implement the clarifying-answer intercept, the attachment handling and
   * the per-turn refs below, and would drift from them.
   *
   * Every call site passes it explicitly. `onClick={handleSend}` is NOT safe here — see the send
   * button, which wraps rather than passing by reference.
   */
  const handleSend = useCallback(async (overrideText?: string) => {
    const text = (overrideText ?? input).trim()

    // ENG-478 D4 — the composer is never locked, so whatever is typed while a question is on
    // screen ANSWERS it. This must come before anything below: `setActiveTask(null)` would wipe
    // the question card, and the chat route would then try to open a second turn on a
    // conversation whose task is still non-terminal, which the
    // `agent_tasks_one_nonterminal_conversation` unique index rejects. The operator would lose the
    // card AND get an error, with the task left parked until it expired.
    //
    // ENG-780 — and before the STREAM guard. A parked task can keep its stream open for minutes
    // (measured on staging: card on screen at 16:46, stream still open at 16:47), and the poll
    // shows the card the moment the server parks. Behind the guard, the typed answer went nowhere.
    if (
      text
      && activeTask?.pendingQuestions?.canAnswer
      // ENG-540 — and only if the card is actually on screen here. A tab holding a refused send
      // hides another turn's question; swallowing what is typed into an invisible card would lose
      // the words with nothing to show for them.
      && queueOwnsThisTab(queuedSendRef.current, activeTask.taskId, startedTaskIdRef.current)
      && clarifyingRef.current?.answerCurrent(text)
    ) {
      setInput('')
      return
    }

    const readyAttachments = attachments.filter((attachment) => (
      attachment.path && !attachment.uploading
    ))
    // ENG-1719 — the agent is still on the last message. This returned silently with the stream
    // open, and with it closed it sent anyway: the box was cleared and the refusal went into a queue
    // that fires on its own later. Keep the words in the box and say why nothing went. No auto-send:
    // a message firing later could start paid work the person did not see coming.
    if (turnLive && (text || readyAttachments.length > 0)) {
      if (overrideText === undefined) setBusyNote(true)
      return
    }
    if (
      (!text && readyAttachments.length === 0)
      || streaming
      || !canReply
      || loadedArchived
      || loadingMessages
    ) return
    if (attachments.some((attachment) => attachment.uploading)) return

    // ENG-499 — SENDING re-arms autoscroll. `handleMessagesScroll` disarms it as soon as the
    // operator scrolls up, and it was only ever re-armed on a conversation switch or a new chat.
    // So the ordinary path — read a long reply from the top, then ask a follow-up — left the
    // operator pinned to old text with their own message and the whole answer off-screen below.
    // Posting is an explicit request to see what happens next, which outranks a stale scroll
    // position; scrolling up again during the reply disarms it once more, as before.
    shouldAutoScrollRef.current = true
    smoothScrollOnceRef.current = true

    // ENG-540 — a queued send is still trying, and a second one would take the id the retry needs.
    //
    // BELOW the answer branch on purpose. A parked question keeps the task nonterminal, so the queue
    // will hold its send until that question is answered — and this is where a free-text answer is
    // typed (the card's own buttons only cover the offered options). Guarding above it locked the
    // operator out of the one action that would let their own message through.
    if (queuedSendRef.current) return

    // ENG-540 — kept so a refused send can hand the words back. The composer is cleared optimistically
    // one line below, and a 429 never reaches the database, so without this the operator's message is
    // gone from both the box and the history with nothing to retype from.
    refusableTextRef.current = text
    setInput('')
    setAttachments([])
    setActiveTask(null)
    setNotes([])
    stopRequestedRef.current = false
    stoppedTaskIdRef.current = null
    setStopRequested(false)

    const displayText = text || attachmentOnlyMessage(readyAttachments)

    // Pinned for the turn rather than read off `attachments`: the list is cleared above, and the
    // transport prepares its body asynchronously — by then the live list is empty.
    turnAttachmentsRef.current = readyAttachments.map((attachment) => ({
      path: attachment.path!,
      name: attachment.name,
    }))
    // ENG-1213 — the same words, re-sent after a reset, keep their first id, so a first attempt that
    // did reach the server resolves to that turn instead of opening another. Into the SAME chat, or
    // into a fresh one (where a reset lands): with no conversation named, `create_agent_turn` hands a
    // known id back with its own conversation, and an unknown id simply starts the turn. Into a
    // DIFFERENT chat the id would be refused as bound elsewhere, so it starts fresh there.
    const unsent = unsentSendRef.current
    const sendConversation = conversationIdRef.current
    const reuseId = unsent
      && text
      && unsent.text === text
      && (sendConversation === null || unsent.conversationId === sendConversation)
      ? unsent.clientRequestId
      : null
    clientRequestIdRef.current = reuseId ?? crypto.randomUUID()
    // Kept until the server answers with a task id (`onTaskId`) — the window a reset loses it in.
    setUnsentSend(text
      ? { text, clientRequestId: clientRequestIdRef.current, conversationId: conversationIdRef.current }
      : null)

    // The thumbnails ride on metadata because their URLs are local to this tab; the sender's name
    // does too, since the SDK owns the user bubble from here on.
    const metadata: ChatUserMessageMetadata = {
      senderName: viewerName ?? null,
      ...(readyAttachments.length > 0
        ? {
            attachments: readyAttachments.map((attachment) => ({
              path: attachment.path,
              name: attachment.name,
              url: attachment.previewUrl,
            })),
          }
        : {}),
    }

    // A new turn gets its own re-attach allowance; the previous turn's spend must not shorten it.
    reattachCountRef.current = 0
    deadTurnHandledRef.current = false
    // ENG-540 — a previous turn's refusal must not suppress this one's re-attach.
    busyRefusalRef.current = false
    await chat.sendMessage({ text: displayText, metadata })
  }, [activeTask?.pendingQuestions, attachments, canReply, chat, input, loadedArchived, loadingMessages, streaming, turnLive, viewerName])

  /**
   * ENG-477 U7 — the first article, arriving from onboarding.
   *
   * This is the consumer of `?prompt=first-piece`, which had emitted from the onboarding receipt
   * since ENG-421 and been read by nothing at all. It fires once, only into a genuinely empty
   * chat, and disarms the URL before it sends — see `useFirstPiece` for why each of those three
   * guards is load-bearing.
   */
  const { sentFirstPiece } = useFirstPiece({
    workspaceName: workspace.name,
    ready: !loadingMessages && canReply && !loadedArchived && !streaming,
    isEmptyConversation: conversationId === null && dbMessages.length === 0,
    onSend: handleSend,
  })

  const handleStop = useCallback(async () => {
    const taskId = activeTask?.taskId
    const stopScope = ++streamScopeRef.current
    const stopConversation = conversationIdRef.current
    const stoppedWhileParked = activeTask?.status === 'waiting'
    // ENG-1213 — a stopped message was meant to go; it must not come back after a reset.
    setUnsentSend(null)
    stopRequestedRef.current = true
    stoppedTaskIdRef.current = taskId ?? null
    setStopRequested(true)
    resumeAbortRef.current?.abort()
    resumeAbortRef.current = null
    const live = chatRef.current ?? chat
    const settled = settleRunningToolParts(live.messages, 'all-failed')
    if (settled !== live.messages) live.setMessages(settled)
    void live.stop()
    setPendingGeneration(false)
    if (!taskId) {
      setActiveTask(null)
      return
    }
    // ENG-1018 — the wait goes with the Stop: a question card left up until the cancel returns
    // invites an answer to a request that is ending.
    setActiveTask((current) => current
      ? { ...current, status: 'cancelling', currentStage: 'cancelling', statusReason: null, pendingQuestions: null }
      : current)
    await fetch(`/api/agent/${workspace.id}/tasks/${taskId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }).catch(() => null)
    // ENG-1018 — the cancel route writes "You stopped this request…" into the conversation. Pull
    // it in now for a PARKED request (question, approval, slot queue), which otherwise just vanished
    // until the next reload. Not for a live stream: the refetch hands the turn to the database and
    // would drop the "stopped before it finished" step the operator is looking at (ENG-495). Keyed
    // on the conversation, not the stream scope: an active-task reload can move the scope while the
    // cancel is in flight, and the line belongs to this conversation either way.
    if (stoppedWhileParked && stopConversation && conversationIdRef.current === stopConversation) {
      void refreshPersistedMessages()
    }
    if (streamScopeRef.current !== stopScope) return
    // ENG-495 — 202 `cancelling` is the normal ack. Waiting for `cancelled` left Stopping
    // on screen while the header already read Online.
    setActiveTask(null)
  }, [activeTask?.status, activeTask?.taskId, chat, refreshPersistedMessages, setPendingGeneration, workspace.id])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // ENG-439 U16 (R25) — Enter SENDS on a desktop and inserts a NEWLINE on a phone.
    //
    // On a soft keyboard Enter is the newline key: it is where a thumb goes to start the next
    // sentence, and it carries no modifier to distinguish it with. Sending on it meant a
    // two-sentence instruction fired after the first — and dictation, which the phone keyboard
    // inserts as ordinary text, hit it constantly. The send arrow is the deliberate action there.
    //
    // Desktop is untouched: Enter sends, Shift+Enter breaks the line, as it always has.
    if (isPhone) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  /**
   * The switcher's contents, rendered in exactly one place and shown two ways (ENG-439 U15, R11).
   *
   * Search, the active list, the archived tab, restore and New chat all already exist — what a
   * phone needed was a different container, not a second switcher. Extracting this rather than
   * copying it is what keeps the two from drifting about which chats are reachable.
   */
  const switcherPanel = (
    <>
          <div className="border-b border-border p-2">
            <div className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5">
              {searching
                ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                : <Search className="h-3.5 w-3.5 text-muted-foreground" />}
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search chats…"
                aria-label="Search chats"
                className="min-w-0 flex-1 bg-transparent font-sans text-xs outline-none placeholder:text-muted-foreground"
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search" className="flex h-11 w-11 lg:h-auto lg:w-auto flex-shrink-0 items-center justify-center">
                  <X className="h-3 w-3 text-muted-foreground" />
                </button>
              )}
            </div>
          </div>
          {searchQuery.trim() ? (
            searching && searchResults === null ? (
              <SwitcherNote>Searching…</SwitcherNote>
            ) : searchError ? (
              <SwitcherNote>
                Couldn’t search your chats.{' '}
                <button onClick={retrySearch} className="text-primary underline">Retry</button>
              </SwitcherNote>
            ) : (searchResults?.length ?? 0) === 0 ? (
              <SwitcherNote>No matches in this workspace.</SwitcherNote>
            ) : (
              <div className="p-1.5">
                {searchResults?.map((result) => (
                  <SearchResultRow
                    key={`${result.conversationId}:${result.messageId ?? 'title'}`}
                    result={result}
                    onSelect={handleSelectResult}
                  />
                ))}
              </div>
            )
          ) : (
            <>
              <div className="flex border-b border-border font-sans type-micro">
                {(['active', 'archived'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setSwitcherTab(tab)}
                    className={`flex-1 px-3 py-2 capitalize ${
                      switcherTab === tab
                        ? '-mb-px border-b-2 border-primary text-primary'
                        : 'text-muted-foreground'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              {switcherTab === 'active' ? (
                loadingList && conversations.length === 0 ? (
                  <SwitcherNote><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading chats…</SwitcherNote>
                ) : listError && conversations.length === 0 ? (
                  <SwitcherNote>
                    Couldn’t load your chats.{' '}
                    <button onClick={retryLoadList} className="text-primary underline">Retry</button>
                  </SwitcherNote>
                ) : conversations.length === 0 ? (
                  <SwitcherNote>No previous chats yet.</SwitcherNote>
                ) : (
                  <div className="p-1.5">
                    {conversations.map((conv) => (
                      <ConversationRow
                        key={conv.id}
                        conv={conv}
                        isCurrent={conv.id === conversationId}
                        onSelect={switchConversation}
                        action="archive"
                        onAction={handleArchive}
                        busy={archivingIds.has(conv.id)}
                      />
                    ))}
                  </div>
                )
              ) : loadingArchived && archivedConversations.length === 0 ? (
                <SwitcherNote><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading archived chats…</SwitcherNote>
              ) : archivedError && archivedConversations.length === 0 ? (
                <SwitcherNote>
                  Couldn’t load your archived chats.{' '}
                  <button onClick={refreshArchived} className="text-primary underline">Retry</button>
                </SwitcherNote>
              ) : archivedConversations.length === 0 ? (
                <SwitcherNote>No archived chats.</SwitcherNote>
              ) : (
                <div className="p-1.5">
                  {archivedConversations.map((conv) => (
                    <ConversationRow
                      key={conv.id}
                      conv={conv}
                      isCurrent={conv.id === conversationId}
                      onSelect={switchConversation}
                      action="restore"
                      onAction={handleUnarchive}
                      busy={archivingIds.has(conv.id)}
                    />
                  ))}
                </div>
              )}
            </>
          )}
    </>
  )

  return (
    <div
      className="chat-container w-full h-full bg-card border-r border-border flex flex-col"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (canReply && !streaming) setDragOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOver(false)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragOver(false)
        if (canReply && !streaming) void addFiles(event.dataTransfer.files)
      }}
    >
      {/* Header with conversation dropdown — height shared with Content Feed (panel-chrome) */}
      <div className={`${WORKSPACE_SPLIT_HEADER_CLASS} justify-between gap-2`}>
        <div className="relative flex-1 min-w-0" ref={dropdownRef}>
          <button
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="flex min-h-[44px] lg:min-h-0 items-center gap-1.5 text-left w-full min-w-0 hover:bg-muted/50 rounded-lg px-2 py-1 -mx-2 transition-colors"
          >
            <Bot className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
            <span className="text-sm font-semibold truncate">
              {conversationTitle || `${workspace.name} Agent`}
            </span>
            <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
            <span className="bg-teal-600/10 text-teal-600 type-micro px-1.5 py-0.5 rounded flex-shrink-0 max-w-[9rem] truncate">
              {stopChrome.headerBadge}
            </span>
          </button>

          {/* Dropdown — DESKTOP only. Below `lg` the same contents render in a sheet (U15):
              this box is `absolute … max-h-[300px]`, which at phone width clips the list to about
              four rows and leaves the archived tab unreachable. */}
          {dropdownOpen && !isPhone && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-card border rounded-lg shadow-lg z-50 max-h-[300px] overflow-y-auto">
              {switcherPanel}
            </div>
          )}
        </div>

        {/* Below `lg`: the same state, in a sheet with room for the whole list. */}
        {isPhone && (
          <BottomSheet
            open={dropdownOpen}
            onOpenChange={setDropdownOpen}
            title="Chats with this client"
            description="Search, pick up an old thread, or start a new one."
          >
            <div className="px-4 pb-3">{switcherPanel}</div>
          </BottomSheet>
        )}

        <DeskLearnedHabitsButton />

        {/* New Chat button (always visible) */}
        <button
          onClick={handleNewChat}
          className="h-11 w-11 lg:h-7 lg:w-7 rounded-md flex items-center justify-center hover:bg-muted/50 transition-colors flex-shrink-0"
          title="New Chat"
        >
          <Plus className="h-4 w-4 text-muted-foreground" />
        </button>
      </div>

      {/* Messages */}
      {/* `min-h-0` is explicit because the composer below can now grow to ~12
          rows; without it a flex item refuses to shrink past its content. */}
      <div
        ref={messagesContainerRef}
        onScroll={handleMessagesScroll}
        className="flex-1 min-h-0 overflow-y-auto px-5 py-4 bg-background"
        data-testid="chat-transcript"
      >
        {/* The scroller is fixed-height, so only this inner box reports the growth worth following.
            `space-y-3` moves here with the children it spaces; the padding stays on the scroller. */}
        {/* ENG-1722 — at least the panel's height, so an empty or loading chat can centre in it. */}
        <div ref={messagesContentRef} className="flex min-h-full flex-col space-y-3">
          {jumpNote && (
            <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 type-micro text-muted-foreground">
              <span className="flex-1">{jumpNote}</span>
              <button
                type="button"
                onClick={() => setJumpNote(null)}
                aria-label="Dismiss"
                className="flex-shrink-0 hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {loadingMessages ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="text-center max-w-[280px]">
                <div className="w-14 h-14 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4">
                  <Bot className="h-7 w-7 text-white" />
                </div>
                <h4 className="font-semibold text-base mb-2">
                  {workspace.name} Agent
                </h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Try: &quot;Find trending articles about [topic] and create 3 Instagram carousels&quot;
                </p>
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const links = pieceLinks?.conversationId === conversationId ? pieceLinks.links[msg.id] : undefined
              return (
                <Fragment key={msg.id}>
                  <ChatMessage
                    message={msg}
                    onPromoteAttachment={handlePromoteAttachment}
                    progressLabel={msg.id === activity.runningToolGroupId
                      ? runningStepProgressLabel(activeTask?.progress, elapsedLabel)
                      : null}
                    soloOperatorThread={soloOperatorThread}
                  />
                  {links && (
                    <ChatPieceLinks
                      links={links}
                      workspaceId={workspace.id}
                      align={msg.role === 'user' ? 'end' : 'start'}
                    />
                  )}
                </Fragment>
              )
            })
          )}

          {answeredInterviews.map((interview, index) => (
            <div className="mx-1" key={`interview-${index}`}>
              <ClarifyingQuestionsSummary
                questions={interview.questions}
                answers={interview.answers}
              />
            </div>
          ))}

          <AgentTaskStatus
            task={suppressTaskStatus ? null : activeTask}
            label={activityLabel ?? activeTask?.progress ?? null}
            elapsedLabel={elapsedLabel}
          />

          <div ref={messagesEndRef} />
        </div>
      </div>
      {/* ENG-507 — not shown: a screen reader reads each new agent reply from here once it has finished. */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">{replyAnnouncement}</div>

      {/* Input */}
      <div className={`border-t flex-shrink-0 transition-colors ${
        dragOver ? 'border-primary/60 bg-primary/5' : 'border-border'
      }`}>
        {activeTask?.approvals.map((approval) => (
          <AgentApprovalCard
            key={approval.id}
            workspaceId={workspace.id}
            approval={approval}
            onSubmitted={() => {
              // ENG-491 — the poll now writes server snapshots into this state, and the server has
              // not seen this decision yet. Without the record it restores the approval array and
              // remounts a live, clickable card for a decision already made.
              decidedApprovalsRef.current = [...decidedApprovalsRef.current, approval.id]
              setActiveTask((current) => current
                ? { ...current, approvals: current.approvals.filter((item) => item.id !== approval.id) }
                : current)
              pendingResumeRef.current = { taskId: activeTask.taskId }
              listenToTaskStreamRef.current(activeTask.taskId)
            }}
          />
        ))}
        {activeTask?.statusReason === 'user_input' && activeTask.inputWaitSequence && questionIsOurs ? (
          // The clickable card is the interview. `beginWait` parks on user_input before
          // createQuestionSet writes the buttons; an ask_operator hold must not flash Reply to
          // continue in that window (ENG-1253). A genuine free-text continue still gets the box.
          activeTask.pendingQuestions ? (
            <div className="mx-4 mt-3">
              <ClarifyingQuestions
                ref={clarifyingRef}
                questions={activeTask.pendingQuestions.questions}
                state={activeTask.pendingQuestions.canAnswer ? 'pending' : 'locked'}
                submitting={answeringQuestions}
                error={questionError}
                onStepChange={setQuestionStep}
                onSubmit={(answers) => {
                  void submitClarifyingAnswers(
                    activeTask.taskId,
                    activeTask.inputWaitSequence as number,
                    activeTask.pendingQuestions?.questions ?? [],
                    answers,
                  )
                }}
              />
              {/* ENG-1018 — the composer's square becomes Send while a question is waiting (typing
                  is how a free-text answer is given), which left no way to stop the request at
                  all. Under the card and on the left, away from Send: picking the last option
                  turns Send into Stop under the cursor, and this must not sit there too. */}
              {stopChrome.showStopControl && questionAwaitingAnswer && !answeringQuestions ? (
                <div className="mt-1.5 flex justify-start">
                  <button
                    type="button"
                    onClick={() => void handleStop()}
                    className="cq-tap-target inline-flex items-center gap-1.5 type-micro
                      text-muted-foreground underline decoration-border underline-offset-[3px]
                      transition-colors hover:text-destructive hover:decoration-destructive"
                  >
                    <Square className="h-3 w-3" aria-hidden />
                    Stop this request
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <DelayedTaskInputCard
              workspaceId={workspace.id}
              taskId={activeTask.taskId}
              waitSequence={activeTask.inputWaitSequence}
              questionsComing={isAskOperatorHold(activeTask.currentStage)}
              onSubmitted={() => {
                // ENG-491 — same reason as the card path: a poll already in flight is still
                // carrying this wait, and applying it would put the reply box back.
                answeredWaitRef.current = {
                  taskId: activeTask.taskId,
                  waitSequence: activeTask.inputWaitSequence as number,
                }
                setActiveTask((current) => current
                  ? { ...current, status: 'dispatching', currentStage: 'resuming', statusReason: null }
                  : current)
                pendingResumeRef.current = { taskId: activeTask.taskId }
                listenToTaskStreamRef.current(activeTask.taskId)
              }}
            />
          )
        ) : null}
        {questionStep && questionAwaitingAnswer ? (
          // D4 — the composer is never locked, so it has to say where a typed reply will land.
          // Without this line the operator types an aside and is surprised it became their answer.
          <div className="flex items-center gap-1.5 px-4 pt-2.5 type-micro text-primary">
            <span className="h-1 w-1 shrink-0 rounded-full bg-primary" aria-hidden />
            {questionStep.total > 1
              ? `Your reply answers question ${questionStep.index + 1} of ${questionStep.total}`
              : 'Your reply answers the question above'}
          </div>
        ) : null}
        {loadedArchived ? (
          <div className="px-4 pt-2.5 type-micro text-muted-foreground">
            Archived — restore this chat from the switcher to reply.
          </div>
        ) : !canReply ? (
          <div className="px-4 pt-2.5 type-micro text-muted-foreground">
            Read-only — this conversation was started by someone else. Start a new chat to reply.
          </div>
        ) : null}
        {attachments.length > 0 && (
          <div className="px-4 pt-2.5 flex flex-wrap gap-2">
            {attachments.map((attachment) => (
              <div
                key={attachment.id}
                className="relative h-14 w-14 rounded-lg border border-border overflow-hidden bg-muted group"
                title={attachment.sizeLabel ? `${attachment.name} · ${attachment.sizeLabel}` : attachment.name}
              >
                {attachment.kind === 'video' || attachment.kind === 'document' ? (
                  <div className="h-full w-full flex flex-col items-center justify-center gap-0.5 px-1 text-muted-foreground">
                    {attachment.kind === 'video' ? <Film className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                    <span className="type-micro tabular-nums">{attachment.sizeLabel}</span>
                  </div>
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={attachment.previewUrl}
                    alt={attachment.name}
                    className="h-full w-full object-cover"
                  />
                )}
                {attachment.uploading && (
                  <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeAttachment(attachment.id)}
                  className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {/*
          ENG-477 U8 — the correction loop, and the criterion that makes the draft PROOF rather
          than something to look at. Shown only once the first-article turn has actually finished:
          a verdict on a half-written article is noise.
        */}
        <FirstPieceVerdict
          workspaceId={workspace.id}
          workspaceName={workspace.name}
          visible={sentFirstPiece && !streaming && dbMessages.length > 0}
        />

        {/*
          ENG-540 — a refused send is waiting, not lost. The composer is locked underneath while
          this shows: the words are already held, and typing over them is the confusion this
          replaces.
        */}
        {a47Offer && (
          <div
 className="mx-4 mt-3 rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2 text-xs text-warning "
            role="alertdialog"
            aria-label="Client out of usage"
            data-testid="run-on-a47-offer"
          >
            <p className="font-medium">{CLIENT_OUT_OF_USAGE_QUESTION}</p>
            <p className="mt-0.5 opacity-80">A47 pays for this message and everything it makes. The client is not charged.</p>
            <div className="mt-2 flex gap-3">
              <button
                type="button"
                onClick={() => { void runOfferOnA47() }}
                className="font-semibold underline underline-offset-2"
              >
                Run on A47
              </button>
              <button
                type="button"
                onClick={declineA47Offer}
                className="underline underline-offset-2 opacity-80"
              >
                Not now
              </button>
            </div>
          </div>
        )}

        {busyNote && (
          <p className="px-4 pt-3 type-caption text-muted-foreground" role="status" data-testid="chat-busy-note">
            {AGENT_STILL_WORKING_NOTE}
          </p>
        )}

        {queuedSend && (
          <div className="px-4 pt-3 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin flex-shrink-0" />
            <span className="flex-1 min-w-0 truncate">
              {questionAwaitingAnswer ? QUEUE_WAITING_ON_QUESTION_NOTICE : QUEUE_WAITING_NOTICE}
            </span>
            <button
              type="button"
              onClick={cancelQueuedSend}
              className="flex-shrink-0 underline underline-offset-2 hover:text-foreground transition-colors"
            >
              Cancel
            </button>
          </div>
        )}

        <div className="px-4 py-3 flex items-end gap-2">
          <input
            ref={attachInputRef}
            type="file"
            accept={`image/png,image/jpeg,image/webp,image/gif,${CHAT_VIDEO_ACCEPT},${CHAT_DOCUMENT_ACCEPT}`}
            multiple
            hidden
            onChange={(event) => {
              void addFiles(event.target.files)
              event.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => attachInputRef.current?.click()}
            disabled={
              streaming
              || queueLocksComposer
              || !canReply
              || loadedArchived
              || loadingMessages
              || attachments.length >= MAX_CHAT_ATTACHMENTS_PER_TURN
            }
            className="size-11 lg:size-10 rounded-full border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-foreground/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
            title={`Attach an image, a video, or a PDF or Word (.docx) report (up to ${MAX_CHAT_ATTACHMENTS_PER_TURN})`}
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <GrowingTextarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={(event) => {
              if (event.clipboardData.files.length > 0) {
                event.preventDefault()
                void addFiles(event.clipboardData.files)
              }
            }}
            placeholder={
              loadedArchived
                ? 'Archived — restore this chat to reply'
                : queueLocksComposer
                  ? QUEUE_WAITING_NOTICE
                  : canReply
                    ? `Message ${workspace.name} agent...`
                    : 'Read-only — start a new chat to reply'
            }
            minRows={1}
            // ~12 lines is about 40% of the panel: a pasted brief is readable
            // while the agent's last reply is still on screen. Past that the ⤢
            // editor is the way to see the whole thing.
            maxRows={12}
            expandLabel="Edit message"
            wrapperClassName="flex-1 min-w-0"
            // `transition-colors`, not `transition-all` — the height is set in
            // JS on every keystroke and animating it lags behind the caret.
            // ENG-1722 — one row the height of the round buttons beside it: 20 px line + padding + 2 px
            // border = 44 px on a phone (44 px buttons), 40 px at a desk. The JS height reads the same.
            className="block w-full border border-border rounded-2xl px-4 py-[11px] lg:py-[9px] type-body-sm font-sans outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-colors disabled:bg-muted/40 disabled:cursor-not-allowed"
            // ENG-1719 — open while the agent works, so the next request can be written. It was
            // disabled on an open stream, and keys typed into a disabled box are dropped with no
            // sign. Sending still waits for the turn: see `handleSend`. (ENG-780's question card
            // relied on the same openness.)
            disabled={queueLocksComposer || !canReply || loadedArchived || loadingMessages}
          />
          {stopChrome.showStopControl && !questionAwaitingAnswer ? (
            <button
              onClick={handleStop}
              className="size-11 lg:size-10 rounded-full bg-muted-foreground text-primary-foreground flex items-center justify-center hover:bg-foreground transition-colors flex-shrink-0"
              title="Stop"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              // Wrapped, not passed by reference: `handleSend` now takes an optional text
              // override (ENG-477 U7), and `onClick={handleSend}` would hand it a MouseEvent as
              // that override.
              onClick={() => void handleSend()}
              disabled={
                (!input.trim() && !attachments.some((attachment) => (
                  attachment.path && !attachment.uploading
                )))
                || queueLocksComposer
                || !canReply
                || loadedArchived
                || loadingMessages
                || attachments.some((attachment) => attachment.uploading)
              }
              title="Send"
              className="size-11 lg:size-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90 transition-colors flex-shrink-0"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

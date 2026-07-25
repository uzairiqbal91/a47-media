'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { useWorkspace } from './WorkspaceProvider'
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
} from 'lucide-react'
import type { ChatSearchResult } from '@/lib/agent/chat-search'
import { toast } from 'sonner'
import type { AgentSSEEvent } from '@/lib/agent/agent-loop'
import { uploadChatAttachment } from '@/app/w/[workspaceId]/actions'
import {
  MAX_CHAT_ATTACHMENTS_PER_TURN,
  MAX_CHAT_ATTACHMENT_BYTES,
} from '@/lib/agent/chat-attachments'

interface ConversationSummary {
  id: string
  title: string
  created_at: string
  /** Who started the conversation (R12). Null for legacy threads. */
  owner?: { id: string; name: string } | null
  /** Whether the current viewer may post here (R13). Absent (legacy list) → treated as replyable. */
  canReply?: boolean
  /** When the chat was retired (ENG-119). Null/absent = active. */
  archived_at?: string | null
  /** Who retired it. Null on an archived row means their account was deleted (KTD4) — the chat is
   *  still archived, it just has no name on it. Never read this to decide IS-archived. */
  archivedBy?: { id: string; name: string } | null
}

interface DbMessage {
  id: string
  role: string
  message_type: string
  content: string
  metadata: Record<string, unknown> | null
  senderName?: string | null
}

function mapDbMessage(m: DbMessage): ChatMessageData {
  const messageType = m.message_type as ChatMessageData['messageType']
  const metadata = m.metadata || undefined
  return {
    id: m.id,
    role: m.role === 'agent' ? 'agent' : m.role === 'user' ? 'user' : 'system',
    messageType,
    content: m.content,
    senderName: m.senderName ?? null,
    // A tool_call loaded from history is a COMPLETED past action — flag it done so it never renders
    // as a perpetual spinner after a page refresh (the persisted content is "Calling <tool>").
    metadata:
      messageType === 'tool_call' ? { ...(metadata ?? {}), done: true } : metadata,
  }
}

/**
 * #360.2 (R7) — end-of-turn reconcile MERGES by DB id instead of swapping the whole list.
 *
 * The agent loop persists every user/agent/tool_call message before `done`, so `dbMessages` is the
 * authoritative set (deduped here by id, defensively). What it does NOT persist is the client-only
 * "✅ Content ready" completion note (`done-*`), so we re-append the surviving ones — losing them was
 * the visible #360.2 bug. The transient `status-*`/`err-*` bubbles and the streamed client bubbles
 * (`agent-*`/`tool-*`/`user-*`) are dropped: each is superseded by its authoritative DB row, and
 * carrying both would duplicate. Merging (rather than a wholesale `setMessages(dbMessages)`) also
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

/**
 * #360.3 (R8) — drop trailing `status-*` "Thinking…" bubbles the moment real output starts (first
 * `text_delta` / `tool_call_start`), so the spinner clears as the first token lands rather than at
 * end-of-turn. Returns the SAME array reference when there's nothing to strip, so it never forces a
 * needless re-render.
 */
export function stripTrailingStatus(msgs: ChatMessageData[]): ChatMessageData[] {
  let end = msgs.length
  while (end > 0 && msgs[end - 1].messageType === 'status') end--
  return end === msgs.length ? msgs : msgs.slice(0, end)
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

/** Tools whose completion produces a new feed item worth showing a "generating…" placeholder for. */
const CONTENT_PRODUCING_TOOLS = new Set(['generate_full_pipeline', 'generate_avatar', 'render_video', 'generate_video'])

/**
 * A chat image attachment (plan 2026-07-22-004, U4/R11). Uploads optimistically with a local
 * object-URL preview; `path` appears once the Server Action has stored it workspace-scoped.
 * Only `path`-carrying entries are sendable — Send stays disabled while any upload is in flight.
 */
interface PendingAttachment {
  id: string
  name: string
  previewUrl: string
  /** Normalized `{bucket}/{path}` from the upload action — what the chat route + tool call carry. */
  path?: string
  uploading: boolean
}

/** Free a chip's local object-URL preview. A signed/https previewUrl isn't a blob so this no-ops for
 *  it, and revokeObjectURL on an already-freed blob is harmless — safe to call on any discard. */
function revokeBlobPreview(a: PendingAttachment) {
  if (a.previewUrl.startsWith('blob:')) URL.revokeObjectURL(a.previewUrl)
}

/** A one-line message inside the chat switcher (loading / empty). */
function SwitcherNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-3 py-3 text-[11px] text-muted-foreground">
      {children}
    </div>
  )
}

/**
 * One row in the chat switcher (ENG-119, U8).
 *
 * The row is a `button` that switches conversations, so the archive/restore control is a SIBLING
 * element, never nested inside it — a button inside a button is invalid HTML and browsers resolve it
 * unpredictably (the inner control's click can end up switching the chat instead of archiving it).
 * It also stops propagation, so a future wrapper click handler cannot re-introduce that bug.
 *
 * `archived` is derived from `archived_at`, NEVER from `archivedBy` — an archived chat whose archiver
 * was deleted carries a null archiver (KTD4) and must still read as archived.
 */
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
    <div
      className={`group flex items-start rounded-md transition-colors ${
        isCurrent ? 'bg-primary/5' : 'hover:bg-muted/50'
      }`}
    >
      <button
        onClick={() => onSelect(conv)}
        className="flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left text-foreground"
      >
        <MessageSquare className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="font-sans text-xs font-medium truncate">
            {conv.title}
            {/* R15 — the tag rides the row wherever it is listed, not just in the Archived tab. */}
            {archived && (
              <span className="ml-1.5 align-middle rounded border border-black/10 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
                Archived
              </span>
            )}
          </p>
          <p className="font-sans text-[10px] text-muted-foreground mt-0.5">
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
        onClick={(e) => {
          e.stopPropagation()
          onAction(conv)
        }}
        className="mr-1.5 mt-1.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-black/5 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ActionIcon className="h-3.5 w-3.5" />}
      </button>
    </div>
  )
}

/**
 * One chat-search hit (ENG-120, U11). Shares the conversation row's shape so swapping the list for
 * results reads as a filter, not a different panel.
 *
 * The snippet arrives as plain-text SEGMENTS, never as HTML: `ts_headline` does not escape the
 * user-authored message it wraps, so rendering it with dangerouslySetInnerHTML would be stored XSS.
 * React escapes each segment's text as a child.
 */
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
      <MessageSquare className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="font-sans text-xs font-medium truncate">
          {result.title}
          {result.archived && (
            <span className="ml-1.5 align-middle rounded border border-black/10 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
              Archived
            </span>
          )}
        </p>
        <p className="font-sans text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
          {result.snippetSegments.length > 0
            ? result.snippetSegments.map((seg, i) =>
                seg.match ? (
                  <mark key={i} className="bg-primary/15 text-foreground rounded-sm px-0.5">
                    {seg.text}
                  </mark>
                ) : (
                  <span key={i}>{seg.text}</span>
                ),
              )
            : result.snippet}
        </p>
        <p className="font-sans text-[10px] text-muted-foreground mt-0.5">
          {result.senderName ? `${result.senderName} · ` : ''}
          {formatRelativeTime(result.createdAt)}
        </p>
      </div>
    </button>
  )
}

export function ChatPanel() {
  const {
    workspace,
    viewerName,
    bumpFeedRefresh,
    setPendingGeneration,
    setPendingGenerationConversationId,
    setActiveConversationId,
  } = useWorkspace()
  const [messages, setMessages] = useState<ChatMessageData[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [conversationTitle, setConversationTitle] = useState<string | null>(null)
  // Whether the viewer may post in the LOADED conversation (R13). A new chat (null id) is always
  // replyable; a loaded conversation follows its `canReply` flag from the conversations API.
  const [canReply, setCanReply] = useState(true)
  /**
   * Whether the LOADED conversation is archived (ENG-119). Separate from `canReply` because the two
   * read-only reasons are different and the operator needs to be told which one applies: `canReply`
   * false means "someone else's chat", this means "retired — restore it to reply". The server enforces
   * it (409 in the chat route); this is the affordance that stops the operator typing into a chat
   * whose reply nobody would ever see.
   */
  const [loadedArchived, setLoadedArchived] = useState(false)
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [dropdownOpen, setDropdownOpen] = useState(false)
  // ENG-118 — two separate loading states, deliberately. The mount fetch loads the switcher LIST, not
  // the message area, so gating the message area on it (as one `loadingHistory` flag used to) flashes
  // a spinner over an empty chat on every single workspace entry. `loadingList` stays quiet inside the
  // switcher; `loadingMessages` covers the only case where the message area really is waiting on a
  // fetch — switching into an existing conversation.
  const [loadingList, setLoadingList] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  // A failed list fetch must not render as "No previous chats yet." — an empty workspace and an
  // unreachable API look identical from that copy, and the operator would reasonably conclude their
  // history is gone. Tracked separately so the switcher can say which one happened and offer a retry.
  const [listError, setListError] = useState(false)
  // ─── Chat switcher (ENG-119, KTD9) ───
  // Session management lives in this one panel, not the chat header: the panel is w-[38%] (~450px of
  // header at 1280), and adding tabs + a search field up there truncates the conversation title to
  // about a dozen characters. The dropdown has the room.
  const [switcherTab, setSwitcherTab] = useState<'active' | 'archived'>('active')
  const [archivedConversations, setArchivedConversations] = useState<ConversationSummary[]>([])
  const [loadingArchived, setLoadingArchived] = useState(false)
  /**
   * Whether the archived list has been fetched during THIS switcher session. A ref, not state, on
   * purpose: as state it would have to sit in the lazy-load effect's dependency array alongside
   * `loadingArchived`, and a FAILED fetch would then flip `loadingArchived` back to false, re-run
   * the effect, and retry forever while the tab stayed open. A ref takes the guard out of the
   * dependency graph entirely — one attempt per switcher session, and reopening retries.
   */
  const archivedFetchedRef = useRef(false)
  // ─── Chat search (ENG-120, U11) ───
  // The field lives at the top of the switcher, above U8's tabs. While the query is empty the panel
  // shows the conversation list; typing swaps that list for ranked results in the SAME slot.
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<ChatSearchResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  /**
   * A failed search must not render as "No matches in this workspace." — the THIRD instance of this
   * class in this file. The conversation list got `listError` (#444) and the archived list got
   * `archivedError` (#445) for exactly this reason; search shipped without it, which would have
   * silently hidden the deploy-order cascade this feature's own migration warns about ("every search
   * 500s until the migration is applied") behind a friendly empty state.
   */
  const [searchError, setSearchError] = useState(false)
  /** Bumped by the search Retry control — re-fires the debounced effect for the unchanged query. */
  const [searchNonce, setSearchNonce] = useState(0)
  /**
   * Set when a selected result's message is NOT among the messages the route returned (it caps at
   * the last 200). Rendering an honest note beats a `scrollIntoView` that silently no-ops, which is
   * what a naive jump does and reads as a broken feature (KTD5).
   */
  const [jumpNote, setJumpNote] = useState<string | null>(null)
  /**
   * Jump armed by a search selection, consumed once its conversation's messages have rendered.
   *
   * Carries the CONVERSATION id, not just the message id: the arm outlives its own switch (New Chat,
   * or clicking a different chat, while the search-triggered fetch is still in flight), and a bare
   * message id would then be consumed against whatever conversation is on screen — painting the
   * "older than loaded" note in a fresh or unrelated chat. The effect drops any arm whose `convId`
   * is not the open conversation.
   */
  const [pendingJump, setPendingJump] = useState<{ convId: string; messageId: string } | null>(null)
  /** Fade timer for the jump highlight — a ref, not the effect's cleanup (see the jump effect). */
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  /**
   * Conversation ids with an archive/restore request in flight — disables just those rows' controls.
   * A SET, not one scalar id: archiving two rows in quick succession had the second click's state
   * write clobber the first row's busy flag while its request was still going, re-enabling a control
   * mid-flight and inviting the duplicate click.
   */
  const [archivingIds, setArchivingIds] = useState<Set<string>>(() => new Set())
  const markArchiving = useCallback((id: string, busy: boolean) => {
    setArchivingIds((prev) => {
      const next = new Set(prev)
      if (busy) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  /** Failed `?archived=1` fetch — same reasoning as `listError`, for the other tab. */
  const [archivedError, setArchivedError] = useState(false)
  /**
   * Ordering guard for the archived list, mirroring `switchGenerationRef`. Closing the switcher
   * re-arms `archivedFetchedRef` without cancelling an in-flight fetch, so reopening fires a second
   * one; without this, out-of-order responses can overwrite a fresh list with a stale one (e.g. one
   * that still contains a chat just restored).
   */
  const archivedGenerationRef = useRef(0)
  /**
   * The live conversation id, for async callbacks that must not read a stale closure. `handleArchive`
   * decides the R18 reset AFTER its request resolves; reading the captured `conversationId` there
   * meant archiving the open chat, then switching to another one before the response landed, still
   * reset the panel — wiping a chat the operator had already moved to (and, via R18 → R1, its
   * content detail).
   */
  const conversationIdRef = useRef<string | null>(null)
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  // Monotonic switch counter — a message fetch only writes state if it is still the newest switch
  // (bumped by switchConversation and handleNewChat).
  const switchGenerationRef = useRef(0)
  // toolCallIds of in-flight content-producing tools, so we can post a clear completion note on success.
  const contentToolIdsRef = useRef<Set<string>>(new Set())
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const attachInputRef = useRef<HTMLInputElement>(null)

  // Share the open conversation with the workspace so the Chat+Feed panel scopes to this session.
  // Also mirror it into a ref for async callbacks (see `conversationIdRef`).
  useEffect(() => {
    conversationIdRef.current = conversationId
    setActiveConversationId(conversationId)
  }, [conversationId, setActiveConversationId])

  // Auto-scroll only when new messages are added (not on content updates)
  const prevMessageCountRef = useRef(0)
  useEffect(() => {
    if (messages.length > prevMessageCountRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMessageCountRef.current = messages.length
  }, [messages])

  // Cleanup AbortController on unmount
  useEffect(() => {
    return () => { abortRef.current?.abort() }
  }, [])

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

  // ENG-118 — entering a workspace lands in a FRESH, EMPTY chat. This effect loads the conversation
  // LIST for the switcher and stops there; it deliberately does not select `conversations[0]` and
  // pull its messages, which used to drop the operator mid-thread into whatever chat happened to be
  // most recent. Prior chats stay one switcher-click away (`switchConversation`), which is also what
  // archive (U8) and search (U11) select into.
  //
  // No row is minted here: the `agent_conversations` row is still created by the chat route on the
  // first send (R8), so an entry that never sends leaves no trace.
  useEffect(() => {
    let cancelled = false

    async function loadConversationList() {
      try {
        const listRes = await fetch(`/api/agent/${workspace.id}/conversations?limit=20`)
        if (!listRes.ok) throw new Error('Failed to fetch conversations')
        const listData: { conversations: ConversationSummary[] } = await listRes.json()

        if (cancelled) return
        setConversations(listData.conversations)
        setListError(false)
      } catch (err) {
        console.error('Error loading chat history:', err)
        if (!cancelled) setListError(true)
      } finally {
        if (!cancelled) setLoadingList(false)
      }
    }

    loadConversationList()
    return () => { cancelled = true }
  }, [workspace.id])

  // Fetch conversations list (for dropdown refresh)
  const refreshConversations = useCallback(async () => {
    try {
      const res = await fetch(`/api/agent/${workspace.id}/conversations?limit=20`)
      if (!res.ok) throw new Error('Failed to fetch conversations')
      const data: { conversations: ConversationSummary[] } = await res.json()
      setConversations(data.conversations)
      setListError(false)
    } catch {
      // Still best effort for the post-turn refresh — the switcher only surfaces this when it has
      // NOTHING to show (see the render branches), so a transient failure over an already-loaded
      // list stays invisible instead of replacing good rows with an error.
      setListError(true)
    }
  }, [workspace.id])

  /** Switcher retry after a failed list load — re-runs the fetch with the quiet loading state. */
  const retryLoadList = useCallback(async () => {
    setLoadingList(true)
    try {
      await refreshConversations()
    } finally {
      setLoadingList(false)
    }
  }, [refreshConversations])

  // Switch to a different conversation
  const switchConversation = useCallback(async (conv: ConversationSummary) => {
    // Generation guard, same shape as ContentFeed's `fetchGeneration`. Without it a message fetch
    // that lands AFTER the operator moved on writes the wrong conversation's history into the panel:
    // switch A→B fast enough and A's slower response overwrites B's, and New Chat mid-switch leaves
    // the spinner up and then paints the old chat's messages into what is supposed to be an empty
    // one. That is the same stale-state class as ENG-121, so it must not survive in this file.
    const gen = ++switchGenerationRef.current
    // Abort a streaming turn, same as handleNewChat. Without it the abandoned SSE reader keeps
    // writing into the chat we are switching TO, and the end-of-turn reconcile — keyed to the OLD
    // conversation's captured streamConversationId — repopulates it with that chat's history. #445
    // closed this for the New Chat / archive paths; a switcher row and a search hit are two more
    // entry points into the same hole.
    abortRef.current?.abort()
    setDropdownOpen(false)
    setConversationId(conv.id)
    setConversationTitle(conv.title)
    setCanReply(conv.canReply ?? true)
    setLoadedArchived(Boolean(conv.archived_at))
    setMessages([]) // Clear while loading
    setLoadingMessages(true)
    setJumpNote(null) // a note about the PREVIOUS chat's history must not follow you into this one
    // Staged (unsent) attachments belong to the chat you staged them in — never let them ride into a
    // different conversation on switch.
    setAttachments((prev) => {
      prev.forEach(revokeBlobPreview)
      return []
    })

    try {
      const res = await fetch(
        `/api/agent/${workspace.id}/conversations/${conv.id}/messages`
      )
      if (!res.ok) throw new Error('Failed to fetch messages')
      const data = await res.json()

      if (gen !== switchGenerationRef.current) return
      setMessages((data.messages || []).map(mapDbMessage))
    } catch (err) {
      console.error('Error loading conversation:', err)
      if (gen !== switchGenerationRef.current) return
      // Disarm any jump for this switch. The messages never loaded, so the target is absent for a
      // reason that has nothing to do with the 200-message window — leaving it armed would stack a
      // false "that match is older than the messages loaded" note on top of the honest load error.
      setPendingJump(null)
      // Say so. `conversationId` already points at this real conversation and `canReply` already
      // allows typing, so falling through to the fresh-chat welcome state would tell the operator
      // the chat is empty while a send silently appends to history they cannot see.
      setMessages([
        {
          id: `err-load-${conv.id}`,
          role: 'system',
          messageType: 'error',
          content: 'Could not load this chat’s messages. Reopen it from the switcher to retry.',
        },
      ])
    } finally {
      if (gen === switchGenerationRef.current) setLoadingMessages(false)
    }
  }, [workspace.id])

  // Start a new chat
  const handleNewChat = useCallback(() => {
    // Invalidate any in-flight switch (see switchConversation) so its response cannot land in — and
    // its `finally` cannot un-spin — the fresh chat we are opening here.
    switchGenerationRef.current++
    // Abort a streaming turn as well. Without this the abandoned SSE reader keeps calling
    // setMessages into the "fresh" chat, and the end-of-turn reconcile fetch — keyed to the OLD
    // conversation's captured streamConversationId — repopulates it with that chat's history. Most
    // visible on the archive path (R18 archives the chat you are in mid-stream), but the New Chat
    // button had the same hole. handleSend's catch already swallows AbortError silently.
    abortRef.current?.abort()
    setConversationId(null)
    setConversationTitle(null)
    setCanReply(true) // a fresh chat is always yours to type in
    setLoadedArchived(false)
    setMessages([])
    setJumpNote(null)
    setPendingJump(null)
    setLoadingMessages(false)
    setAttachments((prev) => {
      prev.forEach(revokeBlobPreview)
      return []
    })
    setDropdownOpen(false)
    inputRef.current?.focus()
  }, [])

  /** The Archived tab's list. Fetched lazily on first view, and re-fetched after either action. */
  const refreshArchived = useCallback(async () => {
    const gen = ++archivedGenerationRef.current
    setLoadingArchived(true)
    try {
      const res = await fetch(`/api/agent/${workspace.id}/conversations?limit=50&archived=1`)
      if (!res.ok) throw new Error(String(res.status))
      const data: { conversations: ConversationSummary[] } = await res.json()
      if (gen !== archivedGenerationRef.current) return
      setArchivedConversations(data.conversations)
      setArchivedError(false)
    } catch {
      // NOT best-effort-silent: an empty `archivedConversations` renders as "No archived chats.",
      // which is indistinguishable from a genuinely empty archive and would tell the operator their
      // retired chats are gone. Same reasoning as `listError` on the active tab.
      if (gen === archivedGenerationRef.current) setArchivedError(true)
    } finally {
      if (gen === archivedGenerationRef.current) setLoadingArchived(false)
    }
  }, [workspace.id])

  // Lazy first load of the Archived tab — most sessions never open it, and it is a second query
  // against the same table. Re-armed whenever the switcher closes, so a transient failure is
  // retried on the next open rather than leaving the tab permanently empty.
  useEffect(() => {
    if (!dropdownOpen) {
      archivedFetchedRef.current = false
      return
    }
    if (switcherTab !== 'archived' || archivedFetchedRef.current) return
    archivedFetchedRef.current = true
    refreshArchived()
  }, [dropdownOpen, switcherTab, refreshArchived])

  /**
   * Retire a chat (ENG-119). Pessimistic: the server decides first, then the lists move — a failed
   * request must leave BOTH lists exactly as they were rather than optimistically hiding a chat that
   * is still active.
   */
  const handleArchive = useCallback(
    async (conv: ConversationSummary) => {
      markArchiving(conv.id, true)
      try {
        const res = await fetch(
          `/api/agent/${workspace.id}/conversations/${conv.id}/archive`,
          { method: 'POST' },
        )
        if (!res.ok) throw new Error(String(res.status))

        setConversations((prev) => prev.filter((c) => c.id !== conv.id))
        // R18 → R1: archiving the chat you are IN resets the panel to a fresh empty chat, and because
        // handleNewChat sets conversationId = null — which flows through activeConversationId to
        // ContentFeed — it also drives U1's reset, clearing an open piece in the right-hand panel.
        // That reuse is the whole reason the locked decision chose "reset to a fresh chat"; do not
        // replace this with a bespoke reset that skips the context, or the right panel goes stale.
        //
        // Read through the REF, not the captured `conversationId`: this line runs after an await, and
        // the operator may have switched chats in the meantime. The closure would then reset a chat
        // they had already moved to.
        if (conversationIdRef.current === conv.id) handleNewChat()
        // Only if the operator has actually looked at the Archived tab — no point fetching a list
        // nobody is looking at.
        if (archivedFetchedRef.current) refreshArchived()
        toast.success('Chat archived')
      } catch {
        toast.error('Could not archive that chat')
      } finally {
        markArchiving(conv.id, false)
      }
    },
    [workspace.id, handleNewChat, refreshArchived, markArchiving],
  )

  // Debounced search over the workspace's chats (ENG-120). Fires only while the switcher is open —
  // there is nowhere to render results otherwise. An empty query clears the results and issues NO
  // request, which is what restores U8's Active/Archived list in the same slot.
  useEffect(() => {
    const q = searchQuery.trim()
    if (!dropdownOpen || !q) {
      setSearchResults(null)
      setSearchError(false)
      setSearching(false)
      return
    }
    let cancelled = false
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/agent/${workspace.id}/search?q=${encodeURIComponent(q)}`,
        )
        if (!res.ok) throw new Error(String(res.status))
        const data: { results: ChatSearchResult[] } = await res.json()
        if (!cancelled) {
          setSearchResults(data.results ?? [])
          setSearchError(false)
        }
      } catch {
        // NOT `setSearchResults([])` — that is indistinguishable from a genuine no-match.
        if (!cancelled) {
          setSearchResults([])
          setSearchError(true)
        }
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [searchQuery, dropdownOpen, workspace.id, searchNonce])

  /**
   * Open the chat a search result lives in, then try to reach the matched message (R23).
   *
   * Three outcomes, and the third is the one that matters:
   *   - no message id → a TITLE match (KTD8). The chat IS the result; open it, jump to nothing, and
   *     say nothing — there is no missing message to explain.
   *   - the message is in the DOM → scroll to it and flash a highlight.
   *   - the message is NOT in the DOM → it is older than the last 200 the messages route returns.
   *     Say so. A bare `scrollIntoView` on a missing element is a silent no-op, which reads to the
   *     operator as "search is broken" rather than "that match is further back".
   */
  const handleSelectResult = useCallback(
    async (result: ChatSearchResult) => {
      setJumpNote(null)
      setDropdownOpen(false)
      // The reply gate for the target chat, when we already know it from a loaded list. Falling back
      // to replyable matches the dropdown's existing treatment of a list that carries no flag; the
      // chat route enforces R13 server-side regardless, so this only affects whether the composer
      // looks available.
      const known =
        conversations.find((c) => c.id === result.conversationId) ??
        archivedConversations.find((c) => c.id === result.conversationId)
      // Arm the jump BEFORE switching: the scroll cannot happen here. `switchConversation` resolves
      // as soon as `setMessages` is CALLED — React has not committed the new messages to the DOM
      // yet, so a querySelector at this point searches the previous (just-cleared) list and always
      // misses. The effect below runs after the commit, which is the only moment the target exists.
      // Set UNCONDITIONALLY: a title-only hit (null messageId, KTD8) must CLEAR any arm left over
      // from a previous selection, or its note would surface on a chat whose match was the title.
      setPendingJump(
        result.messageId
          ? { convId: result.conversationId, messageId: result.messageId }
          : null,
      )
      await switchConversation({
        id: result.conversationId,
        title: result.title,
        created_at: result.createdAt,
        canReply: known?.canReply ?? true,
        owner: known?.owner ?? null,
        archived_at: known?.archived_at ?? (result.archived ? result.createdAt : null),
      })
    },
    [conversations, archivedConversations, switchConversation],
  )

  // The jump itself (R23), after the switched conversation's messages have rendered.
  //
  // Declared AFTER the auto-scroll-to-bottom effect on purpose: both fire on the same commit when a
  // switched conversation's messages land, effects run in declaration order, and the later scroll is
  // the one that sticks. Move this above it and every jump silently ends at the bottom of the chat.
  useEffect(() => {
    if (!pendingJump || loadingMessages) return
    // The arm belongs to a conversation the operator has since left (New Chat, or another chat while
    // the switch was in flight). Drop it silently — consuming it here is what painted the "older
    // than loaded" note into an unrelated chat.
    if (pendingJump.convId !== conversationId) {
      setPendingJump(null)
      return
    }
    setPendingJump(null)
    const el = messagesContainerRef.current?.querySelector(
      `[data-message-id="${CSS.escape(pendingJump.messageId)}"]`,
    )
    if (!el) {
      // Older than the last 200 the messages route returns (KTD5). Say so — a scrollIntoView on a
      // missing element is a silent no-op, which reads as "search is broken" rather than
      // "that match is further back".
      setJumpNote('That match is older than the messages loaded in this chat.')
      return
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('ring-2', 'ring-primary/50')
    // The fade timer lives in a REF, not this effect's cleanup. `setPendingJump(null)` above changes
    // dep[0], so React tears this effect down on the very next commit and a cleanup-held timer was
    // cleared within a frame — the ring was applied and then never removed. The ref also lets a
    // second jump cancel the first one's pending fade instead of leaving two timers racing.
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => {
      el.classList.remove('ring-2', 'ring-primary/50')
      highlightTimerRef.current = null
    }, 2000)
  }, [pendingJump, conversationId, loadingMessages, messages])

  /** Put an archived chat back in the active list. */
  const handleUnarchive = useCallback(
    async (conv: ConversationSummary) => {
      markArchiving(conv.id, true)
      try {
        const res = await fetch(
          `/api/agent/${workspace.id}/conversations/${conv.id}/unarchive`,
          { method: 'POST' },
        )
        if (!res.ok) throw new Error(String(res.status))

        setArchivedConversations((prev) => prev.filter((c) => c.id !== conv.id))
        await refreshConversations()
        // Open it and show the Active tab. The active list is only the 20 newest by `created_at`, so
        // a chat restored after a while can land outside that page — leaving the operator with a
        // "Chat restored" toast and no restored chat anywhere in the switcher. Opening it makes the
        // action's result visible regardless of where it falls in the list.
        setSwitcherTab('active')
        await switchConversation({ ...conv, archived_at: null, archivedBy: null })
        toast.success('Chat restored')
      } catch {
        toast.error('Could not restore that chat')
      } finally {
        markArchiving(conv.id, false)
      }
    },
    [workspace.id, refreshConversations, switchConversation, markArchiving],
  )

  // U4: attach images (picker / paste / drop). Each file uploads immediately via the Server
  // Action (large files must not hit the 4.5MB API-route cap); the chip shows a local preview
  // while in flight and is removed with a toast on rejection (size/type/magic-byte rules are
  // enforced server-side — the client pre-checks only to fail fast).
  const addFiles = useCallback(
    async (files: FileList | File[] | null) => {
      const list = files ? Array.from(files) : []
      if (list.length === 0) return
      if (attachments.length >= MAX_CHAT_ATTACHMENTS_PER_TURN) {
        toast.error(`Up to ${MAX_CHAT_ATTACHMENTS_PER_TURN} images per message`)
        return
      }
      let room = MAX_CHAT_ATTACHMENTS_PER_TURN - attachments.length
      for (const file of list) {
        if (room <= 0) {
          toast.error(`Only ${MAX_CHAT_ATTACHMENTS_PER_TURN} images per message — the rest were skipped`)
          break
        }
        if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) {
          toast.error(`"${file.name}" isn't a supported image — use PNG, JPEG, WebP, or GIF`)
          continue
        }
        if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
          toast.error(`"${file.name}" is over 10MB`)
          continue
        }
        room--
        const id = crypto.randomUUID()
        const previewUrl = URL.createObjectURL(file)
        setAttachments((prev) => [...prev, { id, name: file.name, previewUrl, uploading: true }])
        // Only revoke the blob preview once a signed URL has actually replaced it — an empty
        // signedUrl keeps the blob, and a removed chip is the only other exit.
        let replaced = false
        try {
          const form = new FormData()
          form.append('file', file)
          const result = await uploadChatAttachment(workspace.id, form)
          if (result.ok) {
            replaced = Boolean(result.signedUrl)
            setAttachments((prev) =>
              prev.map((a) =>
                a.id === id
                  ? { ...a, uploading: false, path: result.path, previewUrl: result.signedUrl || a.previewUrl }
                  : a,
              ),
            )
          } else {
            toast.error(result.error)
            setAttachments((prev) => prev.filter((a) => a.id !== id))
            replaced = true
          }
        } catch {
          toast.error(`Could not upload "${file.name}"`)
          setAttachments((prev) => prev.filter((a) => a.id !== id))
          replaced = true
        } finally {
          if (replaced) URL.revokeObjectURL(previewUrl)
        }
      }
    },
    [attachments.length, workspace.id],
  )

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id)
      if (target) revokeBlobPreview(target)
      return prev.filter((a) => a.id !== id)
    })
  }, [])

  // U5: promote a sent attachment into the durable brand kit. Server-side content-hash dedupe
  // turns a repeat click into "already in the brand kit", never a duplicate row.
  const handlePromoteAttachment = useCallback(
    async (path: string) => {
      try {
        const res = await fetch(`/api/w/${workspace.id}/brand-kit/assets/promote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.alreadyInBrandKit) {
          toast('Already in the brand kit')
        } else if (res.ok) {
          toast.success('Saved to the brand kit — it will steer future visuals')
        } else {
          toast.error(data.error || 'Could not save to the brand kit')
        }
      } catch {
        toast.error('Could not save to the brand kit')
      }
    },
    [workspace.id],
  )

  const handleSend = useCallback(async () => {
    const text = input.trim()
    const ready = attachments.filter((a) => a.path && !a.uploading)
    // Attachment-only send is legal (R11): "make it like THIS" needs no words. But never send
    // while an upload is in flight — its path doesn't exist yet, and a half-carried message is
    // worse than a blocked click.
    if ((!text && ready.length === 0) || streaming || !canReply) return
    if (attachments.some((a) => a.uploading)) return

    setInput('')
    setAttachments([])
    setStreaming(true)

    // Add user message to local state. The optimistic bubble carries the viewer's own name; the
    // `done` reconcile later replaces it with the authoritative persisted senderName.
    const userMsg: ChatMessageData = {
      id: `user-${crypto.randomUUID()}`,
      role: 'user',
      messageType: 'text',
      content: text,
      senderName: viewerName ?? null,
      ...(ready.length > 0
        ? { metadata: { attachments: ready.map((a) => ({ path: a.path, name: a.name, url: a.previewUrl })) } }
        : {}),
    }
    setMessages((prev) => [...prev, userMsg])

    // Start SSE stream
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch(`/api/agent/${workspace.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          conversation_id: conversationId,
          ...(ready.length > 0
            ? { attachments: ready.map((a) => ({ path: a.path, name: a.name })) }
            : {}),
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' }))
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${crypto.randomUUID()}`,
            role: 'system',
            messageType: 'error',
            content: err.error || 'Failed to connect to agent',
          },
        ])
        setStreaming(false)
        return
      }

      const reader = res.body?.getReader()
      if (!reader) {
        setStreaming(false)
        return
      }

      const decoder = new TextDecoder()
      let buffer = ''
      let currentAgentText = ''
      let currentAgentMsgId = `agent-${crypto.randomUUID()}`
      let textDeltaPending = false
      // The conversation this turn belongs to — may be MINTED by the first status event for a new
      // chat, so we track it locally (state is async) to reconcile against the DB on `done`.
      let streamConversationId: string | null = conversationId

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || '' // Keep incomplete line in buffer

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const jsonStr = line.slice(6).trim()
          if (!jsonStr) continue

          let event: AgentSSEEvent
          try {
            event = JSON.parse(jsonStr)
          } catch {
            continue
          }

          switch (event.type) {
            case 'text_delta':
              currentAgentText += event.content
              // RAF-batch text delta updates to avoid per-chunk re-renders
              if (!textDeltaPending) {
                textDeltaPending = true
                requestAnimationFrame(() => {
                  textDeltaPending = false
                  const textSnapshot = currentAgentText
                  const msgId = currentAgentMsgId
                  setMessages((prevRaw) => {
                    // U8: clear the trailing "Thinking…" status the moment tokens start streaming.
                    const prev = stripTrailingStatus(prevRaw)
                    const idx = prev.findIndex((m) => m.id === msgId)
                    if (idx >= 0) {
                      const updated = [...prev]
                      updated[idx] = { ...updated[idx], content: textSnapshot }
                      return updated
                    }
                    return [
                      ...prev,
                      {
                        id: msgId,
                        role: 'agent' as const,
                        messageType: 'text' as const,
                        content: textSnapshot,
                      },
                    ]
                  })
                })
              }
              break

            case 'status': {
              // Try to extract conversationId from initial status
              try {
                const meta = JSON.parse(event.message)
                if (meta.conversationId) {
                  streamConversationId = meta.conversationId
                  setConversationId(meta.conversationId)
                  // R5 — this is the first moment a fresh chat's minted id is known, so re-key the
                  // pending generation onto it. Safe to assign unconditionally: a panel runs one
                  // stream at a time (`handleSend` returns early while `streaming`), so the only
                  // thing this can overwrite is an unattributed (null-keyed) pending — e.g. one
                  // adopted at mount by useInFlightRunWatcher — which belongs here anyway.
                  setPendingGenerationConversationId(meta.conversationId)
                  break
                }
              } catch {
                // Not JSON — show as status message
              }

              setMessages((prev) => [
                ...prev,
                {
                  id: `status-${crypto.randomUUID()}`,
                  role: 'system',
                  messageType: 'status',
                  content: event.message,
                },
              ])
              break
            }

            case 'tool_call_start':
              // A tool call ends the current assistant turn — start a FRESH bubble for whatever
              // text comes after it, so a multi-step reply (e.g. "let me research…" → tool → the
              // answer) renders as distinct messages instead of concatenating into one bubble.
              currentAgentText = ''
              currentAgentMsgId = `agent-${crypto.randomUUID()}`
              // Show a "generating…" placeholder in the feed the moment a content-producing tool starts
              // — keyed to THIS conversation (R5) so it can't paint into another chat's feed. For a
              // send from a fresh chat the id is null until the first `status` event mints the row,
              // which the case below re-keys.
              if (CONTENT_PRODUCING_TOOLS.has(event.toolName)) {
                setPendingGeneration(true)
                setPendingGenerationConversationId(streamConversationId)
                contentToolIdsRef.current.add(event.toolCallId)
              }
              // U8: a tool call is real output starting — clear the trailing "Thinking…" status too.
              setMessages((prev) => [
                ...stripTrailingStatus(prev),
                {
                  id: `tool-${event.toolCallId}`,
                  role: 'agent',
                  messageType: 'tool_call',
                  content: `Calling ${event.toolName}`,
                  metadata: { toolName: event.toolName, toolCallId: event.toolCallId },
                },
              ])
              break

            case 'tool_call_result': {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === `tool-${event.toolCallId}`
                    ? {
                        ...m,
                        content: `${m.metadata?.toolName}: ${event.success ? 'Done' : 'Failed'}`,
                        metadata: { ...m.metadata, result: event.result, success: event.success, done: true },
                      }
                    : m
                )
              )
              // A content-producing tool just finished — post a clear, unmistakable completion note so
              // the operator knows generation is DONE (not still running) and where to look.
              if (contentToolIdsRef.current.has(event.toolCallId)) {
                contentToolIdsRef.current.delete(event.toolCallId)
                setPendingGeneration(false)
                // Hygiene only — the boolean is what gates the placeholder, but leaving a stale id
                // behind makes the next reader think a generation is still attributed somewhere.
                setPendingGenerationConversationId(null)
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `done-${event.toolCallId}`,
                    role: 'agent',
                    messageType: 'text',
                    content: event.success
                      ? '✅ Content ready — it’s in the feed on the right. Click it to review.'
                      : '⚠️ That content didn’t generate. You can ask me to try again.',
                  },
                ])
              }
              break
            }

            case 'error':
              setMessages((prev) => [
                ...prev,
                {
                  id: `err-${crypto.randomUUID()}`,
                  role: 'system',
                  messageType: 'error',
                  content: event.message,
                },
              ])
              break

            case 'conversation_title':
              setConversationTitle(event.title)
              break

            case 'done':
              // Reset for next message
              currentAgentText = ''
              currentAgentMsgId = `agent-${crypto.randomUUID()}`
              // Refresh conversation list (new conversation may have been created)
              refreshConversations()
              // The turn is done — refetch the feed so any content the agent produced appears
              // without a page refresh, and clear the "generating…" placeholder.
              setPendingGeneration(false)
              setPendingGenerationConversationId(null)
              bumpFeedRefresh()
              // Reconcile against the persisted messages. The agent loop writes every message
              // (user/agent/tool_call) to the DB before `done`; re-reading them replaces the
              // transient streamed bubbles with the authoritative set — so even if a mid-stream
              // event was buffered or dropped, the reply is guaranteed to appear WITHOUT a manual
              // page refresh (this is the structural fix for "only shows up after refresh").
              if (streamConversationId) {
                const convId = streamConversationId
                fetch(`/api/agent/${workspace.id}/conversations/${convId}/messages`)
                  .then((r) => (r.ok ? r.json() : null))
                  .then((data) => {
                    // U7: merge by DB id (preserve the client-only "Content ready" note, drop
                    // transients) instead of a wholesale swap — kills the flicker and the lost note.
                    if (data?.messages) {
                      const dbMsgs = data.messages.map(mapDbMessage)
                      setMessages((prev) => reconcileMessages(prev, dbMsgs))
                    }
                  })
                  .catch(() => { /* keep the streamed messages on a failed reconcile */ })
              }
              break
          }
        }
      }
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${crypto.randomUUID()}`,
            role: 'system',
            messageType: 'error',
            content: 'Connection to agent lost. Please try again.',
          },
        ])
      }
    } finally {
      setStreaming(false)
      setPendingGeneration(false) // never leave a stuck "generating…" placeholder on error/abort
      setPendingGenerationConversationId(null)
      contentToolIdsRef.current.clear()
      abortRef.current = null
    }
  }, [input, attachments, streaming, canReply, viewerName, workspace.id, conversationId, refreshConversations, setPendingGeneration, setPendingGenerationConversationId, bumpFeedRefresh])

  const handleStop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div
      className="w-full h-full bg-card border-r border-black/10 flex flex-col"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault() // stop the browser navigating to a file dropped ANYWHERE in the panel
        if (canReply && !streaming) setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault() // ALWAYS swallow a file drop so a stray drop never replaces the app tab
        setDragOver(false)
        if (canReply && !streaming) addFiles(e.dataTransfer.files)
      }}
    >
      {/* Header with conversation dropdown */}
      <div className="px-4 py-3 border-b border-black/10 flex items-center justify-between flex-shrink-0 gap-2">
        <div className="relative flex-1 min-w-0" ref={dropdownRef}>
          <button
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="flex items-center gap-1.5 text-left w-full min-w-0 hover:bg-muted/50 rounded-lg px-2 py-1 -mx-2 transition-colors"
          >
            <Bot className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
            <span className="font-display text-sm font-semibold truncate">
              {conversationTitle || `${workspace.name} Agent`}
            </span>
            <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
            <span className="bg-teal-600/10 text-teal-600 text-[10px] font-semibold px-1.5 py-0.5 rounded flex-shrink-0">
              {streaming ? 'Working...' : 'Online'}
            </span>
          </button>

          {/* ─── Chat switcher (KTD9) ───
              The single surface for session management: Active/Archived tabs over the conversation
              list, with a per-row archive control. The chat HEADER is deliberately left alone — see
              the switcher state block above for why. */}
          {dropdownOpen && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-card border rounded-lg shadow-lg z-50 max-h-[340px] overflow-y-auto">
              {/* Search over every chat in the workspace — everyone's, archived included (R21). */}
              <div className="flex items-center gap-2 border-b border-black/10 px-3 py-2">
                <Search className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search chats…"
                  aria-label="Search chats"
                  className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                />
                {searching && <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-muted-foreground" />}
              </div>

              {searchResults !== null ? (
                /* Results occupy the SAME slot as the conversation list and share its row styling, so
                   typing reads as filtering the list rather than opening a different panel. */
                searchError && searchResults.length === 0 ? (
                  /* Mirrors listError / archivedError below: a failed request must never render as
                     "No matches", which reads as "nothing was said about this" — the one answer the
                     operator will believe and act on. */
                  <SwitcherNote>
                    Couldn’t search your chats.{' '}
                    <button
                      onClick={() => setSearchNonce((n) => n + 1)}
                      className="text-primary underline underline-offset-2 hover:no-underline"
                    >
                      Retry
                    </button>
                  </SwitcherNote>
                ) : searchResults.length === 0 ? (
                  <SwitcherNote>{searching ? 'Searching…' : 'No matches in this workspace.'}</SwitcherNote>
                ) : (
                  <div className="p-1.5">
                    {searchResults.map((r, i) => (
                      <SearchResultRow
                        key={`${r.conversationId}-${r.messageId ?? 'title'}-${i}`}
                        result={r}
                        onSelect={handleSelectResult}
                      />
                    ))}
                  </div>
                )
              ) : (
                <>
                <div className="flex border-b border-black/10 text-[11px] font-medium">
                  {(['active', 'archived'] as const).map((tab) => (
                    <button
                      key={tab}
                      onClick={() => setSwitcherTab(tab)}
                      className={`flex-1 px-3 py-2 capitalize transition-colors ${
                        switcherTab === tab
                          ? 'text-primary border-b-2 border-primary -mb-px'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>

                {switcherTab === 'active' ? (
                  /* The switcher carries its own quiet loading state (ENG-118) — the message area no
                     longer waits on this fetch, so a slow list must say so HERE rather than as a
                     full-panel spinner over an empty chat. */
                  loadingList && conversations.length === 0 ? (
                    <SwitcherNote>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Loading chats…
                    </SwitcherNote>
                  ) : listError && conversations.length === 0 ? (
                    /* Only when there is NOTHING to show: a fetch failure must never render as
                       "No previous chats yet.", which reads as "your history is gone". */
                    <SwitcherNote>
                      Couldn’t load your chats.{' '}
                      <button
                        onClick={retryLoadList}
                        className="text-primary underline underline-offset-2 hover:no-underline"
                      >
                        Retry
                      </button>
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
                  <SwitcherNote>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading archived chats…
                  </SwitcherNote>
                ) : archivedError && archivedConversations.length === 0 ? (
                  /* Mirrors the active tab: a failed fetch must not claim "No archived chats.", which
                     would read as "the chats you retired are gone". */
                  <SwitcherNote>
                    Couldn’t load your archived chats.{' '}
                    <button
                      onClick={refreshArchived}
                      className="text-primary underline underline-offset-2 hover:no-underline"
                    >
                      Retry
                    </button>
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
            </div>
          )}
        </div>

        {/* New Chat button (always visible) */}
        <button
          onClick={handleNewChat}
          className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-muted/50 transition-colors flex-shrink-0"
          title="New Chat"
        >
          <Plus className="h-4 w-4 text-muted-foreground" />
        </button>
      </div>

      {/* Messages */}
      <div ref={messagesContainerRef} className="flex-1 overflow-y-auto px-5 py-4 bg-background space-y-3">
        {/* R23 — the honest-failure case. The messages route caps at the last 200, so a search hit
            older than that is not in the DOM and cannot be scrolled to. Saying so beats a silent
            no-op, which is indistinguishable from a broken feature. */}
        {jumpNote && (
          <div className="flex items-start gap-2 rounded-lg border border-black/10 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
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
          <div className="flex items-center justify-center h-full">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-[280px]">
              <div className="w-14 h-14 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4">
                <Bot className="h-7 w-7 text-white" />
              </div>
              <h4 className="font-display font-semibold text-base mb-2">
                {workspace.name} Agent
              </h4>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Try: &quot;Find trending articles about [topic] and create 3 Instagram carousels&quot;
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <ChatMessage key={msg.id} message={msg} onPromoteAttachment={handlePromoteAttachment} />
          ))
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input — drag/drop is handled at the panel root so a stray drop can't navigate the tab away */}
      <div
        className={`border-t flex-shrink-0 transition-colors ${
          dragOver ? 'border-primary/60 bg-primary/5' : 'border-black/10'
        }`}
      >
        {loadedArchived ? (
          <div className="px-4 pt-2.5 text-[11px] text-muted-foreground leading-snug">
            Archived — restore this chat from the switcher to reply.
          </div>
        ) : !canReply ? (
          <div className="px-4 pt-2.5 text-[11px] text-muted-foreground leading-snug">
            Read-only — this conversation was started by someone else. Start a new chat to reply.
          </div>
        ) : null}

        {/* U4 attachment chips — preview + per-image remove before send (R11) */}
        {attachments.length > 0 && (
          <div className="px-4 pt-2.5 flex flex-wrap gap-2">
            {attachments.map((a) => (
              <div
                key={a.id}
                className="relative h-14 w-14 rounded-lg border border-black/10 overflow-hidden bg-muted group"
                title={a.name}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.previewUrl} alt={a.name} className="h-full w-full object-cover" />
                {a.uploading && (
                  <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeAttachment(a.id)}
                  className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="px-4 py-3 flex items-end gap-2">
          <input
            ref={attachInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              addFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => attachInputRef.current?.click()}
            disabled={streaming || !canReply || attachments.length >= MAX_CHAT_ATTACHMENTS_PER_TURN}
            className="w-9 h-9 rounded-full border border-black/10 flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-foreground/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
            title={`Attach an image (up to ${MAX_CHAT_ATTACHMENTS_PER_TURN})`}
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={(e) => {
              if (e.clipboardData.files.length > 0) {
                e.preventDefault()
                addFiles(e.clipboardData.files)
              }
            }}
            placeholder={
              loadedArchived
                ? 'Archived — restore this chat to reply'
                : canReply
                  ? `Message ${workspace.name} agent...`
                  : 'Read-only — start a new chat to reply'
            }
            className="flex-1 border border-black/10 rounded-2xl px-4 py-2.5 text-[13px] font-sans outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all resize-none max-h-32 disabled:bg-muted/40 disabled:cursor-not-allowed"
            rows={1}
            // `loadingMessages` too: a send while a switch's message fetch is still in flight loses
            // the sent bubble outright, because that fetch's landing `setMessages` REPLACES the list.
            // Blocking the composer for the length of one fetch is the cheap correct fix — bumping
            // the switch generation from `handleSend` instead would make the switch's `finally` skip
            // `setLoadingMessages(false)` and strand the spinner permanently.
            disabled={streaming || !canReply || loadingMessages || loadedArchived}
          />
          {streaming ? (
            <button
              onClick={handleStop}
              className="w-9 h-9 rounded-full bg-muted-foreground text-white flex items-center justify-center hover:bg-foreground transition-colors flex-shrink-0"
              title="Stop"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              onClick={handleSend}
              title="Send"
              disabled={
                (!input.trim() && !attachments.some((a) => a.path && !a.uploading)) ||
                !canReply ||
                loadingMessages || // see the textarea — a switch fetch landing would eat the send
                loadedArchived || // archived chats are read-only (server 409s too)
                attachments.some((a) => a.uploading)
              }
              className="w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90 transition-colors flex-shrink-0"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

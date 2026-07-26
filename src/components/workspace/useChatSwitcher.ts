'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { ChatSearchResult } from '@/lib/agent/chat-search'

/**
 * The chat switcher's state (ENG-117: ENG-118 list, ENG-119 archive, ENG-120 search).
 *
 * ─── Why a hook and not a `<ChatSwitcher>` component ───
 *
 * The switcher's RENDERING is already factored out — `SwitcherNote`, `ConversationRow` and
 * `SearchResultRow` are pure components in `ChatPanel.tsx`, and the dropdown JSX that remains is
 * small and reads best next to the header it hangs off. What was actually large, and what made three
 * consecutive PRs conflict in the same file, is the STATE: three independently-fetched lists, each
 * with its own loading flag, error flag and ordering guard, plus a debounced search and two mutating
 * actions.
 *
 * Extracting the JSX instead would have moved the easy half and left the hard half behind, and would
 * have needed ~10 props — most of them functions that mutate the panel's own state. That is
 * prop-drilling a state machine, not a component boundary. Moving the state costs zero props and
 * turns what were implicit closure reads into the two declared callbacks below.
 *
 * ─── What deliberately stays in ChatPanel ───
 *
 * Everything that is about the OPEN CONVERSATION rather than the lists: `switchConversation`,
 * `handleNewChat`, the messages, the jump (`pendingJump` / `jumpNote`), and — importantly — the R18
 * decision. `handleArchive` reports "this conversation was archived" through
 * `onArchivedConversation`; the panel decides whether that was the chat it currently has open and
 * therefore whether to reset. That reset is load-bearing beyond the panel (it nulls
 * `conversationId`, which flows through `activeConversationId` into `ContentFeed` and clears an open
 * content detail — the R18 → R1 chain), so it belongs where those pieces are, not in here.
 */

export interface ConversationSummary {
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

export type SwitcherTab = 'active' | 'archived'

/** Debounce before a keystroke becomes a request. */
const SEARCH_DEBOUNCE_MS = 250
/** The active list is one page of the newest conversations; the archived view gets its own. */
const ACTIVE_LIMIT = 20
const ARCHIVED_LIMIT = 50

export function useChatSwitcher({
  workspaceId,
  dropdownOpen,
  onArchivedConversation,
  onRestoredConversation,
}: {
  workspaceId: string
  /**
   * Whether the switcher panel is open. Owned by ChatPanel, not here, because `switchConversation`
   * and `handleNewChat` close it — and those are defined before this hook runs, so the hook cannot be
   * the one that hands them the setter without a definition cycle. The two effects below read it to
   * avoid fetching for a panel nobody is looking at.
   */
  dropdownOpen: boolean
  /**
   * A conversation was successfully archived. The panel decides whether it was the open one and, if
   * so, resets itself (R18 → R1) — see the header for why that decision does not live in here.
   */
  onArchivedConversation: (conversationId: string) => void
  /** A conversation was successfully restored; the panel opens it so the action has a visible result. */
  onRestoredConversation: (conv: ConversationSummary) => void | Promise<void>
}) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  // ENG-118 — this loading state covers the switcher LIST only, never the message area. Gating the
  // message area on it (as one `loadingHistory` flag used to) flashes a spinner over an empty chat on
  // every single workspace entry.
  const [loadingList, setLoadingList] = useState(true)
  // A failed list fetch must not render as "No previous chats yet." — an empty workspace and an
  // unreachable API look identical from that copy, and the operator would reasonably conclude their
  // history is gone. Tracked separately so the switcher can say which one happened and offer a retry.
  const [listError, setListError] = useState(false)

  // ─── Chat switcher tabs (ENG-119, KTD9) ───
  // Session management lives in this one panel, not the chat header: the panel is w-[38%] (~450px of
  // header at 1280), and adding tabs + a search field up there truncates the conversation title to
  // about a dozen characters. The dropdown has the room.
  const [switcherTab, setSwitcherTab] = useState<SwitcherTab>('active')
  const [archivedConversations, setArchivedConversations] = useState<ConversationSummary[]>([])
  const [loadingArchived, setLoadingArchived] = useState(false)
  /** Failed `?archived=1` fetch — same reasoning as `listError`, for the other tab. */
  const [archivedError, setArchivedError] = useState(false)
  /**
   * Whether the archived list has been fetched during THIS switcher session. A ref, not state, on
   * purpose: as state it would have to sit in the lazy-load effect's dependency array alongside
   * `loadingArchived`, and a FAILED fetch would then flip `loadingArchived` back to false, re-run
   * the effect, and retry forever while the tab stayed open. A ref takes the guard out of the
   * dependency graph entirely — one attempt per switcher session, and reopening retries.
   */
  const archivedFetchedRef = useRef(false)
  /**
   * Ordering guard for the archived list. Closing the switcher re-arms `archivedFetchedRef` without
   * cancelling an in-flight fetch, so reopening fires a second one; without this, out-of-order
   * responses can overwrite a fresh list with a stale one (e.g. one that still contains a chat just
   * restored).
   */
  const archivedGenerationRef = useRef(0)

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

  // ─── Chat search (ENG-120, U11) ───
  // The field lives at the top of the switcher, above the tabs. While the query is empty the panel
  // shows the conversation list; typing swaps that list for ranked results in the SAME slot.
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<ChatSearchResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  /**
   * A failed search must not render as "No matches in this workspace." — this was the THIRD instance
   * of that class in this surface. The conversation list got `listError` (#444) and the archived list
   * got `archivedError` (#445) for exactly this reason; search shipped without it, which would have
   * silently hidden the deploy-order cascade its own migration warns about ("every search 500s until
   * the migration is applied") behind a friendly empty state.
   */
  const [searchError, setSearchError] = useState(false)
  /** Bumped by the search Retry control — re-fires the debounced effect for the unchanged query. */
  const [searchNonce, setSearchNonce] = useState(0)
  const retrySearch = useCallback(() => setSearchNonce((n) => n + 1), [])

  // ENG-118 — entering a workspace lands in a FRESH, EMPTY chat. This effect loads the conversation
  // LIST for the switcher and stops there; it deliberately does not select `conversations[0]` and
  // pull its messages, which used to drop the operator mid-thread into whatever chat happened to be
  // most recent. Prior chats stay one switcher-click away, which is also what archive and search
  // select into.
  //
  // No row is minted here: the `agent_conversations` row is still created by the chat route on the
  // first send (R8), so an entry that never sends leaves no trace.
  /**
   * Ordering guard for the active list — same reasoning as {@link archivedGenerationRef}. Now that
   * the list also refetches whenever the switcher opens, two fetches can genuinely overlap (open,
   * close, open), and a slow FIRST response landing after a fast second one would restore a list
   * missing the chat the operator just created.
   */
  const listGenerationRef = useRef(0)

  /** Refresh the active list — also called by the chat panel when a turn ends and may have minted a row. */
  const refreshConversations = useCallback(async () => {
    const generation = ++listGenerationRef.current
    try {
      const res = await fetch(`/api/agent/${workspaceId}/conversations?limit=${ACTIVE_LIMIT}`)
      if (!res.ok) throw new Error('Failed to fetch conversations')
      const data: { conversations: ConversationSummary[] } = await res.json()
      if (generation !== listGenerationRef.current) return
      setConversations(data.conversations)
      setListError(false)
    } catch {
      if (generation !== listGenerationRef.current) return
      // RELINQUISH the generation claim before flagging the error — the same fix `ContentFeed`'s feed
      // fetch carries. Holding it means a still-in-flight OLDER fetch's good response is discarded on
      // arrival (its generation no longer matches), while this failure's `listError` stands: the
      // switcher shows "Could not load chat history" even though a good list did come back. Stepping
      // the counter back lets the older response, which is the only one still coming, be accepted.
      if (listGenerationRef.current === generation) listGenerationRef.current = generation - 1
      // Still best effort for the post-turn refresh — the switcher only surfaces this when it has
      // NOTHING to show (see the render branches), so a transient failure over an already-loaded
      // list stays invisible instead of replacing good rows with an error.
      setListError(true)
    }
  }, [workspaceId])

  /**
   * Initial load, so the header can name the open conversation before anyone opens the switcher.
   * This is also the ONLY place `loadingList` is cleared on first paint — the switcher's empty state
   * must not read as "No previous chats yet" while the very first fetch is still in flight.
   */
  useEffect(() => {
    let cancelled = false
    void refreshConversations().finally(() => {
      if (!cancelled) setLoadingList(false)
    })
    return () => {
      cancelled = true
    }
  }, [refreshConversations])

  /**
   * Refetch whenever the switcher OPENS.
   *
   * Reported 2026-07-26: new chats did not appear in the dropdown, and older ones were missing too,
   * until the whole page was reloaded. The list loaded once at mount and again only when a turn
   * ended in THIS tab — so it was a snapshot, and anything created since (another tab, another
   * session, a chat started before this panel mounted) was invisible to it. A workspace left open
   * all day showed hours-stale history, which reads as data loss.
   *
   * The archived tab already refetched on open for exactly this reason; the active list never got
   * the same treatment. Opening a dropdown is a cheap, explicit "show me what is there now".
   */
  useEffect(() => {
    if (!dropdownOpen) return
    void refreshConversations()
  }, [dropdownOpen, refreshConversations])

  /** Switcher retry after a failed list load — re-runs the fetch with the quiet loading state. */
  const retryLoadList = useCallback(async () => {
    setLoadingList(true)
    try {
      await refreshConversations()
    } finally {
      setLoadingList(false)
    }
  }, [refreshConversations])

  /** The Archived tab's list. Fetched lazily on first view, and re-fetched after either action. */
  const refreshArchived = useCallback(async () => {
    const gen = ++archivedGenerationRef.current
    setLoadingArchived(true)
    try {
      const res = await fetch(
        `/api/agent/${workspaceId}/conversations?limit=${ARCHIVED_LIMIT}&archived=1`,
      )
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
  }, [workspaceId])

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

  // Debounced search over the workspace's chats (ENG-120). Fires only while the switcher is open —
  // there is nowhere to render results otherwise. An empty query clears the results and issues NO
  // request, which is what restores the Active/Archived list in the same slot.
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
        const res = await fetch(`/api/agent/${workspaceId}/search?q=${encodeURIComponent(q)}`)
        if (!res.ok) throw new Error(String(res.status))
        const data: { results: ChatSearchResult[] } = await res.json()
        if (!cancelled) {
          setSearchResults(data.results ?? [])
          setSearchError(false)
        }
      } catch {
        // NOT `setSearchResults([])` alone — that is indistinguishable from a genuine no-match.
        if (!cancelled) {
          setSearchResults([])
          setSearchError(true)
        }
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [searchQuery, dropdownOpen, workspaceId, searchNonce])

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
          `/api/agent/${workspaceId}/conversations/${conv.id}/archive`,
          { method: 'POST' },
        )
        if (!res.ok) throw new Error(String(res.status))

        setConversations((prev) => prev.filter((c) => c.id !== conv.id))
        // The panel decides whether this was the chat it has open, and therefore whether to reset
        // itself (R18 → R1). Deliberately not decided here — see this file's header.
        onArchivedConversation(conv.id)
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
    [workspaceId, onArchivedConversation, refreshArchived, markArchiving],
  )

  /** Put an archived chat back in the active list. */
  const handleUnarchive = useCallback(
    async (conv: ConversationSummary) => {
      markArchiving(conv.id, true)
      try {
        const res = await fetch(
          `/api/agent/${workspaceId}/conversations/${conv.id}/unarchive`,
          { method: 'POST' },
        )
        if (!res.ok) throw new Error(String(res.status))

        setArchivedConversations((prev) => prev.filter((c) => c.id !== conv.id))
        await refreshConversations()
        // Show the Active tab and let the panel OPEN it. The active list is only the newest page by
        // `created_at`, so a chat restored after a while can land outside it — leaving the operator
        // with a "Chat restored" toast and no restored chat anywhere in the switcher. Opening it makes
        // the action's result visible regardless of where it falls in the list.
        setSwitcherTab('active')
        await onRestoredConversation({ ...conv, archived_at: null, archivedBy: null })
        toast.success('Chat restored')
      } catch {
        toast.error('Could not restore that chat')
      } finally {
        markArchiving(conv.id, false)
      }
    },
    [workspaceId, refreshConversations, onRestoredConversation, markArchiving],
  )

  return {
    // active list
    conversations,
    loadingList,
    listError,
    refreshConversations,
    retryLoadList,
    // tabs + archived list
    switcherTab,
    setSwitcherTab,
    archivedConversations,
    loadingArchived,
    archivedError,
    refreshArchived,
    // per-row actions
    archivingIds,
    handleArchive,
    handleUnarchive,
    // search
    searchQuery,
    setSearchQuery,
    searchResults,
    searching,
    searchError,
    retrySearch,
  }
}

/**
 * ENG-1213 — what the operator typed outlives the chat panel that showed it.
 *
 * The composer's text and a just-sent message used to live only in `ChatPanel`'s memory. Anything
 * that resets the panel in the first seconds after a workspace opens (a remount of the shell, a
 * reload) took both with it: the box came back empty, the send was aborted with the component, and
 * the message was gone with no row and no run. So they are kept in this tab's sessionStorage, per
 * workspace, and a fresh panel starts from them.
 *
 * `unsent` is a message that has been sent but not yet accepted (the server has not answered with a
 * task id). It keeps its `clientRequestId`: if the first attempt did reach the server, re-sending
 * the same words under the same id resolves to that same turn (`create_agent_turn`) instead of
 * starting a second one. The id is bound to the conversation it was sent into, so it is only reused
 * there.
 */
export interface UnsentChatSend {
  text: string
  clientRequestId: string
  /** Null = a fresh chat (the server mints the conversation). */
  conversationId: string | null
}

export interface ChatComposerSnapshot {
  draft: string
  unsent: UnsentChatSend | null
}

const KEY_PREFIX = 'a47.workspace.chatComposer'

export function chatComposerStorageKey(workspaceId: string): string {
  return `${KEY_PREFIX}:${workspaceId}`
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

function parseUnsent(value: unknown): UnsentChatSend | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.text !== 'string' || !v.text.trim() || typeof v.clientRequestId !== 'string') return null
  return {
    text: v.text,
    clientRequestId: v.clientRequestId,
    conversationId: typeof v.conversationId === 'string' ? v.conversationId : null,
  }
}

export function readChatComposer(workspaceId: string): ChatComposerSnapshot | null {
  try {
    const raw = storage()?.getItem(chatComposerStorageKey(workspaceId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return null
    const draft = typeof parsed.draft === 'string' ? parsed.draft : ''
    const unsent = parseUnsent(parsed.unsent)
    if (!draft && !unsent) return null
    return { draft, unsent }
  } catch {
    return null
  }
}

export function writeChatComposer(workspaceId: string, snapshot: ChatComposerSnapshot): void {
  try {
    const store = storage()
    if (!store) return
    const key = chatComposerStorageKey(workspaceId)
    if (!snapshot.draft && !snapshot.unsent) {
      store.removeItem(key)
      return
    }
    store.setItem(key, JSON.stringify(snapshot))
  } catch {
    // Private mode / quota: the composer still works, it just does not survive a reset.
  }
}

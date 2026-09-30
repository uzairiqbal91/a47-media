'use client'

import { createContext, useContext, useRef, useSyncExternalStore, type ReactNode } from 'react'
import {
  DEFAULT_PROMPT_CHAT_MODEL_ID,
  type PromptChatModelId,
} from '@/lib/power-studio/prompt-models'
import {
  sendPromptChatTurn,
  type PromptChatMessage,
  type PromptChatTarget,
} from './power-studio-prompt-chat'

export type PromptChatSession = {
  modelId: PromptChatModelId
  messages: PromptChatMessage[]
  draft: string
  busy: boolean
  error: string | null
  lastSuggested: string | null
}

function emptySession(): PromptChatSession {
  return {
    modelId: DEFAULT_PROMPT_CHAT_MODEL_ID,
    messages: [],
    draft: '',
    busy: false,
    error: null,
    lastSuggested: null,
  }
}

type Store = {
  get: (nodeId: string) => PromptChatSession
  subscribe: (nodeId: string, listener: () => void) => () => void
  patch: (nodeId: string, partial: Partial<PromptChatSession>) => void
  send: (nodeId: string, args: { currentPrompt: string; target: PromptChatTarget }) => Promise<void>
}

function createStore(): Store {
  const sessions = new Map<string, PromptChatSession>()
  const listeners = new Map<string, Set<() => void>>()

  function get(nodeId: string) {
    let session = sessions.get(nodeId)
    if (!session) {
      session = emptySession()
      sessions.set(nodeId, session)
    }
    return session
  }

  function emit(nodeId: string) {
    listeners.get(nodeId)?.forEach(listener => listener())
  }

  function patch(nodeId: string, partial: Partial<PromptChatSession>) {
    sessions.set(nodeId, { ...get(nodeId), ...partial })
    emit(nodeId)
  }

  function subscribe(nodeId: string, listener: () => void) {
    let set = listeners.get(nodeId)
    if (!set) {
      set = new Set()
      listeners.set(nodeId, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  async function send(nodeId: string, args: { currentPrompt: string; target: PromptChatTarget }) {
    const current = get(nodeId)
    const text = current.draft.trim()
    if (!text || current.busy) return
    const nextMessages: PromptChatMessage[] = [...current.messages, { role: 'user', content: text }]
    patch(nodeId, {
      messages: nextMessages,
      draft: '',
      busy: true,
      error: null,
      lastSuggested: null,
    })
    const result = await sendPromptChatTurn({
      modelId: current.modelId,
      messages: nextMessages,
      currentPrompt: args.currentPrompt,
      target: args.target,
    })
    if (!result.ok) {
      patch(nodeId, { busy: false, error: result.message })
      return
    }
    patch(nodeId, {
      busy: false,
      error: null,
      messages: [...get(nodeId).messages, { role: 'assistant', content: result.reply }],
      lastSuggested: result.suggestedPrompt,
    })
  }

  return { get, subscribe, patch, send }
}

const PromptChatSessionContext = createContext<Store | null>(null)

export function PromptChatSessionProvider({ children }: { children: ReactNode }) {
  const store = useRef<Store | null>(null)
  if (!store.current) store.current = createStore()
  return <PromptChatSessionContext.Provider value={store.current}>{children}</PromptChatSessionContext.Provider>
}

export function usePromptChatSession(nodeId: string) {
  const store = useContext(PromptChatSessionContext)
  if (!store) throw new Error('Prompt chat session is missing')
  const session = useSyncExternalStore(
    listener => store.subscribe(nodeId, listener),
    () => store.get(nodeId),
    () => store.get(nodeId),
  )
  return {
    session,
    patch: (partial: Partial<PromptChatSession>) => store.patch(nodeId, partial),
    send: (args: { currentPrompt: string; target: PromptChatTarget }) => store.send(nodeId, args),
  }
}

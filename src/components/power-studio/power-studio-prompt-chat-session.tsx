'use client'

import { createContext, useCallback, useContext, useRef, useSyncExternalStore, type ReactNode } from 'react'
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
  improve: (
    nodeId: string,
    args: { currentPrompt: string; target: PromptChatTarget; instruction?: string },
  ) => Promise<void>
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

  async function improve(
    nodeId: string,
    args: {
      currentPrompt: string
      target: PromptChatTarget
      instruction?: string
      onSuccess?: (suggestedPrompt?: string | null) => void
    },
  ) {
    const current = get(nodeId)
    const promptText = args.currentPrompt.trim()
    if (!promptText || current.busy) return
    const userText = args.instruction?.trim() || 'Improve this prompt for the wired model.'
    const nextMessages: PromptChatMessage[] = [
      ...current.messages,
      { role: 'user', content: userText },
    ]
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
      currentPrompt: promptText,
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
    args.onSuccess?.(result.suggestedPrompt)
  }

  return { get, subscribe, patch, send, improve }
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
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(nodeId, listener),
    [store, nodeId],
  )
  const getSnapshot = useCallback(() => store.get(nodeId), [store, nodeId])
  const session = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return {
    session,
    patch: useCallback(
      (partial: Partial<PromptChatSession>) => store.patch(nodeId, partial),
      [store, nodeId],
    ),
    send: useCallback(
      (args: { currentPrompt: string; target: PromptChatTarget }) => store.send(nodeId, args),
      [store, nodeId],
    ),
    improve: useCallback(
      (args: {
        currentPrompt: string
        target: PromptChatTarget
        instruction?: string
        onSuccess?: (suggestedPrompt?: string | null) => void
      }) => store.improve(nodeId, args),
      [store, nodeId],
    ),
  }
}

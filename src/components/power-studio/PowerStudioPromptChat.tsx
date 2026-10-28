'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useEffect, useId, useRef, useState } from 'react'
import {
  PROMPT_CHAT_MODELS,
  creditsForPromptChatModel,
  getPromptChatModel,
  type PromptChatModelId,
} from '@/lib/power-studio/prompt-models'
import { promptChatSendLabel, type PromptChatTarget } from './power-studio-prompt-chat'
import { usePromptChatSession } from './power-studio-prompt-chat-session'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { formatUsageDollars } from '@/lib/usage/prices'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { cn } from '@/lib/utils'

export function PowerStudioPromptChat({
  nodeId,
  currentPrompt,
  target,
  onApplyPrompt,
}: {
  nodeId: string
  currentPrompt: string
  target: PromptChatTarget
  onApplyPrompt: (text: string) => void
}) {
  const { session, patch, send: sendTurn } = usePromptChatSession(nodeId)
  const { modelId, messages, draft, busy, error, lastSuggested } = session
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  const model = getPromptChatModel(modelId)
  const credits = creditsForPromptChatModel(modelId)

  useEffect(() => {
    if (!menuOpen) return
    function onDoc(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  function send() {
    const text = draft.trim()
    if (!text || busy) return
    setMenuOpen(false)
    void sendTurn({ currentPrompt, target })
  }

  return (
    <div
      className="grid gap-2 rounded-md border border-border bg-muted/30 p-3"
      aria-label="Prompt chat"
      onMouseDown={event => event.stopPropagation()}
    >
      <div>
        <p className="text-xs font-semibold text-foreground">Prompt chat</p>
        <p className="type-micro text-muted-foreground">
          Talk through a better prompt. Each send uses a little of your usage (its exact cost).
        </p>
      </div>

      <div className="relative grid gap-1" ref={menuRef}>
        <span className="text-xs text-muted-foreground">Model</span>
        <PlainButton
          type="button"
          aria-label="Prompt chat model"
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
          aria-controls={listboxId}
          disabled={busy}
          className="flex w-full items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted disabled:opacity-50"
          onClick={() => setMenuOpen(open => !open)}
        >
          <ProviderMark provider={model.provider} className="h-6 w-6" />
          <span className="min-w-0 flex-1 truncate font-medium">{model.label}</span>
          <span className="shrink-0 type-micro text-muted-foreground">
            up to {formatUsageDollars(credits)}
          </span>
          <span aria-hidden className="shrink-0 text-xs text-muted-foreground">
            {menuOpen ? '▴' : '▾'}
          </span>
        </PlainButton>
        {menuOpen ? (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Prompt chat models"
            className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-background p-1 shadow-md"
          >
            {PROMPT_CHAT_MODELS.map(item => {
              const selected = item.id === modelId
              return (
                <PlainButton
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm',
                    selected ? 'bg-primary/10 text-foreground' : 'text-foreground hover:bg-muted',
                  )}
                  onClick={() => {
                    patch({ modelId: item.id as PromptChatModelId })
                    setMenuOpen(false)
                  }}
                >
                  <ProviderMark provider={item.provider} className="h-6 w-6" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.label}</span>
                    <span className="block truncate type-micro text-muted-foreground">{item.hint}</span>
                  </span>
                  <span className="shrink-0 type-micro text-muted-foreground">
                    up to {formatUsageDollars(item.credits)}
                  </span>
                </PlainButton>
              )
            })}
          </div>
        ) : null}
      </div>

      <p className="type-micro text-muted-foreground" aria-label="Prompt chat usage cost">
        Up to {formatUsageDollars(credits)} per message (charged at exact cost) · coaching for {target.modelId}
        {target.references.length > 0
          ? ` · ${target.references.length} ref${target.references.length === 1 ? '' : 's'} (${target.references
              .map(ref => ref.token)
              .join(', ')})`
          : ''}
      </p>
      <UsageCostHint cents={credits} upTo className="type-micro" />

      <div className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-border bg-background p-2">
        {messages.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Example: “Make this more cinematic for a product hero still.”
          </p>
        ) : (
          messages.map((message, index) => (
            <div
              key={`${message.role}-${index}`}
              className={cn(
                'rounded-md px-2 py-1.5 text-xs whitespace-pre-wrap',
                message.role === 'user' ? 'bg-muted text-foreground' : 'bg-primary/5 text-foreground',
              )}
            >
              <p className="mb-0.5 flex items-center gap-1.5 type-micro uppercase text-muted-foreground">
                {message.role === 'user' ? (
                  'You'
                ) : (
                  <>
                    <ProviderMark provider={model.provider} className="h-4 w-4" />
                    {model.label}
                  </>
                )}
              </p>
              {message.content}
            </div>
          ))
        )}
      </div>

      {lastSuggested ? (
        <div className="rounded-md border border-primary/30 bg-primary/5 p-2">
          <p className="type-micro uppercase text-primary">Ready prompt</p>
          <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-snug text-foreground/80">
            {lastSuggested}
          </p>
          <p className="mt-1 type-micro text-muted-foreground">
            {lastSuggested.length.toLocaleString()} characters — scroll if needed; Use applies the full text.
          </p>
          <PlainButton
            type="button"
            className="mt-2 w-full rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            onClick={() => {
              const toApply = lastSuggested
              patch({ lastSuggested: null })
              if (toApply) {
                onApplyPrompt(toApply)
              }
            }}
          >
            Use in prompt block
          </PlainButton>
        </div>
      ) : null}

      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      <label className="grid gap-1 text-sm">
        <span className="sr-only">Chat message</span>
        <textarea
          aria-label="Prompt chat message"
          className="min-h-16 w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
          value={draft}
          placeholder="Ask for a better prompt…"
          disabled={busy}
          onChange={event => patch({ draft: event.target.value })}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              void send()
            }
          }}
        />
      </label>
      <PlainButton
        type="button"
        aria-label="Send prompt chat"
        className="inline-flex items-center justify-center gap-1.5 rounded-md border border-primary/30 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
        disabled={busy || !draft.trim()}
        onClick={() => void send()}
      >
        <ProviderMark provider={model.provider} className="h-5 w-5" />
        {promptChatSendLabel(modelId, busy)}
      </PlainButton>
    </div>
  )
}

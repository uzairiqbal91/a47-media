'use client'

import { PlainButton } from '@/components/ui/plain-button'
import React from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { usePromptChatSession } from './power-studio-prompt-chat-session'
import {
  formatTargetDirectionSummary,
  buildImproveUserInstruction,
  type PromptChatTarget,
} from '@/lib/power-studio/prompt-chat'
import { creditsForPromptChatModel } from '@/lib/power-studio/prompt-models'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { formatUsageDollars } from '@/lib/usage/prices'
import { cn } from '@/lib/utils'

function useOptionalCreditBalance() {
  try {
    return useCreditBalance()
  } catch {
    return { balance: null, refresh: async () => {} }
  }
}

export interface ImprovePromptButtonProps {
  nodeId: string
  currentPrompt: string
  target: PromptChatTarget
  onSelect?: () => void
  className?: string
  size?: 'sm' | 'default'
}

export function ImprovePromptButton({
  nodeId,
  currentPrompt,
  target,
  onSelect,
  className,
  size = 'sm',
}: ImprovePromptButtonProps) {
  const { session, improve } = usePromptChatSession(nodeId)
  const { balance, refresh: refreshCredits } = useOptionalCreditBalance()

  const credits = creditsForPromptChatModel(session.modelId)
  const hasEnoughCredits = balance === null || balance >= credits
  const hasText = currentPrompt.trim().length > 0
  const busy = session.busy
  const canClick = hasText && !busy && hasEnoughCredits

  const directionSummary = formatTargetDirectionSummary(target)

  function handleClick(event: React.MouseEvent) {
    event.stopPropagation()
    event.preventDefault()
    if (!canClick) return

    if (onSelect) {
      onSelect()
    }

    const instruction = buildImproveUserInstruction(target)
    void improve({
      currentPrompt,
      target,
      instruction,
      onSuccess: () => {
        void refreshCredits?.()
      },
    })

    requestAnimationFrame(() => {
      const chatEl = document.querySelector('[aria-label="Prompt chat"]')
      if (chatEl && typeof chatEl.scrollIntoView === 'function') {
        chatEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }
    })
  }

  const price = formatUsageDollars(credits)
  const tooltip = !hasText
    ? 'Type a prompt first to improve it'
    : !hasEnoughCredits
      ? `Not enough usage left (needs ${price})`
      : busy
        ? 'Improving prompt…'
        : `Improve prompt for ${directionSummary} · up to ${price}`

  return (
    <PlainButton
      type="button"
      aria-label="Improve prompt"
      disabled={!canClick}
      onClick={handleClick}
      title={tooltip}
      className={cn(
        'group nodrag nopan inline-flex items-center gap-1 rounded font-medium transition-all duration-200',
        'border border-primary/30 text-primary hover:bg-primary/10 disabled:opacity-40 disabled:cursor-not-allowed',
        size === 'sm' ? 'px-1.5 py-0.5 type-micro' : 'px-2 py-1 text-xs',
        className,
      )}
    >
      {busy ? (
        <Loader2
          className={cn('animate-spin shrink-0', size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5')}
          aria-hidden="true"
        />
      ) : (
        <Sparkles
          className={cn('shrink-0 transition-transform duration-200 group-hover:scale-110', size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5')}
          aria-hidden="true"
        />
      )}
      <span className={cn('whitespace-nowrap transition-all duration-200', busy ? 'inline' : 'hidden group-hover:inline')}>
        {busy ? 'Improving…' : 'Improve prompt'}
        <span className="ml-1 type-micro opacity-75">· up to {price}</span>
      </span>
    </PlainButton>
  )
}

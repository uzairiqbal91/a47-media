'use client'

import { PlainButton } from '@/components/ui/plain-button'
import React from 'react'
import { RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface RevertPromptButtonProps {
  promptHistory?: string[]
  onRevert: () => void
  size?: 'sm' | 'default'
  className?: string
}

export function RevertPromptButton({
  promptHistory = [],
  onRevert,
  size = 'sm',
  className,
}: RevertPromptButtonProps) {
  if (!promptHistory.length) return null

  const count = promptHistory.length
  const previousPrompt = promptHistory[count - 1] ?? ''
  const preview =
    previousPrompt.length > 50 ? `${previousPrompt.slice(0, 50)}…` : previousPrompt

  function handleClick(event: React.MouseEvent) {
    event.stopPropagation()
    event.preventDefault()
    onRevert()
  }

  const tooltip = `Revert to previous prompt: "${preview}" (${count} previous version${count === 1 ? '' : 's'} available)`

  return (
    <PlainButton
      type="button"
      aria-label="Revert prompt"
      onClick={handleClick}
      title={tooltip}
      className={cn(
        'group nodrag nopan inline-flex items-center gap-1 rounded font-medium transition-all duration-200',
        'border border-stage-border text-stage-muted hover:border-stage-accent/50 hover:bg-stage-accent/10 hover:text-stage-foreground',
        size === 'sm' ? 'px-1.5 py-0.5 type-micro' : 'px-2 py-1 text-xs',
        className,
      )}
    >
      <RotateCcw
        className={cn(
          'shrink-0 transition-transform duration-200 group-hover:-rotate-45',
          size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5',
        )}
        aria-hidden="true"
      />
      <span className="hidden whitespace-nowrap transition-all duration-200 group-hover:inline">
        Revert{count > 1 ? ` (${count})` : ''}
      </span>
    </PlainButton>
  )
}

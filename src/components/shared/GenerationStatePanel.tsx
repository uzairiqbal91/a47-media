'use client'

import { AlertCircle, CircleOff, Loader2, WalletCards } from 'lucide-react'
import { formatUsageDollars } from '@/lib/usage/prices'

export type GenerationStatus = 'loading' | 'processing' | 'failed' | 'cancelled' | 'ready' | 'low-credit'

export interface GenerationStateInput {
  status: GenerationStatus | string
  creditsCharged?: number | null
  creditsRefunded?: boolean | null
  /** False only when the underlying charge record is not reliable enough to describe. */
  chargeKnown?: boolean
}

/** ENG-1142: `creditsCharged` is US cents of usage. */
export function stateFor({ status, creditsCharged = 0, creditsRefunded = false, chargeKnown = true }: GenerationStateInput) {
  if (status === 'processing' || status === 'pending' || status === 'downloading') {
    return { title: 'Generating', message: 'Your creation is in progress.', action: 'cancel' as const }
  }
  if (status === 'low-credit') return { title: 'Not enough usage left', message: 'Add extra usage or adjust this generation to continue.', action: 'credits' as const }
  if (status === 'cancelled') return { title: 'Generation cancelled', message: 'You can adjust the prompt and try again.', action: 'retry' as const }
  if (status === 'failed') {
    const charged = typeof creditsCharged === 'number' && creditsCharged > 0
    const refundMessage = chargeKnown && creditsRefunded
      ? charged ? ` ${formatUsageDollars(creditsCharged)} of usage was returned.` : ' The usage was returned.'
      : chargeKnown && charged ? ` ${formatUsageDollars(creditsCharged)} of usage could not be returned automatically — our team has been notified.` : ''
    return { title: 'Generation failed', message: `This generation could not be completed.${refundMessage}`, action: 'retry' as const }
  }
  if (status === 'ready' || status === 'completed') return { title: 'Ready', message: 'Your creation is ready.', action: null }
  return { title: 'Loading', message: 'Loading your creation.', action: null }
}

interface Props extends GenerationStateInput {
  errorMessage?: string | null
  required?: number | null
  balance?: number | null
  onRetry?: () => void
  retryLabel?: string
  onCancel?: () => void
  onAdjust?: () => void
}

export function GenerationStatePanel({ errorMessage, required, balance, onRetry, retryLabel = 'Retry', onCancel, onAdjust, ...input }: Props) {
  const state = stateFor(input)
  const isLoading = state.title === 'Loading' || state.action === 'cancel'
  const Icon = input.status === 'low-credit' ? WalletCards : input.status === 'failed' ? AlertCircle : input.status === 'cancelled' ? CircleOff : Loader2
  const message = input.status === 'failed' && errorMessage ? `${errorMessage}. ${state.message.replace('This generation could not be completed. ', '')}` : state.message
  return <div role={input.status === 'failed' || input.status === 'low-credit' ? 'alert' : 'status'} className="flex flex-col items-center justify-center gap-3 border border-border bg-card p-6 text-center">
    <Icon className={`h-7 w-7 ${isLoading ? 'animate-spin text-muted-foreground' : input.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`} aria-hidden="true" />
    <div><p className="text-sm font-medium text-foreground">{state.title}</p><p className="mt-1 max-w-md text-sm text-muted-foreground">{message}</p>
      {input.status === 'low-credit' && required != null && balance != null && <p className="mt-1 text-xs text-muted-foreground">Needs {formatUsageDollars(required)} · {formatUsageDollars(balance)} left</p>}</div>
    {state.action === 'retry' && onRetry && <button type="button" onClick={onRetry} className="min-h-11 rounded-sm border border-border px-4 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{retryLabel}</button>}
    {state.action === 'cancel' && onCancel && <button type="button" onClick={onCancel} className="min-h-11 rounded-sm border border-border px-4 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Cancel</button>}
    {state.action === 'credits' && <div className="flex flex-wrap justify-center gap-2"><a href="/dashboard/settings?tab=credits" className="min-h-11 rounded-sm border border-border px-4 py-3 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Add usage</a>{onAdjust && <button type="button" onClick={onAdjust} className="min-h-11 rounded-sm border border-border px-4 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Adjust generation</button>}</div>}
  </div>
}

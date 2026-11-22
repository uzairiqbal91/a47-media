'use client'

import { AlertCircle, CircleOff, Loader2, WalletCards } from 'lucide-react'
import { useMoreUsageLink } from '@/components/usage/use-more-usage-link'
import { formatUsageDollars } from '@/lib/usage/prices'
import { PlainButton } from '@/components/ui/plain-button'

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
  if (status === 'low-credit') return { title: 'Not enough usage left', message: 'Get more usage or adjust this generation to continue.', action: 'credits' as const }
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
  onRetry?: () => void
  retryLabel?: string
  onCancel?: () => void
  onAdjust?: () => void
  /** "stage": on the dark New Direction preview (ENG-1046), soft fills, no outlines. */
  tone?: 'light' | 'stage'
}

export function GenerationStatePanel({ errorMessage, required, onRetry, retryLabel = 'Retry', onCancel, onAdjust, tone = 'light', ...input }: Props) {
  const stage = tone === 'stage'
  const c = stage
    ? { box: 'bg-stage-card', title: 'text-stage-foreground', muted: 'text-stage-muted', failed: 'text-stage-destructive', button: 'rounded-control bg-stage-foreground/[0.08] text-stage-foreground focus-visible:ring-stage-accent' }
    : { box: 'border border-border bg-card', title: 'text-foreground', muted: 'text-muted-foreground', failed: 'text-destructive', button: 'rounded-sm border border-border text-foreground focus-visible:ring-ring' }
  const state = stateFor(input)
  const moreUsage = useMoreUsageLink()
  const isLoading = state.title === 'Loading' || state.action === 'cancel'
  const Icon = input.status === 'low-credit' ? WalletCards : input.status === 'failed' ? AlertCircle : input.status === 'cancelled' ? CircleOff : Loader2
  const message = input.status === 'failed' && errorMessage ? `${errorMessage}. ${state.message.replace('This generation could not be completed. ', '')}` : state.message
  return <div role={input.status === 'failed' || input.status === 'low-credit' ? 'alert' : 'status'} className={`flex flex-col items-center justify-center gap-3 p-6 text-center ${c.box}`}>
    <Icon className={`h-7 w-7 ${isLoading ? `animate-spin ${c.muted}` : input.status === 'failed' ? c.failed : c.muted}`} aria-hidden="true" />
    <div><p className={`text-sm font-medium ${c.title}`}>{state.title}</p><p className={`mt-1 max-w-md text-sm ${c.muted}`}>{message}</p>
      {input.status === 'low-credit' && required != null && <p className={`mt-1 text-xs ${c.muted}`}>Needs {formatUsageDollars(required)}</p>}</div>
    {state.action === 'retry' && onRetry && <PlainButton type="button" onClick={onRetry} className={`min-h-11 px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 ${c.button}`}>{retryLabel}</PlainButton>}
    {state.action === 'cancel' && onCancel && <PlainButton type="button" onClick={onCancel} className={`min-h-11 px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 ${c.button}`}>Cancel</PlainButton>}
    {state.action === 'credits' && <div className="flex flex-wrap justify-center gap-2"><a href={moreUsage.href} className={`min-h-11 px-4 py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 ${c.button}`}>{moreUsage.label}</a>{onAdjust && <PlainButton type="button" onClick={onAdjust} className={`min-h-11 px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 ${c.button}`}>Adjust generation</PlainButton>}</div>}
  </div>
}

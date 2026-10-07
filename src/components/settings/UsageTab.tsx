'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, CircleAlert } from 'lucide-react'
import type { CreditTransaction } from '@/types/database'
import { imageModelDisplay } from '@/lib/ai/ai-image-models'
import { Button } from '@/components/ui/button'
import { useOptionalCreditBalance } from '@/components/credits/credit-balance-context'
import { UsageMeter } from '@/components/usage/UsageMeter'
import { formatUsageDollars } from '@/lib/usage/prices'
import { formatLedgerAmount, isBeforeUsageSwitch } from '@/lib/usage/ledger-units'

// ENG-1142: amounts are US cents of usage, shown as dollars.
const formatDate = (value: string) => new Date(value).toLocaleDateString('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const transactionTypeLabel: Record<CreditTransaction['type'], string> = {
  purchase: 'Extra usage bought',
  deduction: 'Usage',
  bonus: 'Bonus usage',
  refund: 'Usage returned',
  reservation: 'Usage held',
  reservation_release: 'Held usage returned',
}

const internalParenthetical = /\s*\((?=[^)]*(?:\/|qwen|gpt|ilmu|voice[_-]|[0-9a-f]{8}-[0-9a-f-]{27,}))[^)]*\)/gi
const creditAmountDetail = /^(?:\d[\d,]* (?:credits?|cents?)|\$\d[\d,]*(?:\.\d+)?(?: of usage)?)$/i
const generationIdDetail = /^gen\s+[0-9a-f]{8}-[0-9a-f-]{27,}$/i

type RequestDetails = {
  kind: string
  prompt: string
  negativePrompt: string | null
  settings: Record<string, unknown>
}

function cleanActivityPart(value: string) {
  return value.replace(internalParenthetical, '').trim()
}

function displayTransaction(transaction: CreditTransaction) {
  const description = transaction.description?.trim()
  if (!description) {
    return {
      title: transactionTypeLabel[transaction.type] ?? transaction.type,
      detail: null,
    }
  }

  const parts = description.split(/\s+—\s+/).map((part) => part.trim()).filter(Boolean)
  if (parts.length === 1) return { title: description, detail: null }

  const detailParts = parts.slice(1)
    .filter((part) => !creditAmountDetail.test(part) && !generationIdDetail.test(part))
    .map(cleanActivityPart)
    .filter(Boolean)

  return {
    title: cleanActivityPart(parts[0]),
    detail: detailParts.length > 0 ? detailParts.join(' · ') : null,
  }
}

function formatRequestSettings(settings: Record<string, unknown>) {
  return Object.entries(settings)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .map(([key, value]) => {
      const displayValue = key === 'model' && typeof value === 'string'
        ? imageModelDisplay(value)?.label ?? value
        : value
      return `${key.replace(/([A-Z])/g, ' $1').replace(/^./, char => char.toUpperCase())}: ${displayValue}`
    })
    .join(' · ')
}

export function UsageTab() {
  const usage = useOptionalCreditBalance()?.usage ?? null
  const [transactions, setTransactions] = useState<CreditTransaction[]>([])
  // ENG-1142: rows before the switch to usage cents are old credits.
  const [switchedAt, setSwitchedAt] = useState<string | null>(null)
  const [loadingTransactions, setLoadingTransactions] = useState(true)
  const [transactionError, setTransactionError] = useState<string | null>(null)
  const [requestDetails, setRequestDetails] = useState<Record<string, RequestDetails | null>>({})
  const [loadingRequestId, setLoadingRequestId] = useState<string | null>(null)
  const [requestDetailErrors, setRequestDetailErrors] = useState<Record<string, string>>({})

  const fetchTransactions = useCallback(async () => {
    setLoadingTransactions(true)
    setTransactionError(null)
    try {
      const response = await fetch('/api/credits/transactions?limit=20')
      const data = await response.json().catch(() => ({})) as { transactions?: CreditTransaction[]; switchedAt?: string | null; error?: string }
      if (!response.ok) {
        setTransactionError(data.error ?? 'Usage activity could not be loaded.')
        return
      }
      setSwitchedAt(data.switchedAt ?? null)
      setTransactions(data.transactions ?? [])
    } catch {
      setTransactionError('Usage activity could not be loaded.')
    } finally {
      setLoadingTransactions(false)
    }
  }, [])

  const loadRequestDetails = useCallback(async (transactionId: string) => {
    if (transactionId in requestDetails) {
      setRequestDetails(current => {
        const next = { ...current }
        delete next[transactionId]
        return next
      })
      return
    }

    setLoadingRequestId(transactionId)
    setRequestDetailErrors(current => {
      const next = { ...current }
      delete next[transactionId]
      return next
    })
    try {
      const response = await fetch(`/api/credits/transactions/${transactionId}`)
      const data = await response.json().catch(() => ({})) as { request?: RequestDetails | null; error?: string }
      if (!response.ok) {
        setRequestDetailErrors(current => ({ ...current, [transactionId]: data.error ?? 'Request details could not be loaded.' }))
        return
      }
      setRequestDetails(current => ({ ...current, [transactionId]: data.request ?? null }))
    } catch {
      setRequestDetailErrors(current => ({ ...current, [transactionId]: 'Request details could not be loaded.' }))
    } finally {
      setLoadingRequestId(null)
    }
  }, [requestDetails])

  useEffect(() => {
    void fetchTransactions()
  }, [fetchTransactions])

  if (transactionError) {
    return (
      <div role="alert" className="flex flex-col items-center justify-center gap-3 border border-border bg-card p-6 text-center">
        <CircleAlert className="h-7 w-7 text-destructive" aria-hidden="true" />
        <div>
          <h3 className="text-sm font-medium text-foreground">Usage activity unavailable</h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">{transactionError}</p>
        </div>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void fetchTransactions()}>
          Retry activity
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* ENG-1142 (b): this week's usage first; the history below is every amount in and out. */}
      <section aria-labelledby="weekly-usage-heading">
        <h3 id="weekly-usage-heading" className="font-display text-2xl font-medium text-foreground">
          This week
        </h3>
        <div className="mt-4 max-w-md rounded-xl border border-border bg-card p-4">
          <UsageMeter usage={usage} variant="panel" />
        </div>
      </section>
      <section aria-labelledby="credit-activity-heading">
        <h3 id="credit-activity-heading" className="font-display text-2xl font-medium text-foreground">
          Recent activity
        </h3>
        <div
          {...(!loadingTransactions && transactions.length > 0
            ? { role: 'list', 'aria-label': 'Usage activity' }
            : {})}
          className="mt-4 overflow-hidden rounded-xl border border-border bg-card"
        >
          {loadingTransactions ? (
            <p role="status" className="px-5 py-8 text-sm text-muted-foreground">Loading activity…</p>
          ) : transactions.length === 0 ? (
            <p className="px-5 py-8 text-sm text-muted-foreground">No usage activity yet.</p>
          ) : (
            transactions.map((transaction) => {
              const display = displayTransaction(transaction)
              const details = requestDetails[transaction.id]
              const isLoadingDetails = loadingRequestId === transaction.id
              const hasDetails = transaction.media_request_id != null
              const isDetailsExpanded = details !== undefined
              const detailsPanelId = `request-details-${transaction.id}`
              const settingsText = details ? formatRequestSettings(details.settings) : ''
              return (
                <div
                  role="listitem"
                  key={transaction.id}
                  className="relative px-5 py-4 after:absolute after:bottom-0 after:left-12 after:right-5 after:border-b after:border-border/70 last:after:hidden"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                      {transaction.amount > 0 ? (
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      ) : (
                        <ArrowDownRight className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{display.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {display.detail ? `${display.detail} · ` : ''}{formatDate(transaction.created_at)}
                        </p>
                        {hasDetails && (
                          <div className="mt-2">
                            <button
                              type="button"
                              className="min-h-11 text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-controls={isDetailsExpanded ? detailsPanelId : undefined}
                              aria-expanded={isDetailsExpanded}
                              aria-busy={isLoadingDetails}
                              disabled={loadingRequestId !== null}
                              onClick={() => void loadRequestDetails(transaction.id)}
                            >
                              {isLoadingDetails ? 'Loading request details…' : isDetailsExpanded ? 'Hide request details' : 'View request details'}
                            </button>
                            {requestDetailErrors[transaction.id] && details === undefined && (
                              <p role="alert" className="mt-1 text-xs text-destructive">{requestDetailErrors[transaction.id]}</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p
                        className={transaction.amount > 0
                          ? 'text-sm font-semibold text-primary'
                          : 'text-sm font-semibold text-destructive'}
                      >
                        {transaction.amount > 0 ? '+' : '-'}{formatLedgerAmount(transaction.amount, transaction.created_at, switchedAt)}
                      </p>
                      {!isBeforeUsageSwitch(transaction.created_at, switchedAt) && (
                        <p className="text-xs text-muted-foreground">
                          {formatUsageDollars(transaction.balance_after)} left
                        </p>
                      )}
                    </div>
                  </div>
                  {isDetailsExpanded && (
                    <div id={detailsPanelId} className="ml-7 mt-3 border-t border-border/70 pt-3">
                      {details ? (
                        <>
                          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Original request</p>
                          <p className="mt-1 text-sm text-foreground">{details.prompt}</p>
                          {details.negativePrompt && <p className="mt-2 text-xs text-muted-foreground">Negative prompt: {details.negativePrompt}</p>}
                          {settingsText && <p className="mt-2 text-xs text-muted-foreground">{settingsText}</p>}
                        </>
                      ) : (
                        <p className="text-sm text-muted-foreground">No request details are available for this activity.</p>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </section>
    </div>
  )
}

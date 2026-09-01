'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, CircleAlert } from 'lucide-react'
import type { CreditTransaction } from '@/types/database'
import { Button } from '@/components/ui/button'

const formatter = new Intl.NumberFormat('en-US')
const formatDate = (value: string) => new Date(value).toLocaleDateString('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const transactionTypeLabel: Record<CreditTransaction['type'], string> = {
  purchase: 'Credit purchase',
  deduction: 'Credits used',
  bonus: 'Bonus credits',
  refund: 'Credit refund',
  reservation: 'Credits reserved',
  reservation_release: 'Reserved credits released',
}

const internalParenthetical = /\s*\((?=[^)]*(?:\/|qwen|gpt|ilmu|voice[_-]|[0-9a-f]{8}-[0-9a-f-]{27,}))[^)]*\)/gi
const creditAmountDetail = /^\d[\d,]* credits?$/i
const generationIdDetail = /^gen\s+[0-9a-f]{8}-[0-9a-f-]{27,}$/i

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

export function UsageTab() {
  const [transactions, setTransactions] = useState<CreditTransaction[]>([])
  const [loadingTransactions, setLoadingTransactions] = useState(true)
  const [transactionError, setTransactionError] = useState<string | null>(null)

  const fetchTransactions = useCallback(async () => {
    setLoadingTransactions(true)
    setTransactionError(null)
    try {
      const response = await fetch('/api/credits/transactions?limit=20')
      const data = await response.json().catch(() => ({})) as { transactions?: CreditTransaction[]; error?: string }
      if (!response.ok) {
        setTransactionError(data.error ?? 'Credit activity could not be loaded.')
        return
      }
      setTransactions(data.transactions ?? [])
    } catch {
      setTransactionError('Credit activity could not be loaded.')
    } finally {
      setLoadingTransactions(false)
    }
  }, [])

  useEffect(() => {
    void fetchTransactions()
  }, [fetchTransactions])

  if (transactionError) {
    return (
      <div role="alert" className="flex flex-col items-center justify-center gap-3 border border-border bg-card p-6 text-center">
        <CircleAlert className="h-7 w-7 text-destructive" aria-hidden="true" />
        <div>
          <h3 className="text-sm font-medium text-foreground">Credit activity unavailable</h3>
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
      <section aria-labelledby="credit-activity-heading">
        <h3 id="credit-activity-heading" className="font-display text-2xl font-medium text-foreground">
          Recent activity
        </h3>
        <div
          {...(!loadingTransactions && transactions.length > 0
            ? { role: 'list', 'aria-label': 'Credit activity' }
            : {})}
          className="mt-4 overflow-hidden rounded-xl border border-border bg-card"
        >
          {loadingTransactions ? (
            <p role="status" className="px-5 py-8 text-sm text-muted-foreground">Loading activity…</p>
          ) : transactions.length === 0 ? (
            <p className="px-5 py-8 text-sm text-muted-foreground">No credit activity yet.</p>
          ) : (
            transactions.map((transaction) => {
              const display = displayTransaction(transaction)
              return (
                <div
                  role="listitem"
                  key={transaction.id}
                  className="relative flex items-center justify-between gap-4 px-5 py-4 after:absolute after:bottom-0 after:left-12 after:right-5 after:border-b after:border-border/70 last:after:hidden"
                >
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
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className={transaction.amount > 0
                        ? 'text-sm font-semibold text-primary'
                        : 'text-sm font-semibold text-destructive'}
                    >
                      {transaction.amount > 0 ? '+' : ''}{transaction.amount}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatter.format(transaction.balance_after)} balance
                    </p>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </section>
    </div>
  )
}

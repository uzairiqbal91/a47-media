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
        <div className="mt-4 border-y border-border">
          {loadingTransactions ? (
            <p className="px-4 py-8 text-sm text-muted-foreground">Loading activity…</p>
          ) : transactions.length === 0 ? (
            <p className="px-4 py-8 text-sm text-muted-foreground">No credit activity yet.</p>
          ) : (
            transactions.map((transaction) => (
              <div
                key={transaction.id}
                className="flex items-center justify-between gap-4 border-b border-border px-4 py-4 last:border-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {transaction.amount > 0 ? (
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  ) : (
                    <ArrowDownRight className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                  )}
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {transaction.description || transaction.type}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(transaction.created_at)}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p
                    className={transaction.amount > 0
                      ? 'text-sm font-semibold text-primary'
                      : 'text-sm font-semibold text-destructive'}
                  >
                    {transaction.amount > 0 ? '+' : ''}{transaction.amount}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatter.format(transaction.balance_after)} total
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  )
}

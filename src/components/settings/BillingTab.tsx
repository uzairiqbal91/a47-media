'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Zap, CreditCard, FileText, ArrowUpRight, ArrowDownRight, Receipt } from 'lucide-react'
import type { CreditTransaction } from '@/types/database'

interface BillingTabProps {
  initialBalance: number | null
}

export function BillingTab({ initialBalance }: BillingTabProps) {
  const [balance, setBalance] = useState(initialBalance ?? 0)
  const [transactions, setTransactions] = useState<CreditTransaction[]>([])
  const [usageHistory, setUsageHistory] = useState<(CreditTransaction & { run_format?: string; article_title?: string })[]>([])
  const [isLoadingTransactions, setIsLoadingTransactions] = useState(false)
  const [isLoadingUsage, setIsLoadingUsage] = useState(false)
  const [activeSection, setActiveSection] = useState<'transactions' | 'usage'>('transactions')

  useEffect(() => {
    fetchTransactions()
    fetchUsage()
  }, [])

  const fetchTransactions = async () => {
    setIsLoadingTransactions(true)
    try {
      const res = await fetch('/api/credits/transactions?limit=20')
      if (res.ok) {
        const data = await res.json()
        setTransactions(data.transactions || [])
      }
    } catch (error) {
      console.error('[BillingTab] Failed to fetch transactions:', error)
    } finally {
      setIsLoadingTransactions(false)
    }
  }

  const fetchUsage = async () => {
    setIsLoadingUsage(true)
    try {
      const res = await fetch('/api/credits/transactions?type=deduction&limit=20')
      if (res.ok) {
        const data = await res.json()
        setUsageHistory(data.transactions || [])
      }
    } catch (error) {
      console.error('[BillingTab] Failed to fetch usage:', error)
    } finally {
      setIsLoadingUsage(false)
    }
  }

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  }

  return (
    <div className="space-y-6">
      {/* Credit Balance Hero */}
      <div className="rounded-lg border bg-card p-8 text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 mb-4">
          <Zap className="h-8 w-8 text-primary" />
        </div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-5xl font-bold text-foreground mb-1">
          {balance}
        </h3>
        <p className="text-muted-foreground font-['Montserrat',sans-serif] mb-6">
          Credits Available
        </p>
        <Button
          onClick={() => {
            // Placeholder — Stripe coming soon
            alert('Stripe payment integration coming soon. Credits can be purchased at $10 for 10 credits.')
          }}
          className="bg-primary hover:bg-primary/85 text-white font-['Montserrat',sans-serif] font-bold px-8 h-12 text-base shadow-lg shadow-red-200"
        >
          <Zap className="h-4 w-4 mr-2" />
          Buy 10 Credits — $10
        </Button>
        <p className="text-xs text-muted-foreground mt-3">Credits never expire</p>
      </div>

      {/* Payment Methods */}
      <div className="rounded-lg border bg-card p-6">
        <div className="flex items-center gap-3 mb-4">
          <CreditCard className="h-5 w-5 text-muted-foreground" />
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
            Payment Methods
          </h3>
        </div>
        <div className="bg-muted/50 rounded-lg p-6 text-center">
          <CreditCard className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] mb-3">
            No payment method on file
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => alert('Stripe payment integration coming soon.')}
            className="font-['Montserrat',sans-serif] font-semibold"
          >
            Add Card
          </Button>
        </div>
      </div>

      {/* Transaction / Usage History Toggle */}
      <div className="rounded-lg border bg-card p-6">
        <div className="flex items-center gap-4 mb-4">
          <button
            onClick={() => setActiveSection('transactions')}
            className={`font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold pb-1 border-b-2 transition-colors ${
              activeSection === 'transactions'
                ? 'text-foreground border-primary'
                : 'text-muted-foreground border-transparent hover:text-foreground'
            }`}
          >
            Transaction History
          </button>
          <button
            onClick={() => setActiveSection('usage')}
            className={`font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold pb-1 border-b-2 transition-colors ${
              activeSection === 'usage'
                ? 'text-foreground border-primary'
                : 'text-muted-foreground border-transparent hover:text-foreground'
            }`}
          >
            Usage History
          </button>
        </div>

        {activeSection === 'transactions' ? (
          <div>
            {isLoadingTransactions ? (
              <div className="py-8 text-center text-sm text-muted-foreground">Loading transactions...</div>
            ) : transactions.length === 0 ? (
              <div className="py-8 text-center">
                <Receipt className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                  No transactions yet. Your purchase history will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-0">
                {transactions.map(tx => (
                  <div key={tx.id} className="flex items-center justify-between py-3 border-b border-border/50 last:border-0">
                    <div className="flex items-center gap-3">
                      {tx.amount > 0 ? (
                        <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center">
                          <ArrowUpRight className="h-4 w-4 text-emerald-600" />
                        </div>
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-red-50 flex items-center justify-center">
                          <ArrowDownRight className="h-4 w-4 text-red-500" />
                        </div>
                      )}
                      <div>
                        <p className="text-sm font-medium text-foreground font-['Montserrat',sans-serif]">
                          {tx.description || tx.type}
                        </p>
                        <p className="text-xs text-muted-foreground">{formatDate(tx.created_at)}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className={`text-sm font-bold font-['Montserrat',sans-serif] ${tx.amount > 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                        {tx.amount > 0 ? '+' : ''}{tx.amount}
                      </p>
                      <p className="text-xs text-muted-foreground">Bal: {tx.balance_after}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div>
            {isLoadingUsage ? (
              <div className="py-8 text-center text-sm text-muted-foreground">Loading usage...</div>
            ) : usageHistory.length === 0 ? (
              <div className="py-8 text-center">
                <Zap className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                  No usage yet. Credits used for content generation will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-0">
                {usageHistory.map(tx => (
                  <div key={tx.id} className="flex items-center justify-between py-3 border-b border-border/50 last:border-0">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-red-50 flex items-center justify-center">
                        <ArrowDownRight className="h-4 w-4 text-red-500" />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-foreground font-['Montserrat',sans-serif]">
                          {tx.description || 'Content generation'}
                        </p>
                        <p className="text-xs text-muted-foreground">{formatDate(tx.created_at)}</p>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-red-500 border-red-200 font-semibold">
                      {tx.amount} credit{Math.abs(tx.amount) !== 1 ? 's' : ''}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Invoices */}
      <div className="rounded-lg border bg-card p-6">
        <div className="flex items-center gap-3 mb-4">
          <FileText className="h-5 w-5 text-muted-foreground" />
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
            Invoices
          </h3>
        </div>
        <div className="bg-muted/50 rounded-lg p-6 text-center">
          <FileText className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            Invoices will be available here once Stripe billing is connected.
          </p>
        </div>
      </div>
    </div>
  )
}

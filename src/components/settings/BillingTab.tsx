'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { Zap, ArrowUpRight, ArrowDownRight, Receipt, Sparkles, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { CreditTransaction } from '@/types/database'
import { PRICING_TIERS } from '@/lib/credits/constants'

interface BillingTabProps {
  initialBalance: number | null
}

export function BillingTab({ initialBalance }: BillingTabProps) {
  const [balance, setBalance] = useState(initialBalance ?? 0)
  const [transactions, setTransactions] = useState<CreditTransaction[]>([])
  const [isLoadingTransactions, setIsLoadingTransactions] = useState(false)
  const [loadingTier, setLoadingTier] = useState<string | null>(null)
  const searchParams = useSearchParams()
  const router = useRouter()

  // Handle success/cancel redirect from Stripe
  useEffect(() => {
    const success = searchParams.get('success')
    const cancelled = searchParams.get('cancelled')

    if (success === 'true') {
      toast.success('Payment received! Your credits will appear shortly.')
      // Clean up URL params
      router.replace('/dashboard/settings?tab=billing')
      // Re-fetch balance after short delay (webhook race condition)
      setTimeout(async () => {
        try {
          const res = await fetch('/api/credits')
          if (res.ok) {
            const data = await res.json()
            setBalance(data.balance)
          }
        } catch { /* silent */ }
        fetchTransactions()
      }, 3000)
    } else if (cancelled === 'true') {
      toast('Purchase cancelled. No charges were made.')
      router.replace('/dashboard/settings?tab=billing')
    }
  }, [searchParams, router])

  useEffect(() => {
    fetchTransactions()
  }, [])

  const handleBuyCredits = useCallback(async (tierName: string) => {
    setLoadingTier(tierName)
    try {
      const res = await fetch('/api/checkout/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tierName }),
      })

      if (!res.ok) {
        const data = await res.json()
        toast.error(data.error || 'Failed to start checkout')
        return
      }

      const { url } = await res.json()
      if (url) {
        window.location.href = url
      }
    } catch {
      toast.error('Failed to start checkout')
    } finally {
      setLoadingTier(null)
    }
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
      <Card className="hover:shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:translate-y-0">
        <CardContent className="p-8 text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 mb-4">
          <Zap className="h-8 w-8 text-primary" />
        </div>
        <h3 className="font-display text-5xl font-bold text-foreground mb-1">
          {balance}
        </h3>
        <p className="text-muted-foreground font-sans mb-2">
          Credits Available
        </p>
        <p className="text-xs text-muted-foreground">Credits never expire</p>
        </CardContent>
      </Card>

      {/* Pricing Grid */}
      <Card className="hover:shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:translate-y-0">
        <CardHeader>
          <div className="flex items-center gap-3">
            <Sparkles className="h-5 w-5 text-primary" />
            <CardTitle className="font-display text-lg font-bold text-foreground">
              Buy Credits
            </CardTitle>
          </div>
          <CardDescription>
            1 credit = 1 second of 720p video. 1080p uses 2 credits per second.
          </CardDescription>
        </CardHeader>
        <CardContent>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          {PRICING_TIERS.map(tier => {
            const isPopular = 'isPopular' in tier && tier.isPopular
            return (
              <div
                key={tier.name}
                className={`relative rounded-lg border p-4 text-center transition-colors ${
                  isPopular
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                    : 'border-border bg-background'
                }`}
              >
                {isPopular && (
                  <Badge className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-primary text-white text-xs px-2 py-0.5">
                    Most Popular
                  </Badge>
                )}
                <p className="font-display text-sm font-bold text-foreground mt-1">
                  {tier.name}
                </p>
                <p className="font-display text-3xl font-bold text-foreground mt-2">
                  {tier.credits.toLocaleString()}
                </p>
                <p className="text-xs text-muted-foreground mb-1">credits</p>
                <p className="font-sans text-lg font-bold text-foreground">
                  ${tier.price}
                </p>
                <p className="text-xs text-muted-foreground mb-3">
                  ${tier.perCredit.toFixed(tier.perCredit < 0.2 ? 3 : 2)}/credit
                </p>
                <Button
                  variant={isPopular ? 'default' : 'outline'}
                  size="sm"
                  disabled={loadingTier !== null || balance + tier.credits > 100000}
                  onClick={() => handleBuyCredits(tier.name)}
                  className="w-full font-sans font-semibold"
                >
                  {loadingTier === tier.name ? (
                    <><Loader2 className="h-3 w-3 animate-spin mr-1" /> Processing...</>
                  ) : balance + tier.credits > 100000 ? (
                    'Exceeds Limit'
                  ) : (
                    'Buy Credits'
                  )}
                </Button>
              </div>
            )
          })}
        </div>

        <p className="text-xs text-muted-foreground text-center mt-4 font-sans">
          Secure payments via Stripe. Volume discounts from $0.25 to $0.17 per credit.
        </p>
        </CardContent>
      </Card>

      {/* Transaction History */}
      <Card className="hover:shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:translate-y-0">
        <CardHeader>
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Transaction History
          </CardTitle>
        </CardHeader>
        <CardContent>

        {isLoadingTransactions ? (
          <div className="py-8 text-center text-sm text-muted-foreground">Loading transactions...</div>
        ) : transactions.length === 0 ? (
          <div className="py-8 text-center">
            <Receipt className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
            <p className="text-sm text-muted-foreground font-sans">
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
                    <div className="w-8 h-8 rounded-full bg-destructive/5 flex items-center justify-center">
                      <ArrowDownRight className="h-4 w-4 text-destructive" />
                    </div>
                  )}
                  <div>
                    <p className="text-sm font-medium text-foreground font-sans">
                      {tx.description || tx.type}
                    </p>
                    <p className="text-xs text-muted-foreground">{formatDate(tx.created_at)}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className={`text-sm font-bold font-sans ${tx.amount > 0 ? 'text-emerald-600' : 'text-destructive'}`}>
                    {tx.amount > 0 ? '+' : ''}{tx.amount}
                  </p>
                  <p className="text-xs text-muted-foreground">Bal: {tx.balance_after}</p>
                </div>
              </div>
            ))}
          </div>
        )}
        </CardContent>
      </Card>
    </div>
  )
}

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowDownRight, ArrowUpRight, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AnimatedCreditCounter } from './AnimatedCreditCounter'
import { CreditPurchaseSheet } from './CreditPurchaseSheet'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { PRICING_TIERS } from '@/lib/credits/constants'
import type { CreditTransaction } from '@/types/database'
import { GenerationStatePanel } from '@/components/shared/GenerationStatePanel'

type PricingTier = (typeof PRICING_TIERS)[number]
const formatter = new Intl.NumberFormat('en-US')
const formatDate = (value: string) => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const PRE_CHECKOUT_BALANCE_KEY = 'a47:billing:pre-checkout-balance'

function consumePreCheckoutBalance(): number | null {
  const stored = sessionStorage.getItem(PRE_CHECKOUT_BALANCE_KEY)
  sessionStorage.removeItem(PRE_CHECKOUT_BALANCE_KEY)
  if (stored === null) return null
  const value = Number(stored)
  return Number.isFinite(value) && value >= 0 ? value : null
}

export function BillingTab() {
  const { balance: liveBalance, refresh } = useCreditBalance()
  const balance = liveBalance ?? 0
  const searchParams = useSearchParams()
  const router = useRouter()
  const [transactions, setTransactions] = useState<CreditTransaction[]>([])
  const [loadingTransactions, setLoadingTransactions] = useState(true)
  const [transactionError, setTransactionError] = useState<string | null>(null)
  const [selectedTier, setSelectedTier] = useState<PricingTier | null>(null)
  const [isCheckingOut, setIsCheckingOut] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [creditsAdded, setCreditsAdded] = useState<number | null>(null)
  const [animateCounter, setAnimateCounter] = useState(false)
  const previousBalance = useRef<number | null>(liveBalance)
  const preCheckoutBalance = useRef<number | null>(null)

  const fetchTransactions = useCallback(async () => {
    setLoadingTransactions(true)
    setTransactionError(null)
    try {
      const response = await fetch('/api/credits/transactions?limit=20')
      const data = await response.json().catch(() => ({})) as { transactions?: CreditTransaction[]; error?: string }
      if (!response.ok) { setTransactionError(data.error ?? 'Credit activity could not be loaded.'); return }
      setTransactions(data.transactions ?? [])
    } catch {
      setTransactionError('Credit activity could not be loaded.')
    } finally { setLoadingTransactions(false) }
  }, [])

  useEffect(() => { void fetchTransactions() }, [fetchTransactions])
  useEffect(() => {
    if (liveBalance === null) return
    const previous = previousBalance.current
    if (previous !== null && liveBalance > previous) {
      setAnimateCounter(true)
      void fetchTransactions()
      if (preCheckoutBalance.current !== null && liveBalance > preCheckoutBalance.current) {
        setCreditsAdded(liveBalance - preCheckoutBalance.current)
        preCheckoutBalance.current = null
      }
    }
    previousBalance.current = liveBalance
  }, [liveBalance, fetchTransactions])
  useEffect(() => {
    if (searchParams.get('success') === 'true') {
      const beforeCheckout = consumePreCheckoutBalance()
      if (beforeCheckout !== null) {
        if (liveBalance !== null && liveBalance > beforeCheckout) setCreditsAdded(liveBalance - beforeCheckout)
        else preCheckoutBalance.current = beforeCheckout
      }
      void refresh(); void fetchTransactions(); router.replace('/dashboard/settings?tab=billing')
    } else if (searchParams.get('cancelled') === 'true') {
      sessionStorage.removeItem(PRE_CHECKOUT_BALANCE_KEY)
      toast.message('Purchase cancelled. No charges were made.')
      router.replace('/dashboard/settings?tab=billing')
    }
  }, [searchParams, router, refresh, fetchTransactions])

  const confirmPurchase = async () => {
    if (!selectedTier || isCheckingOut) return
    setIsCheckingOut(true); setCheckoutError(null)
    try {
      const response = await fetch('/api/checkout/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tierName: selectedTier.name }) })
      const data = await response.json() as { url?: string; error?: string }
      if (!response.ok || !data.url) { setCheckoutError(data.error ?? 'Failed to start checkout'); return }
      if (typeof liveBalance === 'number' && Number.isFinite(liveBalance) && liveBalance >= 0) {
        sessionStorage.setItem(PRE_CHECKOUT_BALANCE_KEY, String(liveBalance))
      }
      window.location.href = data.url
    } catch { setCheckoutError('Failed to start checkout') } finally { setIsCheckingOut(false) }
  }

  return <div className="space-y-8">
    <section aria-labelledby="credit-balance-heading" className="border-b border-border pb-8"><p className="text-sm font-medium text-muted-foreground">Pay as you go</p><div className="mt-2 flex items-end gap-4"><AnimatedCreditCounter value={balance} animate={animateCounter} onAnimationComplete={() => setAnimateCounter(false)} /><span className="mb-1 text-lg text-muted-foreground">credits available</span></div>{creditsAdded && <p role="status" className="mt-4 border border-primary/20 bg-primary/5 px-4 py-3 text-sm font-medium text-foreground"><Zap className="mr-2 inline h-4 w-4 text-primary" aria-hidden="true" />Credits added: +{formatter.format(creditsAdded)}. Your balance is up to date.</p>}</section>
    <section aria-labelledby="credit-packages-heading"><div className="mb-4"><h3 id="credit-packages-heading" className="font-display text-2xl font-medium text-foreground">Credit packages</h3><p className="mt-1 text-sm text-muted-foreground">One-time purchases. Choose a package, then review it before checkout.</p></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{PRICING_TIERS.map((tier) => { const popular = 'isPopular' in tier && tier.isPopular; const overLimit = balance + tier.credits > 100000; return <article key={tier.name} className="relative border border-border bg-card p-4">{popular && <Badge className="absolute -top-3 left-4 rounded-sm">Most popular</Badge>}<p className="font-medium text-foreground">{tier.name}</p><p className="mt-4 font-display text-3xl font-medium text-foreground">{formatter.format(tier.credits)}</p><p className="text-sm text-muted-foreground">credits</p><p className="mt-4 text-lg font-semibold text-foreground">${tier.price}</p><p className="text-sm text-muted-foreground">${tier.perCredit.toFixed(tier.perCredit < 0.2 ? 3 : 2)} per credit</p><Button type="button" variant={popular ? 'default' : 'outline'} className="mt-5 min-h-11 w-full" disabled={overLimit} onClick={() => { setCheckoutError(null); setSelectedTier(tier) }}>{overLimit ? 'Exceeds limit' : `Choose ${tier.name}`}</Button></article> })}</div></section>
    {transactionError && <GenerationStatePanel status="failed" errorMessage={transactionError} onRetry={() => void fetchTransactions()} retryLabel="Retry activity" />}
    <section aria-labelledby="credit-activity-heading"><h3 id="credit-activity-heading" className="font-display text-2xl font-medium text-foreground">Recent activity</h3><div className="mt-4 border-y border-border">{loadingTransactions ? <p className="px-4 py-8 text-sm text-muted-foreground">Loading activity…</p> : transactions.length === 0 ? <p className="px-4 py-8 text-sm text-muted-foreground">No credit activity yet.</p> : transactions.map((transaction) => <div key={transaction.id} className="flex items-center justify-between gap-4 border-b border-border px-4 py-4 last:border-0"><div className="flex min-w-0 items-center gap-3">{transaction.amount > 0 ? <ArrowUpRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <ArrowDownRight className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />}<div><p className="text-sm font-medium text-foreground">{transaction.description || transaction.type}</p><p className="text-xs text-muted-foreground">{formatDate(transaction.created_at)}</p></div></div><div className="text-right"><p className={transaction.amount > 0 ? 'text-sm font-semibold text-primary' : 'text-sm font-semibold text-destructive'}>{transaction.amount > 0 ? '+' : ''}{transaction.amount}</p><p className="text-xs text-muted-foreground">{formatter.format(transaction.balance_after)} total</p></div></div>)}</div></section>
    {selectedTier && <CreditPurchaseSheet open onOpenChange={(open) => { if (!open && !isCheckingOut) { setSelectedTier(null); setCheckoutError(null) } }} tier={selectedTier} balance={balance} onConfirm={() => void confirmPurchase()} isSubmitting={isCheckingOut} error={checkoutError} />}
  </div>
}

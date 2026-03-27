'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { motion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { Zap, ArrowUpRight, ArrowDownRight, Receipt, Sparkles, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { AnimatedCreditCounter } from './AnimatedCreditCounter'
import { useReducedMotion } from '@/hooks/useReducedMotion'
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
  const [shouldAnimateCounter, setShouldAnimateCounter] = useState(false)
  const [celebrationCredits, setCelebrationCredits] = useState<number | null>(null)
  const [showPoweredUp, setShowPoweredUp] = useState(false)
  const [zapBurst, setZapBurst] = useState(false)
  const searchParams = useSearchParams()
  const router = useRouter()
  const reducedMotion = useReducedMotion()
  const zapRef = useRef<HTMLDivElement>(null)
  const previousBalanceRef = useRef(initialBalance ?? 0)

  // Poll for updated balance after Stripe purchase (webhook can take 3-15s)
  const pollForBalance = useCallback(async () => {
    const maxAttempts = 5
    const intervalMs = 3000

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await new Promise(r => setTimeout(r, intervalMs))
      try {
        const res = await fetch('/api/credits')
        if (res.ok) {
          const data = await res.json()
          const newBalance = data.balance
          if (newBalance !== previousBalanceRef.current) {
            const added = newBalance - previousBalanceRef.current
            setCelebrationCredits(added > 0 ? added : null)
            setShouldAnimateCounter(true)
            setBalance(newBalance)
            fetchTransactions()
            return
          }
        }
      } catch {
        // Continue polling
      }
    }

    // Webhook didn't arrive in time — show toast as fallback
    toast.success('Payment received! Your credits will appear shortly.')
    fetchTransactions()
  }, [])

  // Handle success/cancel redirect from Stripe
  useEffect(() => {
    const success = searchParams.get('success')
    const cancelled = searchParams.get('cancelled')

    if (success === 'true') {
      router.replace('/dashboard/settings?tab=billing')
      pollForBalance()
    } else if (cancelled === 'true') {
      toast('Purchase cancelled. No charges were made.')
      router.replace('/dashboard/settings?tab=billing')
    }
  }, [searchParams, router, pollForBalance])

  useEffect(() => {
    fetchTransactions()
  }, [])

  const handleCounterComplete = useCallback(() => {
    setShouldAnimateCounter(false)
    previousBalanceRef.current = balance

    // Fire celebration effects
    setZapBurst(true)
    setShowPoweredUp(true)

    // Confetti burst
    if (!reducedMotion) {
      try {
        import('canvas-confetti').then(({ default: confetti }) => {
          confetti({
            particleCount: 60,
            spread: 70,
            origin: { x: 0.5, y: 0.3 },
            colors: ['#FF3C51', '#FFD600', '#FFFFFF'],
            disableForReducedMotion: true,
          })
        })
      } catch {
        // Confetti is enhancement-only, fail silently
      }
    }

    // Reset burst after animation
    setTimeout(() => setZapBurst(false), 500)
    // Dismiss powered up message after 3s
    setTimeout(() => setShowPoweredUp(false), 3000)
  }, [balance, reducedMotion])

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
        <div
          ref={zapRef}
          className={`inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 mb-4 billing-zap-glow ${zapBurst ? 'billing-zap-burst' : ''}`}
        >
          <Zap className="h-8 w-8 text-primary" />
        </div>
        <div className="mb-1">
          <AnimatedCreditCounter
            value={balance}
            animate={shouldAnimateCounter}
            onAnimationComplete={handleCounterComplete}
          />
        </div>
        <p className="text-muted-foreground font-sans mb-2">
          Credits Available
        </p>

        {/* Powered Up message */}
        {showPoweredUp && celebrationCredits && (
          <motion.p
            className="text-sm font-bold text-primary font-sans"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
          >
            Powered up! +{celebrationCredits.toLocaleString()} credits
          </motion.p>
        )}

        {!showPoweredUp && (
          <p className="text-xs text-muted-foreground">Credits never expire</p>
        )}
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
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/20 billing-shimmer-border'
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
                <motion.div
                  whileTap={reducedMotion ? undefined : { scale: 0.95 }}
                  transition={{ duration: 0.15 }}
                >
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
                </motion.div>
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

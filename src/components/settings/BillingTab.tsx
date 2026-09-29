'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Zap } from 'lucide-react'
import { motion } from 'motion/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AnimatedCreditCounter } from './AnimatedCreditCounter'
import { CreditPurchaseSheet } from './CreditPurchaseSheet'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { PRICING_TIERS } from '@/lib/credits/constants'
import { PackCard } from '@/components/account/pack-card'

type PricingTier = (typeof PRICING_TIERS)[number]
const formatter = new Intl.NumberFormat('en-US')
const PRE_CHECKOUT_BALANCE_KEY = 'a47:billing:pre-checkout-balance'

function consumePreCheckoutBalance(): number | null {
  const stored = sessionStorage.getItem(PRE_CHECKOUT_BALANCE_KEY)
  sessionStorage.removeItem(PRE_CHECKOUT_BALANCE_KEY)
  if (stored === null) return null
  const value = Number(stored)
  return Number.isFinite(value) && value >= 0 ? value : null
}

export function BillingTab({ appearance = 'live' }: { appearance?: 'live' | 'new-direction' } = {}) {
  const { balance: liveBalance, refresh } = useCreditBalance()
  const balance = liveBalance ?? 0
  const searchParams = useSearchParams()
  const router = useRouter()
  const reducedMotion = useReducedMotion()
  const [selectedTier, setSelectedTier] = useState<PricingTier | null>(null)
  const [isCheckingOut, setIsCheckingOut] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [creditsAdded, setCreditsAdded] = useState<number | null>(null)
  const [animateCounter, setAnimateCounter] = useState(false)
  const previousBalance = useRef<number | null>(liveBalance)
  const preCheckoutBalance = useRef<number | null>(null)

  useEffect(() => {
    if (liveBalance === null) return
    const previous = previousBalance.current
    if (previous !== null && liveBalance > previous) {
      setAnimateCounter(true)
      if (preCheckoutBalance.current !== null && liveBalance > preCheckoutBalance.current) {
        setCreditsAdded(liveBalance - preCheckoutBalance.current)
        preCheckoutBalance.current = null
      }
    }
    previousBalance.current = liveBalance
  }, [liveBalance])
  useEffect(() => {
    if (searchParams.get('success') === 'true') {
      const beforeCheckout = consumePreCheckoutBalance()
      if (beforeCheckout !== null) {
        if (liveBalance !== null && liveBalance > beforeCheckout) {
          setCreditsAdded(liveBalance - beforeCheckout)
        } else {
          preCheckoutBalance.current = beforeCheckout
        }
      }
      void refresh()
      router.replace('/dashboard/settings?tab=billing')
    } else if (searchParams.get('cancelled') === 'true') {
      sessionStorage.removeItem(PRE_CHECKOUT_BALANCE_KEY)
      toast.message('Purchase cancelled. No charges were made.')
      router.replace('/dashboard/settings?tab=billing')
    }
  }, [searchParams, router, refresh])

  const confirmPurchase = async () => {
    if (!selectedTier || isCheckingOut) return
    setIsCheckingOut(true)
    setCheckoutError(null)
    try {
      const response = await fetch('/api/checkout/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tierName: selectedTier.name }),
      })
      const data = await response.json() as { url?: string; error?: string }
      if (!response.ok || !data.url) {
        setCheckoutError(data.error ?? 'Failed to start checkout')
        return
      }
      if (typeof liveBalance === 'number' && Number.isFinite(liveBalance) && liveBalance >= 0) {
        sessionStorage.setItem(PRE_CHECKOUT_BALANCE_KEY, String(liveBalance))
      }
      window.location.href = data.url
    } catch {
      setCheckoutError('Failed to start checkout')
    } finally {
      setIsCheckingOut(false)
    }
  }

  const purchaseSheet = selectedTier && (
    <CreditPurchaseSheet
      open
      onOpenChange={(open) => {
        if (!open && !isCheckingOut) {
          setSelectedTier(null)
          setCheckoutError(null)
        }
      }}
      tier={selectedTier}
      balance={balance}
      onConfirm={() => void confirmPurchase()}
      isSubmitting={isCheckingOut}
      error={checkoutError}
      appearance={appearance}
    />
  )

  // Creator New Direction, S4 (Plan & credits) + S5/S6. Same checkout, success and cancel handling as below.
  if (appearance === 'new-direction') {
    return (
      <div className="flex flex-col gap-10">
        <section aria-labelledby="credit-balance-heading" className="flex flex-wrap items-center gap-6 rounded-card border border-border bg-card p-6">
          <div className="flex items-end gap-3">
            <AnimatedCreditCounter value={balance} animate={animateCounter} onAnimationComplete={() => setAnimateCounter(false)} />
            <span className="type-body-md mb-1 text-muted-foreground">credits available</span>
          </div>
          <div className="min-w-0 flex-1">
            <p id="credit-balance-heading" className="type-title-md text-foreground">Pay as you go</p>
            <p className="type-body-sm text-muted-foreground">No subscription. Buy a pack when you need one.</p>
          </div>
          {creditsAdded && (
            <p role="status" className="type-body-sm w-full rounded-control bg-accent px-4 py-3 text-foreground">
              <Zap className="mr-2 inline size-4 text-primary" aria-hidden="true" />
              Credits added: +{formatter.format(creditsAdded)}. Your balance is up to date.
            </p>
          )}
        </section>

        <section aria-labelledby="credit-packages-heading" className="flex flex-col gap-4">
          <div>
            <h3 id="credit-packages-heading" className="type-heading-md text-foreground">Choose a pack</h3>
            <p className="type-body-sm mt-1 text-muted-foreground">One-time purchase. Review it before secure checkout with Stripe.</p>
          </div>
          <ul role="list" aria-label="Credit packages" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {PRICING_TIERS.map((tier) => (
              <li key={tier.name} className="min-w-0">
                <PackCard
                  name={tier.name}
                  credits={tier.credits}
                  price={tier.price}
                  perCredit={tier.perCredit}
                  bestValue={'isPopular' in tier && Boolean(tier.isPopular)}
                  selected={selectedTier?.name === tier.name}
                  disabled={balance + tier.credits > 100000}
                  onChoose={() => {
                    setCheckoutError(null)
                    setSelectedTier(tier)
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
        {purchaseSheet}
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <section
        aria-labelledby="credit-balance-heading"
        className="rounded-xl border border-primary/15 bg-primary/5 p-5 sm:p-6"
      >
        <p id="credit-balance-heading" className="text-sm font-medium text-muted-foreground">
          Pay as you go
        </p>
        <div className="mt-2 flex items-end gap-4">
          <AnimatedCreditCounter
            value={balance}
            animate={animateCounter}
            onAnimationComplete={() => setAnimateCounter(false)}
          />
          <span className="mb-1 text-lg text-muted-foreground">credits available</span>
        </div>
        {creditsAdded && (
          <p
            role="status"
            className="mt-4 rounded-lg border border-primary/20 bg-background/70 px-4 py-3 text-sm font-medium text-foreground"
          >
            <Zap className="mr-2 inline h-4 w-4 text-primary" aria-hidden="true" />
            Credits added: +{formatter.format(creditsAdded)}. Your balance is up to date.
          </p>
        )}
      </section>

      <section aria-labelledby="credit-packages-heading">
        <div className="mb-4">
          <h3 id="credit-packages-heading" className="font-sans text-2xl font-semibold tracking-tight text-foreground">
            Credit packages
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            One-time purchases. Choose a package, then review it before checkout.
          </p>
        </div>
        <div role="list" aria-label="Credit packages" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PRICING_TIERS.map((tier, index) => {
            const popular = 'isPopular' in tier && tier.isPopular
            const overLimit = balance + tier.credits > 100000

            return (
              <motion.article
                role="listitem"
                key={tier.name}
                data-credit-package={tier.name}
                className="group relative isolate flex min-h-full flex-col rounded-xl border border-border bg-card p-5 shadow-sm transition-[border-color,box-shadow] duration-200 focus-within:border-primary/45 focus-within:shadow-[0_14px_32px_-20px_hsl(var(--primary)/0.65)] hover:border-primary/35 hover:shadow-[0_14px_32px_-20px_hsl(var(--primary)/0.65)]"
                initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={reducedMotion ? undefined : { y: -3, transition: { duration: 0.18, delay: 0 } }}
                whileTap={reducedMotion ? undefined : { scale: 0.985, transition: { duration: 0.12, delay: 0 } }}
                transition={{ duration: 0.22, delay: reducedMotion ? 0 : index * 0.055, ease: 'easeOut' }}
                onPointerMove={(event) => {
                  if (reducedMotion) return
                  const bounds = event.currentTarget.getBoundingClientRect()
                  event.currentTarget.style.setProperty('--spotlight-x', `${event.clientX - bounds.left}px`)
                  event.currentTarget.style.setProperty('--spotlight-y', `${event.clientY - bounds.top}px`)
                }}
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100"
                  style={{ background: 'radial-gradient(260px circle at var(--spotlight-x, 50%) var(--spotlight-y, 45%), hsl(var(--primary) / 0.10), transparent 68%)' }}
                />
                {popular && (
                  <Badge className="absolute -top-3 left-4 z-10 rounded-full">Most popular</Badge>
                )}
                <p className="font-medium text-foreground">{tier.name}</p>
                <p
                  data-testid={`credit-amount-${tier.name}`}
                  className="mt-4 font-sans text-3xl font-bold tracking-tight text-foreground tabular-nums transition-transform duration-200 motion-reduce:transition-none group-hover:scale-[1.02] group-focus-within:scale-[1.02]"
                >
                  {formatter.format(tier.credits)}
                </p>
                <p className="text-sm text-muted-foreground">credits</p>
                <p className="mt-4 font-sans text-lg font-semibold text-foreground tabular-nums transition-transform duration-200 motion-reduce:transition-none group-hover:scale-[1.02] group-focus-within:scale-[1.02]">${tier.price}</p>
                <p className="text-sm text-muted-foreground">
                  ${tier.perCredit.toFixed(tier.perCredit < 0.2 ? 3 : 2)} per credit
                </p>
                <Button
                  type="button"
                  variant={popular ? 'default' : 'outline'}
                  className="mt-auto min-h-11 w-full"
                  disabled={overLimit}
                  onClick={() => {
                    setCheckoutError(null)
                    setSelectedTier(tier)
                  }}
                >
                  {overLimit ? 'Exceeds limit' : `Choose ${tier.name}`}
                </Button>
              </motion.article>
            )
          })}
        </div>
      </section>

      {selectedTier && (
        <CreditPurchaseSheet
          open
          onOpenChange={(open) => {
            if (!open && !isCheckingOut) {
              setSelectedTier(null)
              setCheckoutError(null)
            }
          }}
          tier={selectedTier}
          balance={balance}
          onConfirm={() => void confirmPurchase()}
          isSubmitting={isCheckingOut}
          error={checkoutError}
        />
      )}
    </div>
  )
}

'use client'

/**
 * Settings → Billing (ENG-1143): the plan, extra usage and auto-reload.
 *
 * - No plan: the four monthly plans. Choosing one goes to Stripe Checkout through
 *   POST /api/checkout/session; promo codes are typed on Stripe's page.
 * - A plan: what it is, when it renews, and "Manage plan" (the Stripe customer portal: switch plan,
 *   cancel, update card). A failed payment pauses the weekly usage until an invoice is paid.
 * - Extra usage ($20 / $50 / $100 / $500, valid 12 months) for people on a plan, and auto-reload
 *   ($20 at a time, up to a monthly cap).
 *
 * Usage numbers come from CreditBalanceProvider; plan state from GET /api/billing.
 *
 * ENG-1637 (Andre, 24 Oct 2026): the week is a % bar, never a dollar amount — "$3.75 of usage a
 * week" reads as $15 of a $19 plan. Plans compare with Free instead ("About 4× the usage of Free").
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { formatUsageDollars } from '@/lib/usage/prices'
import { STAFF_UNLIMITED_BALANCE } from '@/lib/usage/usage-snapshot'
import { WeekUsageRows } from '@/components/usage/WeekUsageRows'
import {
  AUTO_RELOAD_AMOUNT_CENTS,
  AUTO_RELOAD_DEFAULT_CAP_CENTS,
  AUTO_RELOAD_THRESHOLD_CENTS,
  EXTRA_USAGE_AMOUNTS_USD,
  EXTRA_USAGE_CEILING_CENTS,
  EXTRA_USAGE_VALID_MONTHS,
  OFFERED_PLANS,
  WALL_OFFER_PERCENT_OFF,
  WALL_OFFER_PLAN,
  isOfferedPlan,
  wallOfferFirstMonthCents,
  wallOfferTimeLeft,
  isPaidPlan,
  paidPlanInfo,
  usageTimesFree,
  usageVsFreeLabel,
  type ExtraUsageAmountUsd,
  type BillingInterval,
  type PaidPlan,
} from '@/lib/billing/plans'
import type { BillingStatus } from '@/lib/billing/status-types'
import { PlainButton } from '@/components/ui/plain-button'
import { Chip } from '@/components/ui/chip'
import { useRadioGroup } from '@/hooks/use-radio-group'
import { setAnalyticsPlan, trackEvent, trackEventBeforeLeaving, trackEventOnce } from '@/lib/analytics/gtag'
import { PLANS as PRICING_PLANS } from '@/components/pricing/pricing-content'


const PROMO_CODE_HINT = 'Have a promo code? You can enter it on the payment page.'
const PLAN_LOAD_TIMEOUT_MS = 10_000

type PlanLoadResult =
  | { ok: true; data: BillingStatus }
  | { ok: false; retryable: boolean }

function planLoadFailed(error: unknown): PlanLoadResult {
  const name = error instanceof DOMException ? error.name : ''
  const retryable = name === 'TimeoutError' || name === 'AbortError' || error instanceof TypeError
  return { ok: false, retryable }
}

async function loadPlanOnce(): Promise<PlanLoadResult> {
  let response: Response
  try {
    response = await fetch('/api/billing', { signal: AbortSignal.timeout(PLAN_LOAD_TIMEOUT_MS) })
  } catch (error) {
    return planLoadFailed(error)
  }
  if (!response.ok) return { ok: false, retryable: response.status >= 500 }
  try {
    const data = await response.json() as BillingStatus
    return { ok: true, data }
  } catch {
    return { ok: false, retryable: true }
  }
}

const BILLING_INTERVALS: readonly BillingInterval[] = ['month', 'year']

function usd(cents: number): string {
  return cents % 100 === 0 ? `$${(cents / 100).toLocaleString('en-US')}` : formatUsageDollars(cents)
}

function shortDate(iso: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
}

async function postForUrl(path: string, body?: unknown): Promise<{ url?: string; error?: string }> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({})) as { url?: string; error?: string; message?: string }
  // An access refusal's `error` is a code ("Forbidden"); its reason is in `message` (ENG-2323).
  if (!response.ok || !data.url) return { error: data.message ?? data.error ?? 'Something went wrong. Try again.' }
  return { url: data.url }
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-card border border-border bg-card p-5 sm:p-6">
      <h3 id={id} className="font-sans text-xl font-semibold tracking-tight text-foreground">{title}</h3>
      {children}
    </section>
  )
}

/**
 * ENG-2251: what a plan makes in a week, from the pricing page's examples ("About 37 images or
 * 11 short videos a week"), so the card says more than "About 10× the usage of Free".
 */
function weeklyExamplesLabel(planLabel: string): string | null {
  const weekly = PRICING_PLANS.find((p) => p.name === planLabel)?.weekly
  return weekly ? `About ${weekly.images} images or ${weekly.short} short videos a week` : null
}

export function BillingTab() {
  const { balance: liveBalance, usage, refresh } = useCreditBalance()
  const searchParams = useSearchParams()
  const router = useRouter()
  const [billing, setBilling] = useState<BillingStatus | null>(null)
  const [loadError, setLoadError] = useState(false)
  // ENG-2251: "See plans" links arrive with ?plan=editor, so that plan is already picked.
  // ENG-2257: monthly, or yearly at 2 months free.
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('month')
  const { getRadioProps: getIntervalProps } = useRadioGroup<BillingInterval>({
    options: BILLING_INTERVALS,
    value: billingInterval,
    onChange: (next) => { setBillingInterval(next); setError(null) },
    pickOnArrow: true,
  })
  const [selectedPlan, setSelectedPlan] = useState<PaidPlan | null>(() => {
    // Not on the way back from Stripe: its success URL also carries ?plan= (ENG-2252).
    if (searchParams.get('success') || searchParams.get('cancelled')) return null
    const fromLink = searchParams.get('plan')
    return isOfferedPlan(fromLink) ? fromLink : null
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadOn, setReloadOn] = useState(false)
  const [capUsd, setCapUsd] = useState(String(AUTO_RELOAD_DEFAULT_CAP_CENTS / 100))
  const [reloadMessage, setReloadMessage] = useState<string | null>(null)

  const isStaff = usage?.isStaff === true || liveBalance === STAFF_UNLIMITED_BALANCE
  const extraCents = billing?.extraCents ?? usage?.extraCents ?? 0
  const loadGeneration = useRef(0)

  const loadBilling = useCallback(async () => {
    const generation = ++loadGeneration.current
    setLoadError(false)
    let result = await loadPlanOnce()
    if (!result.ok && result.retryable && generation === loadGeneration.current) {
      result = await loadPlanOnce()
    }
    if (generation !== loadGeneration.current) return
    if (!result.ok) {
      setLoadError(true)
      return
    }
    setBilling(result.data)
    setReloadOn(result.data.autoReload.enabled)
    setCapUsd(String(Math.round(result.data.autoReload.monthlyCapCents / 100)))
    setLoadError(false)
  }, [])

  useEffect(() => { void loadBilling() }, [loadBilling])

  // ENG-2252: someone without a plan saw the plan cards — once a day per browser.
  const seesPlans = billing !== null && usage !== null && billing.planState !== 'active' && billing.planState !== 'paused' && !isStaff
  useEffect(() => {
    if (seesPlans) trackEventOnce('view_plans', new Date().toISOString().slice(0, 10), usage?.plan ? { plan: usage.plan } : {})
  }, [seesPlans, usage?.plan])

  useEffect(() => {
    const success = searchParams.get('success')
    if (success) {
      if (success === 'plan') {
        // No value: a promo code can change what was charged, and the page can't see it.
        // The Checkout Session id makes it once per purchase and lets GA de-duplicate it.
        const plan = searchParams.get('plan')
        const sessionId = searchParams.get('session_id')
        if (isPaidPlan(plan) && sessionId) {
          trackEventOnce('purchase', sessionId, { plan, transaction_id: sessionId })
          setAnalyticsPlan(plan)
        }
      }
      toast.message(success === 'plan' ? 'Thanks — your plan is starting. It can take a few seconds to show.' : 'Thanks — your extra usage is on its way.')
      void refresh()
      void loadBilling()
      router.replace('/dashboard/settings?tab=billing')
    } else if (searchParams.get('cancelled') === 'true') {
      trackEvent('checkout_cancelled')
      toast.message('Checkout cancelled. No charges were made.')
      router.replace('/dashboard/settings?tab=billing')
    }
  }, [searchParams, router, refresh, loadBilling])

  const go = async (key: string, path: string, body?: unknown, onCheckoutUrl?: () => Promise<void>) => {
    if (busy) return
    setBusy(key)
    setError(null)
    try {
      const result = await postForUrl(path, body)
      if (result.error) setError(result.error)
      else if (result.url) {
        await onCheckoutUrl?.()
        window.location.href = result.url
      }
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const saveAutoReload = async () => {
    if (busy) return
    setBusy('auto-reload')
    setReloadMessage(null)
    try {
      const response = await fetch('/api/billing/auto-reload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: reloadOn, monthlyCapUsd: Number(capUsd) }),
      })
      const data = await response.json().catch(() => ({})) as { error?: string; message?: string }
      setReloadMessage(response.ok ? 'Saved.' : data.message ?? data.error ?? 'Could not save auto-reload.')
      if (response.ok) void loadBilling()
    } catch {
      setReloadMessage('Could not save auto-reload.')
    } finally {
      setBusy(null)
    }
  }

  const hasPlan = billing?.planState === 'active' || billing?.planState === 'paused'
  const currentPlan = billing?.subscribedPlan ? paidPlanInfo(billing.subscribedPlan) : null
  const selected = selectedPlan ? paidPlanInfo(selectedPlan) : null
  // ENG-2255: the wall offer, when the server says it is open for this person.
  const wallOffer = !hasPlan ? billing?.wallOffer ?? null : null
  // The offer halves the first MONTH, so it applies to monthly Editor only.
  const offerApplies = Boolean(wallOffer && selected?.plan === WALL_OFFER_PLAN && billingInterval === 'month')
  const yearly = billingInterval === 'year'
  const priceFor = (p: { monthlyCents: number; yearlyCents: number | null }) => (yearly && p.yearlyCents ? p.yearlyCents : p.monthlyCents)

  return (
    <div className="flex flex-col gap-6">
      <Section id="usage-heading" title="Usage">
        {isStaff ? (
          <p className="text-sm text-muted-foreground">Staff — unlimited. Every charge is still recorded.</p>
        ) : (
          <WeekUsageRows usage={usage} extraCents={extraCents} />
        )}
        {billing?.nextExpiry && (
          <p className="text-sm text-muted-foreground">
            {formatUsageDollars(billing.nextExpiry.cents)} of extra usage expires on {shortDate(billing.nextExpiry.at)}.
          </p>
        )}
      </Section>

      <Section id="plan-heading" title="Plan">
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-destructive">Couldn&apos;t load your plan.</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => void loadBilling()}>
              Try again
            </Button>
          </div>
        )}
        {!billing && !loadError ? (
          <p className="text-sm text-muted-foreground">Loading your plan…</p>
        ) : hasPlan && currentPlan ? (
          <div className="flex flex-col gap-3">
            <p className="text-base text-foreground">
              <span className="font-semibold">{currentPlan.label}</span> · {billing?.billingInterval === 'year' && currentPlan.yearlyCents ? `${usd(currentPlan.yearlyCents)} a year` : `${usd(currentPlan.monthlyCents)} a month`} · about {usageTimesFree(currentPlan.plan)}× the usage of Free
            </p>
            {billing?.planState === 'paused' ? (
              <p role="alert" className="text-sm text-destructive">
                Your last payment didn&apos;t go through, so your weekly usage is paused. Update your card in Manage plan. Extra usage you bought still works.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {billing?.cancelAtPeriodEnd
                  ? `Ends on ${shortDate(billing.currentPeriodEnd) ?? 'the end of this period'}.`
                  : `Renews on ${shortDate(billing?.currentPeriodEnd ?? null) ?? 'your next billing date'}.`}
              </p>
            )}
            <div>
              <Button type="button" className="min-h-11" disabled={busy !== null} onClick={() => void go('portal', '/api/billing/portal')}>
                {busy === 'portal' ? 'Opening…' : 'Manage plan'}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">Switch plans, update your card, see invoices or cancel.</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {usage?.plan === 'free' && (
              <p className="text-base text-foreground"><span className="font-semibold">Free</span> · a little usage every week</p>
            )}
            <p className="text-sm text-muted-foreground">
              One plan per person, billed monthly or yearly (2 months free). Your week starts the day your plan starts.{' '}
              <Link href="/pricing" className="font-medium underline underline-offset-2">Compare plans</Link>
            </p>
            {/* The offer halves the first month, so it shows only while Monthly is picked. */}
            {wallOffer && !yearly && (
              <div role="status" className="rounded-xl border border-primary/40 bg-accent p-4 text-sm text-foreground">
                <p className="font-semibold">
                  {WALL_OFFER_PERCENT_OFF}% off your first month of {paidPlanInfo(WALL_OFFER_PLAN).label}: {usd(wallOfferFirstMonthCents())}, then {usd(paidPlanInfo(WALL_OFFER_PLAN).monthlyCents)}/month.
                </p>
                <p className="mt-1 text-muted-foreground">
                  Ends in {wallOfferTimeLeft(wallOffer.endsAt)}.{' '}
                  {selected?.plan !== WALL_OFFER_PLAN && (
                    <PlainButton type="button" className="font-medium text-primary underline underline-offset-2" onClick={() => { setSelectedPlan(WALL_OFFER_PLAN); setError(null) }}>
                      Pick {paidPlanInfo(WALL_OFFER_PLAN).label}
                    </PlainButton>
                  )}
                </p>
              </div>
            )}
            <div role="radiogroup" aria-label="Billing" className="flex gap-2">
              {BILLING_INTERVALS.map((value) => (
                <Chip
                  key={value}
                  kind="option"
                  selected={billingInterval === value}
                  {...getIntervalProps(value)}
                >
                  {value === 'month' ? 'Monthly' : 'Yearly · 2 months free'}
                </Chip>
              ))}
            </div>
            <ul role="list" aria-label="Plans" className="grid gap-3 sm:grid-cols-3">
              {OFFERED_PLANS.map((p) => (
                <li key={p.plan} className="min-w-0">
                  <PlainButton
                    type="button"
                    data-plan={p.plan}
                    aria-pressed={selectedPlan === p.plan}
                    onClick={() => { setSelectedPlan(p.plan); setError(null) }}
                    className={cn(
                      'flex h-full w-full flex-col gap-1 rounded-xl border p-4 text-left transition-colors',
                      selectedPlan === p.plan ? 'border-primary bg-accent' : 'border-border bg-card hover:border-primary/40',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                    )}
                  >
                    <span className="font-semibold text-foreground">{p.label}</span>
                    <span className="font-sans text-2xl font-bold tabular-nums text-foreground">{usd(priceFor(p))}<span className="text-sm font-normal text-muted-foreground"> {yearly && p.yearlyCents ? '/year' : '/month'}</span></span>
                    {weeklyExamplesLabel(p.label) && <span className="text-sm text-foreground">{weeklyExamplesLabel(p.label)}</span>}
                    <span className="text-sm text-muted-foreground">{usageVsFreeLabel(p.plan)}</span>
                  </PlainButton>
                </li>
              ))}
            </ul>
            {selected && (
              <div className="flex flex-col items-start gap-2">
                <Button
                  type="button"
                  className="min-h-11"
                  disabled={busy !== null}
                  onClick={() => void go('plan', '/api/checkout/session', {
                    kind: 'plan',
                    plan: selected.plan,
                    ...(yearly ? { interval: 'year' } : {}),
                    ...(offerApplies ? { offer: 'wall' } : {}),
                  }, () =>
                    // Only once Stripe gave a checkout page, so a refused checkout is not counted.
                    trackEventBeforeLeaving('begin_checkout', {
                      plan: selected.plan,
                      value: (offerApplies ? wallOfferFirstMonthCents() : priceFor(selected)) / 100,
                      currency: 'USD',
                      interval: billingInterval,
                      ...(offerApplies ? { offer: 'wall' } : {}),
                    }))}
                >
                  {busy === 'plan'
                    ? 'Opening checkout…'
                    : offerApplies
                      ? `Continue to secure payment — ${usd(wallOfferFirstMonthCents())} first month`
                      : yearly
                        ? `Continue to secure payment — ${usd(priceFor(selected))}/year`
                        : `Continue to secure payment — ${usd(selected.monthlyCents)}/month`}
                </Button>
                {!offerApplies && <p className="text-sm text-muted-foreground">{PROMO_CODE_HINT}</p>}
              </div>
            )}
          </div>
        )}
      </Section>

      <Section id="extra-usage-heading" title="Extra usage">
        <p className="text-sm text-muted-foreground">
          Used only after your weekly usage runs out. $1 buys $1 of usage, valid {EXTRA_USAGE_VALID_MONTHS} months.
        </p>
        {billing?.canBuyExtraUsage ? (
          <ul role="list" aria-label="Extra usage amounts" className="flex flex-wrap gap-3">
            {EXTRA_USAGE_AMOUNTS_USD.map((amount: ExtraUsageAmountUsd) => {
              const overLimit = extraCents + amount * 100 > EXTRA_USAGE_CEILING_CENTS
              return (
                <li key={amount}>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 min-w-24"
                    disabled={busy !== null || overLimit}
                    onClick={() => void go(`extra-${amount}`, '/api/checkout/session', { kind: 'extra_usage', amountUsd: amount })}
                  >
                    {overLimit ? 'Over limit' : `Buy $${amount}`}
                  </Button>
                </li>
              )
            })}
          </ul>
        ) : billing ? (
          <p className="text-sm text-muted-foreground">Extra usage is for people on a plan. Choose a plan first.</p>
        ) : null}
        {billing?.canBuyExtraUsage && (
          <p className="text-sm text-muted-foreground">{PROMO_CODE_HINT}</p>
        )}
      </Section>

      {billing?.planState === 'active' && (
        <Section id="auto-reload-heading" title="Auto-reload">
          <p className="text-sm text-muted-foreground">
            When your week is used up and extra usage drops below {usd(AUTO_RELOAD_THRESHOLD_CENTS)}, buy {usd(AUTO_RELOAD_AMOUNT_CENTS)} of extra usage on your saved card, up to a monthly limit.
          </p>
          {billing.autoReload.disabledReason && !billing.autoReload.enabled && (
            <p role="alert" className="text-sm text-destructive">{billing.autoReload.disabledReason}</p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={reloadOn} onChange={(event) => setReloadOn(event.target.checked)} className="size-4" />
              Auto-reload on
            </label>
            <label className="flex flex-col gap-1 text-sm text-foreground">
              Monthly limit ($)
              <input
                type="number"
                inputMode="numeric"
                min={20}
                max={10000}
                step={1}
                value={capUsd}
                onChange={(event) => setCapUsd(event.target.value)}
                className="min-h-11 w-32 rounded-md border border-input bg-background px-3 text-sm"
              />
            </label>
            <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null} onClick={() => void saveAutoReload()}>
              {busy === 'auto-reload' ? 'Saving…' : 'Save'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            This month: {usd(billing.autoReload.spentThisMonthCents)} of {usd(billing.autoReload.monthlyCapCents)}.
          </p>
          {reloadMessage && <p role="status" className="text-sm text-foreground">{reloadMessage}</p>}
        </Section>
      )}

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

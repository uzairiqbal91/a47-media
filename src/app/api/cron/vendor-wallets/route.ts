/**
 * ENG-731 — vendor-wallet tracker, every 6 hours (04, 10, 16, 22 UTC — ENG-1321).
 *
 * Prepaid remaining: OpenRouter, Fal (Admin FAL_BILLING_KEY), Apify monthly cap, Monid wallet, Topaz credits.
 * PAYG: cheap auth probe only. ILMU remaining is console-only — 402 on generate already pages.
 * Delivery: one ops alert in Mission Control; urgent ones (critical, cannot be read, key failed)
 * also email and ring the bell via `reportOpsAlert` (ENG-1321). A check that reads a vendor fine
 * closes that vendor's fixed alerts, and the 04:00 UTC run sends the daily reminders.
 * Never auto-buy, auto-switch, or refund.
 */
import { NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { sendUrgentReminders } from '@/lib/ops/notify-urgent-alert'
import { URGENT_REMINDER_UTC_HOUR } from '@/lib/ops/urgent-alerts'
import {
  alarmKey,
  evaluatePrepaid,
  ledgerDailyBurn,
  probeVendorAuth,
  readApifyWallet,
  readFalWallet,
  readMonidWallet,
  readOpenRouterWallet,
  readTopazWallet,
  readVideoConcurrency,
  recoveredWalletArms,
  resolveRecoveredWalletAlarms,
  type AuthProbe,
  type ThresholdLevel,
  type WalletProvider,
  type WalletRead,
} from '@/lib/ops/vendor-wallets'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

function money(n: number): string {
  return `$${n.toFixed(2)}`
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const now = new Date()
  const fired: string[] = []
  const autoResolved: string[] = []

  const raise = async (
    provider: string,
    arm: 'warn' | 'critical' | 'could_not_measure' | 'auth',
    message: string,
  ) => {
    const name = `${provider}:${arm}`
    fired.push(name)
    const alarm = alarmKey(provider, arm)
    await reportOpsAlert(service, {
      ...alarm,
      message,
      context: { provider, arm, checkedAt: new Date().toISOString() },
    })
  }

  const concurrency = await readVideoConcurrency(service).catch(() => null)

  const raiseWallet = async (read: WalletRead) => {
    if (!read.ok) {
      await raise(
        read.provider,
        'could_not_measure',
        `Vendor wallet ${read.provider} remaining cannot be read: ${read.detail}`,
      )
      return
    }
    const evaluation = evaluatePrepaid({
      remaining: read.remaining,
      lastTopup: read.lastTopup,
      dailyBurn: read.dailyBurn,
    })
    const days = evaluation.daysLeft == null ? 'n/a' : `${evaluation.daysLeft.toFixed(1)} days`
    autoResolved.push(...await resolveRecoveredWalletAlarms(
      service,
      read.provider,
      recoveredWalletArms(evaluation.level),
      `Resolved automatically: ${read.provider} ${money(read.remaining)} remaining (${days})`,
      now,
    ))
    if (evaluation.level === 'ok') return
    const arm: Exclude<ThresholdLevel, 'ok'> = evaluation.level
    await raise(
      read.provider,
      arm,
      `${arm === 'critical' ? 'Critical' : 'Warn'}: ${read.provider} wallet ${money(read.remaining)} remaining (${days})`,
    )
  }

  const [falRead, openrouter, apify, monid, topaz, auth] = await Promise.all([
    readWalletOrTimeout('fal', () => readFalWallet(undefined, now)),
    readWalletOrTimeout('openrouter', () => readOpenRouterWallet()),
    // ENG-1148 — the Instagram reader's monthly cap, warned on before it runs out.
    readWalletOrTimeout('apify', () => readApifyWallet()),
    // ENG-1159 — Monid prepaid wallet (backup social reader), warned on before it runs out.
    readWalletOrTimeout('monid', () => readMonidWallet()),
    // ENG-1250 — Topaz upscale credits.
    readWalletOrTimeout('topaz', () => readTopazWallet()),
    probeVendorAuth(),
  ])
  // ENG-1321 — when Fal's usage API cannot be read, its spend per day comes from our own Fal costs.
  const fal = falRead.ok && falRead.dailyBurn == null
    ? await withLedgerBurn(service, falRead, now)
    : falRead
  await raiseWallet(fal)
  await raiseWallet(openrouter)
  await raiseWallet(apify)
  await raiseWallet(monid)
  await raiseWallet(topaz)
  await raiseAuth(auth, raise)
  for (const probe of auth) {
    if (probe.status !== 'ok') continue
    autoResolved.push(...await resolveRecoveredWalletAlarms(
      service,
      probe.provider,
      ['auth'],
      `Resolved automatically: ${probe.provider} key accepted (HTTP ${probe.httpStatus})`,
      now,
    ))
  }

  const reminders = now.getUTCHours() === URGENT_REMINDER_UTC_HOUR
    ? await sendUrgentReminders(service, now)
    : null

  return NextResponse.json({
    fal,
    openrouter,
    apify,
    monid,
    topaz,
    auth,
    concurrency,
    alarms: fired,
    autoResolved,
    reminders,
  })
}

async function withLedgerBurn(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  read: Extract<WalletRead, { ok: true }>,
  now: Date,
): Promise<WalletRead> {
  const dailyBurn = await ledgerDailyBurn(service, read.provider, now).catch(() => null)
  return dailyBurn == null
    ? read
    : { ...read, dailyBurn, source: `${read.source} + workspace_cost_ledger (7 days)` }
}

async function raiseAuth(
  probes: AuthProbe[],
  raise: (
    provider: string,
    arm: 'warn' | 'critical' | 'could_not_measure' | 'auth',
    message: string,
  ) => Promise<void>,
) {
  for (const probe of probes) {
    if (probe.status !== 'auth_failed') continue
    await raise(
      probe.provider,
      'auth',
      `Vendor key for ${probe.provider} failed auth (HTTP ${probe.httpStatus})`,
    )
  }
}

async function readWalletOrTimeout(
  provider: WalletProvider,
  read: () => Promise<WalletRead>,
): Promise<WalletRead> {
  try {
    return await read()
  } catch {
    return { ok: false, provider, reason: 'http', detail: 'wallet read timed out' }
  }
}

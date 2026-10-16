/**
 * ENG-731 — daily vendor-wallet tracker.
 *
 * Prepaid remaining: OpenRouter, Fal (Admin FAL_BILLING_KEY), Apify monthly cap, Monid wallet, Topaz credits.
 * PAYG: cheap auth probe only. ILMU remaining is console-only — 402 on generate already pages.
 * Delivery: one ops alert in Mission Control. No Linear ticket, assignee, or mention.
 * Never auto-buy, auto-switch, or refund.
 */
import { NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import {
  alarmKey,
  evaluatePrepaid,
  probeVendorAuth,
  readApifyWallet,
  readFalWallet,
  readMonidWallet,
  readOpenRouterWallet,
  readTopazWallet,
  readVideoConcurrency,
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
  const fired: string[] = []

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
        `Vendor wallet ${read.provider} remaining cannot be read`,
      )
      return
    }
    const evaluation = evaluatePrepaid({
      remaining: read.remaining,
      lastTopup: read.lastTopup,
      dailyBurn: read.dailyBurn,
    })
    if (evaluation.level === 'ok') return
    const arm: Exclude<ThresholdLevel, 'ok'> = evaluation.level
    const days = evaluation.daysLeft == null ? 'n/a' : `${evaluation.daysLeft.toFixed(1)} days`
    await raise(
      read.provider,
      arm,
      `${arm === 'critical' ? 'Critical' : 'Warn'}: ${read.provider} wallet ${money(read.remaining)} remaining (${days})`,
    )
  }

  const [fal, openrouter, apify, monid, topaz, auth] = await Promise.all([
    readWalletOrTimeout('fal', () => readFalWallet()),
    readWalletOrTimeout('openrouter', () => readOpenRouterWallet()),
    // ENG-1148 — the Instagram reader's monthly cap, warned on before it runs out.
    readWalletOrTimeout('apify', () => readApifyWallet()),
    // ENG-1159 — Monid prepaid wallet (backup social reader), warned on before it runs out.
    readWalletOrTimeout('monid', () => readMonidWallet()),
    // ENG-1250 — Topaz upscale credits.
    readWalletOrTimeout('topaz', () => readTopazWallet()),
    probeVendorAuth(),
  ])
  await raiseWallet(fal)
  await raiseWallet(openrouter)
  await raiseWallet(apify)
  await raiseWallet(monid)
  await raiseWallet(topaz)
  await raiseAuth(auth, raise)

  return NextResponse.json({
    fal,
    openrouter,
    apify,
    monid,
    topaz,
    auth,
    concurrency,
    alarms: fired,
  })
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

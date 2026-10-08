/**
 * ENG-731 — daily vendor-wallet tracker.
 *
 * Prepaid remaining: OpenRouter (proven) and Fal (Admin FAL_BILLING_KEY; generate key 403s).
 * PAYG: cheap auth probe only. ILMU remaining is console-only — 402 on generate already pages.
 * Delivery: ops_alerts first, then Linear assigned to Ken and subscribed/mentioned Ken+Andre+Haris.
 * Production Linear writes only. Never auto-buy, auto-switch, or refund.
 */
import { NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { reportOpsAlert, type OpsAlertResult } from '@/lib/ops/report-ops-alert'
import {
  commentOnLinearIssue,
  fileLinearIssue,
  linearWriteRefusal,
  readLinearIssueState,
  reopenLinearIssue,
} from '@/lib/ops/linear-issues'
import {
  alarmKey,
  evaluatePrepaid,
  PING_ASSIGNEE_ID,
  PING_SUBSCRIBER_IDS,
  probeVendorAuth,
  readApifyWallet,
  readFalWallet,
  readOpenRouterWallet,
  walletMentionLine,
  walletRunbook,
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
  const linear: Record<string, string> = {}
  const fired: string[] = []

  const raise = async (
    provider: string,
    arm: 'warn' | 'critical' | 'could_not_measure' | 'auth',
    message: string,
    description: string,
  ) => {
    const name = `${provider}:${arm}`
    fired.push(name)
    const alarm = alarmKey(provider, arm)
    const alert = await reportOpsAlert(service, {
      ...alarm,
      message,
      context: { provider, arm, checkedAt: new Date().toISOString() },
    })
    linear[name] = await reconcileLinearTicket(service, { alarm, alert, title: message, description })
  }

  const mentions = walletMentionLine()
  const runbook = walletRunbook()

  const raiseWallet = async (read: WalletRead) => {
    if (!read.ok) {
      await raise(
        read.provider,
        'could_not_measure',
        `Vendor wallet ${read.provider} remaining cannot be read`,
        `${mentions}\n\n${read.detail}\n\nA 403 on Fal billing means mint an Admin-scope FAL_BILLING_KEY `
          + '(do not widen FAL_KEY). Do not treat this as $0 remaining.\n\n'
          + `${runbook}\n\nOwner: ENG-731.`,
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
      `${arm === 'critical' ? 'Critical' : 'Warn'}: ${read.provider} wallet ${money(read.remaining)} remaining`,
      `${mentions}\n\n`
        + `Remaining: ${money(read.remaining)} (${read.source}).\n`
        + `Days of burn left: ${days}.\n`
        + `Why: ${evaluation.reasons.join('; ') || arm}.\n\n`
        + 'Do not auto-buy, auto-switch, or auto-refund. Ken confirms top-up.\n\n'
        + `${runbook}\n\nOwner: ENG-731.`,
    )
  }

  const [fal, openrouter, apify, auth] = await Promise.all([
    readWalletOrTimeout('fal', () => readFalWallet()),
    readWalletOrTimeout('openrouter', () => readOpenRouterWallet()),
    // ENG-1148 — the Instagram reader's monthly cap, warned on before it runs out.
    readWalletOrTimeout('apify', () => readApifyWallet()),
    probeVendorAuth(),
  ])
  await raiseWallet(fal)
  await raiseWallet(openrouter)
  await raiseWallet(apify)
  await raiseAuth(auth, raise, mentions, runbook)

  return NextResponse.json({
    fal,
    openrouter,
    apify,
    auth,
    alarms: fired,
    linear,
  })
}

async function raiseAuth(
  probes: AuthProbe[],
  raise: (
    provider: string,
    arm: 'warn' | 'critical' | 'could_not_measure' | 'auth',
    message: string,
    description: string,
  ) => Promise<void>,
  mentions: string,
  runbook: string,
) {
  for (const probe of probes) {
    if (probe.status !== 'auth_failed') continue
    await raise(
      probe.provider,
      'auth',
      `Vendor key for ${probe.provider} failed auth`,
      `${mentions}\n\nHTTP ${probe.httpStatus}. Cheap models/me probe — no generate. `
        + 'This is a dead or forbidden key, not a remaining-balance reading.\n\n'
        + `${runbook}\n\nOwner: ENG-731.`,
    )
  }
}

async function reconcileLinearTicket(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  input: {
    alarm: { kind: string; dedupeKey: string }
    alert: OpsAlertResult
    title: string
    description: string
  },
): Promise<string> {
  const { alarm, alert, title, description } = input
  if (alert.outcome === 'dropped') return 'skipped_alert_dropped'

  const writeRefusal = linearWriteRefusal()
  if (writeRefusal) {
    console.warn(
      `[vendor-wallets] alarm ${alarm.dedupeKey} fired but Linear writes are refused: ${writeRefusal}. `
        + 'The ops alert was still recorded.',
    )
    return 'skipped_non_production'
  }

  const storedIssueId = typeof alert.context.linearIssueId === 'string' ? alert.context.linearIssueId : null

  const persist = async (patch: Record<string, unknown>) => {
    const merged = { ...alert.context, ...patch }
    const { error } = await service.from('ops_alerts').update({ context: merged }).eq('id', alert.alertId ?? '')
    if (error) console.error('[vendor-wallets] alert context update failed:', error.message)
  }

  const ping = fileLinearPingFields()

  if (!storedIssueId) {
    const filed = await fileLinearIssue({ title, description, ...ping })
    if (!filed.ok) {
      await persist({ linearLastError: filed.error, linearLastAttemptAt: new Date().toISOString() })
      return `file_failed:${filed.error}`
    }
    await persist({
      linearIssueId: filed.data.id,
      linearIssueIdentifier: filed.data.identifier,
      linearIssueUrl: filed.data.url,
      linearLastError: null,
      linearFiledAt: new Date().toISOString(),
    })
    return `filed:${filed.data.identifier}`
  }

  const state = await readLinearIssueState(storedIssueId)
  if (!state.ok) {
    await persist({ linearLastError: state.error, linearLastAttemptAt: new Date().toISOString() })
    return `state_read_failed:${state.error}`
  }
  if (!state.data.closed) return 'left_open'

  const reopened = await reopenLinearIssue(storedIssueId)
  if (!reopened.ok) {
    await persist({ linearLastError: reopened.error, linearLastAttemptAt: new Date().toISOString() })
    return `reopen_failed:${reopened.error}`
  }
  const commented = await commentOnLinearIssue(
    storedIssueId,
    `${walletMentionLine()}\n\nReopened: ${title}\n\n${description}`,
  )
  await persist({
    linearLastError: commented.ok ? null : commented.error,
    linearReopenedAt: new Date().toISOString(),
  })
  return commented.ok ? `reopened:${alarm.dedupeKey}` : `reopened_comment_failed:${commented.error}`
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

function fileLinearPingFields() {
  return {
    assigneeId: PING_ASSIGNEE_ID,
    subscriberIds: [...PING_SUBSCRIBER_IDS],
  }
}

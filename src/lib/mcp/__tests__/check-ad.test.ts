/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { AdReviewUnreadable, type AdReview, type AdReviewBrand, type ReelReview, type reviewAdVideo } from '@/lib/ads/ad-review'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import {
  adCheckData,
  CHECK_AD_UNKNOWN_CHARGE_ALERT,
  CHECK_AD_ID_NOT_FOUND,
  checkAd,
  checkAdChargeId,
  checkAdQuoteText,
  formatAdCheck,
  refundHold,
  quoteClipPath,
  reviewStoredAd,
  StoredAdUnavailable,
  usageDifferenceDedupeId,
  type CheckAdInput,
} from '@/lib/mcp/check-ad'
import {
  HOLD_CLEANUP_GRACE_MS,
  HOLD_CLEANUP_LOOKBACK_MS,
  HOLD_CLEANUP_MAX_QUOTES,
  HOLD_CLEANUP_MAX_REFUNDS,
  HOLD_CLEANUP_SETTLE_DELAY_MS,
  settleExpiredCheckAdHolds,
} from '@/lib/mcp/check-ad-hold-cleanup'
import { REEL_MODE_STAFF_ONLY } from '@/lib/mcp/reel-mode'
import { AD_REVIEW_HOLD_CENTS, usageCents } from '@/lib/usage/prices'

// No urgent-alert email or bell from a test: `refund_failure` is an urgent kind.
vi.mock('@/lib/ops/notify-urgent-alert', () => ({ noticeAfterReport: async () => null }))

const CALLER = '33333333-3333-4333-8333-333333333333'
const OTHER = '44444444-4444-4444-8444-444444444444'
const MEDIA = '99999999-9999-4999-8999-999999999999'
const AD = '88888888-8888-4888-8888-888888888888'
const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const SUPABASE = 'https://proj.supabase.co'

const brand: AdReviewBrand = {
  name: 'Ember',
  hasSavedLook: true,
  colors: { background: '#111111', foreground: '#ffffff', accent: '#ff8800', surface: null },
  fonts: { heading: 'Anton', body: 'Inter' },
  lookName: 'Bold',
  tone: 'Short.',
}

type Filters = Record<string, string>
type Query = { table: string; filters: Filters; mode: 'maybe' | 'single' }
type RpcArgs = Record<string, unknown>
type RpcResult = { data: unknown; error: { message: string } | null }
type LedgerRow = { publisher_id: string; type: 'deduction' | 'refund'; dedupe_id: string; amount: number }
type Filter = { op: 'eq' | 'gt' | 'in' | 'lt' | 'gte' | 'like'; column: string; value: unknown }

function reviewFixture(over: Partial<AdReview['checks']['hook']> = {}): AdReview {
  const pass = { pass: true, reason: 'Fine.' }
  const hook = { pass: false, reason: 'Open on a claim in the first 3 seconds.', ...over }
  return {
    v: 2,
    promptHash: 'test',
    // Version 2 predates caption accuracy, so that check is absent. A cast keeps the old shape.
    checks: {
      brand: pass,
      hook,
      offer: pass,
      cta: pass,
      length: pass,
      captions: pass,
      payoff: pass,
      audio: pass,
      visual: pass,
    } as AdReview['checks'],
    overall: 'fail',
    reason: 'Failed hook.',
    durationSeconds: 14.2,
    hasAudio: true,
    platform: 'tiktok',
    costUsd: 0.012,
    model: 'google/gemini-4-argon',
    attempts: 1,
  }
}

/**
 * `ledger` stands in for `credit_transactions`: the default `deduct_credits` and
 * `refund_usage_difference` write to it the way the SQL does (a repeated dedupe id answers -1).
 * `onRpc` may answer instead (return a result, or throw); returning undefined runs the default.
 */
function fakeClient(
  onTable: (table: string, filters: Filters, mode: 'maybe' | 'single') => { data: unknown; error: { message: string } | null },
  onRpc?: (name: string, args: RpcArgs, ledger: LedgerRow[]) => RpcResult | undefined,
  onInsert?: (table: string, row: Record<string, unknown>) => { error: { message: string; code?: string } | null },
) {
  const queries: Query[] = []
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = []
  const rpcs: string[] = []
  const rpcArgs: Array<{ name: string; args: RpcArgs }> = []
  const ledger: LedgerRow[] = []
  const ledgerReads = { fail: false, count: 0 }
  const quoteReads = { fail: false }
  function defaultRpc(name: string, args: RpcArgs): RpcResult {
    if (name === 'is_staff') return { data: false, error: null }
    if (name === 'deduct_credits') {
      const id = String(args.p_dedupe_id)
      const publisher = String(args.p_publisher_id)
      if (ledger.some((row) => row.publisher_id === publisher && row.type === 'deduction' && row.dedupe_id === id)) {
        return { data: -1, error: null }
      }
      ledger.push({ publisher_id: publisher, type: 'deduction', dedupe_id: id, amount: -Number(args.p_amount) })
      return { data: 40, error: null }
    }
    if (name === 'refund_usage_difference') {
      const id = usageDifferenceDedupeId(String(args.p_dedupe_id))
      const publisher = String(args.p_publisher_id)
      if (ledger.some((row) => row.publisher_id === publisher && row.type === 'refund' && row.dedupe_id === id)) {
        return { data: -1, error: null }
      }
      ledger.push({ publisher_id: publisher, type: 'refund', dedupe_id: id, amount: Number(args.p_amount) })
      return { data: 40, error: null }
    }
    return { data: 40, error: null }
  }
  function ledgerApi() {
    const eqs: Record<string, unknown> = {}
    let ids: unknown[] | null = null
    const run = async () => {
      ledgerReads.count += 1
      if (ledgerReads.fail) throw new Error('network down')
      const rows = ledger.filter((row) => (eqs.publisher_id === undefined || row.publisher_id === eqs.publisher_id)
        && (ids === null || ids.includes(row.dedupe_id)))
      return { data: rows.map((row) => ({ type: row.type, dedupe_id: row.dedupe_id, amount: row.amount })), error: null }
    }
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        eqs[column] = value
        return chain
      },
      in: (_column: string, values: unknown[]) => {
        ids = values
        return chain
      },
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => run().then(resolve, reject),
    }
    return chain
  }
  const downloads: string[] = []
  const quoteRows: Array<Record<string, unknown>> = []
  function matches(row: Record<string, unknown>, filters: Filter[]) {
    return filters.every((filter) => {
      const value = row[filter.column]
      if (filter.op === 'eq') return value === filter.value
      if (filter.op === 'in') return Array.isArray(filter.value) && filter.value.includes(value)
      if (typeof value !== 'string' || typeof filter.value !== 'string') return false
      if (filter.op === 'like') {
        const pattern = filter.value.split('%').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')
        return new RegExp(`^${pattern}$`, 's').test(value)
      }
      if (filter.op === 'gt') return value > filter.value
      if (filter.op === 'lt') return value < filter.value
      return value >= filter.value
    })
  }
  /** ENG-2055: `ops_alerts`, enough for `reportOpsAlert` and the hold cleanup's resolve. */
  const alerts: Array<Record<string, unknown>> = []
  function alertApi() {
    const filters: Filter[] = []
    let limit = Infinity
    let action: { kind: 'select' } | { kind: 'insert'; row: Record<string, unknown> } | { kind: 'update'; patch: Record<string, unknown> } = { kind: 'select' }
    const run = () => {
      if (action.kind === 'insert') {
        const row = { id: `alert-${alerts.length + 1}`, occurrence_count: 1, status: 'open', resolved_at: null, ...action.row }
        alerts.push(row)
        return { data: [{ id: row.id }], error: null }
      }
      const hits = alerts.filter((row) => matches(row, filters))
      if (action.kind === 'update') {
        for (const row of hits) Object.assign(row, action.patch)
        return { data: hits.map((row) => ({ id: row.id })), error: null }
      }
      return { data: hits.slice(0, limit).map((row) => ({ ...row })), error: null }
    }
    const chain = {
      select: () => chain,
      insert: (row: Record<string, unknown>) => {
        action = { kind: 'insert', row }
        return chain
      },
      update: (patch: Record<string, unknown>) => {
        action = { kind: 'update', patch }
        return chain
      },
      eq: (column: string, value: unknown) => {
        filters.push({ op: 'eq', column, value })
        return chain
      },
      in: (column: string, value: unknown[]) => {
        filters.push({ op: 'in', column, value })
        return chain
      },
      lt: (column: string, value: unknown) => {
        filters.push({ op: 'lt', column, value })
        return chain
      },
      gte: (column: string, value: unknown) => {
        filters.push({ op: 'gte', column, value })
        return chain
      },
      like: (column: string, value: unknown) => {
        filters.push({ op: 'like', column, value })
        return chain
      },
      order: () => chain,
      limit: (n: number) => {
        limit = n
        return chain
      },
      maybeSingle: async () => {
        const { data } = run()
        return { data: data[0] ?? null, error: null }
      },
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    }
    return chain
  }
  function quoteApi() {
    return {
      insert(row: Record<string, unknown>) {
        quoteRows.push({ ...row })
        const chain = {
          select: () => chain,
          maybeSingle: async () => ({ data: { ...quoteRows[quoteRows.length - 1] }, error: null }),
        }
        return chain
      },
      select() {
        const filters: Filter[] = []
        let limit = Infinity
        const chain = {
          eq: (column: string, value: unknown) => {
            filters.push({ op: 'eq', column, value })
            return chain
          },
          gt: (column: string, value: unknown) => {
            filters.push({ op: 'gt', column, value })
            return chain
          },
          in: (column: string, value: unknown[]) => {
            filters.push({ op: 'in', column, value })
            return chain
          },
          lt: (column: string, value: unknown) => {
            filters.push({ op: 'lt', column, value })
            return chain
          },
          gte: (column: string, value: unknown) => {
            filters.push({ op: 'gte', column, value })
            return chain
          },
          order: () => chain,
          limit: (n: number) => {
            limit = n
            return chain
          },
          maybeSingle: async () => {
            const row = quoteRows.find((candidate) => matches(candidate, filters))
            return { data: row ? { ...row } : null, error: null }
          },
          // ENG-2055: the hold cleanup's list read.
          then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => {
            if (quoteReads.fail) return Promise.resolve({ data: null, error: { message: 'quotes down' } }).then(resolve, reject)
            const rows = quoteRows
              .filter((candidate) => matches(candidate, filters))
              .sort((a, b) => String(a.expires_at).localeCompare(String(b.expires_at)))
              .slice(0, limit)
            return Promise.resolve({ data: rows.map((row) => ({ ...row })), error: null }).then(resolve, reject)
          },
        }
        return chain
      },
      update(patch: Record<string, unknown>) {
        const filters: Filter[] = []
        const chain = {
          eq: (column: string, value: unknown) => {
            filters.push({ op: 'eq', column, value })
            return chain
          },
          gt: (column: string, value: unknown) => {
            filters.push({ op: 'gt', column, value })
            return chain
          },
          select: () => chain,
          maybeSingle: async () => {
            const index = quoteRows.findIndex((candidate) => matches(candidate, filters))
            if (index < 0) return { data: null, error: null }
            quoteRows[index] = { ...quoteRows[index], ...patch }
            return { data: { ...quoteRows[index] }, error: null }
          },
        }
        return chain
      },
    }
  }
  const client = {
    queries,
    inserts,
    rpcs,
    rpcArgs,
    ledger,
    ledgerReads,
    downloads,
    quoteRows,
    quoteReads,
    alerts,
    from(table: string) {
      if (table === 'check_ad_quotes') return quoteApi()
      if (table === 'ops_alerts') return alertApi()
      if (table === 'credit_transactions') return ledgerApi()
      const filters: Filters = {}
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => {
          filters[column] = value
          return chain
        },
        is: () => chain,
        limit: () => chain,
        insert: async (row: Record<string, unknown>) => {
          inserts.push({ table, row })
          return onInsert?.(table, row) ?? { error: null }
        },
        maybeSingle: async () => {
          const snapshot = { ...filters }
          queries.push({ table, filters: snapshot, mode: 'maybe' })
          return onTable(table, snapshot, 'maybe')
        },
        single: async () => {
          const snapshot = { ...filters }
          queries.push({ table, filters: snapshot, mode: 'single' })
          return onTable(table, snapshot, 'single')
        },
      }
      return chain
    },
    rpc: async (name: string, args: RpcArgs = {}) => {
      rpcs.push(name)
      rpcArgs.push({ name, args })
      return onRpc?.(name, args, ledger) ?? defaultRpc(name, args)
    },
    storage: {
      from: () => ({
        download: async (path: string) => {
          downloads.push(path)
          return { data: null, error: { message: 'unused' } }
        },
      }),
    },
    auth: { admin: { getUserById: async () => ({ data: { user: null }, error: { message: 'missing' } }) } },
  }
  return client
}

function mediaRow(publisherId: string, workspaceId: string | null = null, over: Record<string, unknown> = {}) {
  return {
    id: MEDIA,
    publisher_id: publisherId,
    client_workspace_id: workspaceId,
    status: 'completed',
    storage_path: `${publisherId}/clip.mp4`,
    video_url: `${SUPABASE}/storage/v1/object/public/ai_videos/${publisherId}/clip.mp4`,
    ...over,
  }
}

function workspaceRow(createdBy: string) {
  return {
    id: WORKSPACE,
    workspace_kind: 'standard',
    name: 'Client',
    slug: 'client',
    created_by: createdBy,
    lens_id: null,
    brand_kit_id: null,
    agent_config: null,
    archived_at: null,
    onboarding_status: 'onboarded',
    content_language: null,
    content_languages: null,
  }
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
})

function quoteIdFrom(text: string): string {
  const id = /quoteId: ([0-9a-f-]{36})/.exec(text)?.[1]
  if (!id) throw new Error('missing quoteId')
  return id
}

const staff = { role: 'staff' as const }

describe('formatAdCheck', () => {
  it('names all nine checks and keeps one fix on each miss', () => {
    const text = formatAdCheck(reviewFixture(), 3)
    const body = adCheckData(reviewFixture(), 3)
    expect(text.startsWith('This ad did not pass.\nhook: Open on a claim in the first 3 seconds.')).toBe(true)
    expect(text).not.toContain('{')
    expect(body.overall).toBe('fail')
    expect(body.checks.map((check) => check.check)).toEqual([
      'brand',
      'hook',
      'offer',
      'call to action',
      'length',
      'captions',
      'payoff',
      'audio quality',
      'visual quality',
    ])
    expect(body.version).toBe(2)
    expect(body.checks.filter((check) => check.pass === false)).toEqual([
      { check: 'hook', status: 'fail', pass: false, fix: 'Open on a claim in the first 3 seconds.' },
    ])
    expect(body.checks.find((check) => check.check === 'brand')?.fix).toBeUndefined()
    expect(body).not.toHaveProperty('note')
  })

  it('adds a "No sound" note for a file with no audio track, with no extra check (ENG-1960)', () => {
    const review = { ...reviewFixture(), hasAudio: false }
    const body = adCheckData(review, 3)
    expect(body.note).toBe('No sound: this video has no audio track.')
    expect(body.checks).toHaveLength(9)
    const text = formatAdCheck(review, 3)
    expect(text.endsWith('\nNo sound: this video has no audio track.')).toBe(true)
  })

  it('reports a warning as not failed, so a reader that only knows pass and fail still works (ENG-2015)', () => {
    const review = reviewFixture()
    review.checks.hook = { pass: true, reason: 'Fine.' }
    review.checks.audio = { pass: true, status: 'warn', reason: 'Music drowns the voice.', at: '0:02', whyNotFail: 'Still understood.' }
    review.checks.payoff = { pass: false, reason: 'Nothing pays off after the hook.', at: '0:06' }
    review.overall = 'fail'
    const body = adCheckData(review, 3)
    expect(body.checks.find((c) => c.check === 'audio quality')).toEqual({
      check: 'audio quality', status: 'warn', pass: true, warning: 'Music drowns the voice.', at: '0:02',
    })
    expect(body.checks.find((c) => c.check === 'payoff')).toEqual({
      check: 'payoff', status: 'fail', pass: false, fix: 'Nothing pays off after the hook.', at: '0:06',
    })
    // Only real fails carry `fix` or `pass: false`.
    expect(body.checks.filter((c) => c.pass === false).map((c) => c.check)).toEqual(['payoff'])
    expect(formatAdCheck(review, 3)).toBe(
      'This ad did not pass.\npayoff: Nothing pays off after the hook. (at 0:06)\nWarning, audio quality: Music drowns the voice. (at 0:02)',
    )
  })

  it('marks a missing brand as skipped and leaves it out of the verdict', () => {
    const review = reviewFixture()
    review.checks.hook = { pass: true, reason: 'Fine.' }
    review.checks.brand = {
      pass: true,
      status: 'skipped',
      reason: 'This account has no saved brand rules, so brand was not checked.',
    }
    review.overall = 'pass'
    review.reason = 'Passed. Brand was not checked: no saved brand rules.'
    const text = formatAdCheck(review, 3)
    const body = adCheckData(review, 3)
    expect(text.startsWith('This ad passed.\nThis account has no saved brand rules, so brand was not checked.')).toBe(true)
    expect(text).not.toContain('{')
    expect(body.overall).toBe('pass')
    expect(body.checks.find((check) => check.check === 'brand')).toEqual({
      check: 'brand',
      status: 'skipped',
      reason: 'This account has no saved brand rules, so brand was not checked.',
    })
  })
})

describe('checkAd', () => {
  it('lets a B2C caller quote and check a clip in their own library (ENG-2049)', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER && filters.id === MEDIA) {
        return { data: mediaRow(CALLER), error: null }
      }
      return { data: null, error: null }
    })
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: { role: 'b2c' as const },
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    expect(quoted.text).toBe(checkAdQuoteText(quoteId))
    expect(client.rpcs).not.toContain('deduct_credits')
    const checked = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(checked.error).toBeUndefined()
    expect(checked.structured?.overall).toBe('fail')
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
  })

  it('accepts a list_library_links id passed as adId', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER && filters.id === MEDIA) {
        return { data: mediaRow(CALLER), error: null }
      }
      return { data: null, error: null }
    })
    const quoted = await checkAd(CALLER, { adId: MEDIA }, {
      client: client as unknown as SupabaseClient,
      actor: { role: 'b2c' as const },
    })
    expect(quoted.text).toContain('Say yes to check it.')
    expect(quoted.text).not.toContain('Pass mediaId')
    expect(quoted.error).toBeUndefined()
  })

  it('never lets a B2C caller check another person\'s clip or workspace ad (ENG-2049)', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.id === MEDIA && filters.publisher_id === OTHER) {
        return { data: mediaRow(OTHER), error: null }
      }
      if (table === 'content_outputs' && filters.id === AD) {
        return {
          data: {
            id: AD,
            client_workspace_id: WORKSPACE,
            video_url: `${SUPABASE}/storage/v1/object/public/ai_videos/${OTHER}/clip.mp4`,
            video_status: 'completed',
          },
          error: null,
        }
      }
      if (table === 'client_workspaces' && filters.id === WORKSPACE) return { data: workspaceRow(OTHER), error: null }
      return { data: null, error: null }
    })
    const review = vi.fn()
    const prepareVideo = vi.fn()
    const options = { client: client as unknown as SupabaseClient, actor: { role: 'b2c' as const }, review, prepareVideo }
    const media = await checkAd(CALLER, { mediaId: MEDIA }, options)
    expect(media.text).toBe(CHECK_AD_ID_NOT_FOUND)
    expect(client.queries.find((query) => query.table === 'ai_video_generations')?.filters).toEqual({ id: MEDIA, publisher_id: CALLER })
    const ad = await checkAd(CALLER, { adId: AD }, options)
    expect(ad.text).toBe(CHECK_AD_ID_NOT_FOUND)
    expect(client.quoteRows).toEqual([])
    expect(review).not.toHaveBeenCalled()
    expect(prepareVideo).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('deduct_credits')
  })


  it('quotes the hold and refuses a confirm that has no quote id', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER && filters.id === MEDIA) {
        return { data: mediaRow(CALLER), error: null }
      }
      return { data: null, error: null }
    })
    const review = vi.fn()
    const options = { client: client as unknown as SupabaseClient, actor: staff, review }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    expect(quoted.error).toBeUndefined() // ENG-2120: a quote is a normal answer
    expect(quoted.text).toBe(checkAdQuoteText(quoteId))
    expect(AD_REVIEW_HOLD_CENTS).toBe(usageCents(0.3))
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('deduct_credits')

    const missing = await checkAd(
      CALLER,
      { mediaId: MEDIA, confirmedUsageCents: AD_REVIEW_HOLD_CENTS },
      options,
    )
    expect(missing.error).toBe(true)
    expect(missing.text).toContain('quoteId')
    const unknown = await checkAd(
      CALLER,
      { mediaId: MEDIA, quoteId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      options,
    )
    expect(unknown.error).toBe(true)
    expect(unknown.text).toContain('quoteId')
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('deduct_credits')
  })

  it('rejects a quote that is expired, mismatched, reused, or replayed', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER && filters.id === MEDIA) {
        return { data: mediaRow(CALLER), error: null }
      }
      return { data: null, error: null }
    })
    const review = vi.fn(async (params: { platform: AdReview['platform'] }) => ({
      ...reviewFixture(),
      platform: params.platform,
    }))
    const prepareVideo = vi.fn(async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }))
    let now = 1_700_000_000_000
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo,
      now: () => now,
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA, platform: 'tiktok' }, options)
    const quoteId = quoteIdFrom(quoted.text)

    now += 16 * 60 * 1000
    const expired = await checkAd(CALLER, { mediaId: MEDIA, platform: 'tiktok', quoteId }, options)
    expect(expired.error).toBe(true)
    expect(expired.text).toContain('expired')
    expect(client.rpcs).not.toContain('deduct_credits')

    now = 1_700_000_000_000
    const fresh = await checkAd(CALLER, { mediaId: MEDIA, platform: 'tiktok' }, options)
    const freshId = quoteIdFrom(fresh.text)
    const mismatched = await checkAd(CALLER, { mediaId: MEDIA, platform: 'reels', quoteId: freshId }, options)
    expect(mismatched.error).toBe(true)
    expect(mismatched.text).toContain('does not match')
    expect(client.rpcs).not.toContain('deduct_credits')

    const confirmed = await checkAd(CALLER, { mediaId: MEDIA, platform: 'tiktok', quoteId: freshId }, options)
    expect(confirmed.error).toBeUndefined()
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)

    const replay = await checkAd(CALLER, { mediaId: MEDIA, platform: 'tiktok', quoteId: freshId }, options)
    expect(replay.text).toBe(confirmed.text)
    expect(replay.text).not.toContain('{')
    expect(replay.structured).toEqual(confirmed.structured)
    expect(replay.error).toBeUndefined()
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)

    const open = client.quoteRows.find((row) => row.quote_id === freshId)
    if (open) open.state = 'claimed'
    const reused = await checkAd(CALLER, { mediaId: MEDIA, platform: 'tiktok', quoteId: freshId }, options)
    expect(reused.error).toBe(true)
    expect(reused.text).toContain('already used')
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
  })

  it('refuses a storage path that belongs to someone else', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) {
        return {
          data: mediaRow(CALLER, null, {
            storage_path: null,
            video_url: `${SUPABASE}/storage/v1/object/public/ai_videos/${OTHER}/secret.mp4`,
          }),
          error: null,
        }
      }
      return { data: null, error: null }
    })
    const review = vi.fn()
    const result = await checkAd(
      CALLER,
      { mediaId: MEDIA, confirmedUsageCents: AD_REVIEW_HOLD_CENTS },
      { client: client as unknown as SupabaseClient, actor: staff, review },
    )
    expect(result.error).toBe(true)
    expect(result.text).toContain('not in this account')
    expect(client.downloads).toEqual([])
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('deduct_credits')
  })

  it('refuses another publisher media id and still filters by the caller', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.id === MEDIA && filters.publisher_id === OTHER) {
        return { data: mediaRow(OTHER), error: null }
      }
      return { data: null, error: null }
    })
    const review = vi.fn()
    const result = await checkAd(
      CALLER,
      { mediaId: MEDIA, confirmedUsageCents: AD_REVIEW_HOLD_CENTS },
      { client: client as unknown as SupabaseClient, actor: { role: 'staff' }, review },
    )
    expect(result.text).toBe(CHECK_AD_ID_NOT_FOUND)
    expect(result.error).toBeUndefined()
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('deduct_credits')
    const lookup = client.queries.find((query) => query.table === 'ai_video_generations')
    expect(lookup?.filters).toEqual({ id: MEDIA, publisher_id: CALLER })
  })

  it('gives the check the clip\'s product photos and plan, and reads neither for a Reel (ENG-2260, ENG-2261)', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER && filters.id === MEDIA) {
        return { data: mediaRow(CALLER), error: null }
      }
      return { data: null, error: null }
    })
    const photo = { base64: 'cGhvdG8=', mimeType: 'image/jpeg' }
    const loadPhotos = vi.fn(async () => ({ photos: [photo], paths: [`${CALLER}/uploads/p.png`] }))
    const plan = { hookLine: 'Stop scrolling', shots: [], captions: [], bans: ['No emoji in the on-screen text.'] }
    const loadPlan = vi.fn(async () => plan)
    const review = vi.fn(async (params: { platform: AdReview['platform'] }) => ({ ...reviewFixture(), platform: params.platform }))
    const reviewReel = vi.fn()
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      reviewReel,
      loadPhotos,
      loadPlan,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    await checkAd(CALLER, { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) }, options)
    expect(loadPhotos).toHaveBeenCalledOnce()
    expect(review.mock.calls[0][0]).toMatchObject({ productPhotos: [photo], plan })
    expect(loadPlan).toHaveBeenCalledOnce()

    const reelQuote = await checkAd(CALLER, { mediaId: MEDIA, mode: 'reel' }, options)
    await checkAd(CALLER, { mediaId: MEDIA, mode: 'reel', quoteId: quoteIdFrom(reelQuote.text) }, options)
    expect(loadPhotos).toHaveBeenCalledOnce()
    expect(reviewReel).toHaveBeenCalledOnce()
    expect(reviewReel.mock.calls[0][0]).toMatchObject({ productPhotos: [], plan: null })
    expect(loadPlan).toHaveBeenCalledOnce()
  })

  it('refuses a workspace ad the caller cannot open', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'content_outputs' && filters.id === AD) {
        return {
          data: {
            id: AD,
            client_workspace_id: WORKSPACE,
            video_url: `${SUPABASE}/storage/v1/object/public/ai_videos/${OTHER}/clip.mp4`,
            video_status: 'completed',
          },
          error: null,
        }
      }
      if (table === 'client_workspaces' && filters.id === WORKSPACE) {
        return { data: workspaceRow(OTHER), error: null }
      }
      return { data: null, error: null }
    })
    const review = vi.fn()
    const prepareVideo = vi.fn()
    const result = await checkAd(
      CALLER,
      { adId: AD, confirmedUsageCents: AD_REVIEW_HOLD_CENTS } satisfies CheckAdInput,
      { client: client as unknown as SupabaseClient, actor: { role: 'staff' }, review, prepareVideo },
    )
    expect(result.text).toBe(CHECK_AD_ID_NOT_FOUND)
    expect(review).not.toHaveBeenCalled()
    expect(prepareVideo).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('deduct_credits')
  })

  describe('the brand an ad is judged against (ENG-2049)', () => {
    const OTHER_WORKSPACE = '22222222-2222-4222-8222-222222222222'

    async function brandWorkspaceUsed(over: {
      generationWorkspace?: string | null
      testAdWorkspace?: string | null
      owners: Record<string, string>
    }) {
      const client = fakeClient((table, filters) => {
        if (table === 'ai_video_generations' && filters.publisher_id === CALLER) {
          return { data: mediaRow(CALLER, over.generationWorkspace ?? null), error: null }
        }
        if (table === 'ad_test_videos' && filters.video_generation_id === MEDIA) {
          return { data: over.testAdWorkspace ? { client_workspace_id: over.testAdWorkspace } : null, error: null }
        }
        if (table === 'client_workspaces' && filters.id && over.owners[filters.id]) {
          return { data: { ...workspaceRow(over.owners[filters.id]), id: filters.id }, error: null }
        }
        return { data: null, error: null }
      })
      const review = vi.fn<typeof reviewAdVideo>(async () => reviewFixture())
      const loadBrand = vi.fn(async () => brand)
      const options = {
        client: client as unknown as SupabaseClient,
        actor: { role: 'b2c' as const },
        review,
        loadBrand,
        prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
      }
      const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
      const result = await checkAd(CALLER, { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) }, options)
      expect(result.error).toBeUndefined()
      return { loadBrand, review }
    }

    it('uses the workspace a test ad was made for when the clip row has none (the Ember Roast case)', async () => {
      const { loadBrand, review } = await brandWorkspaceUsed({ testAdWorkspace: WORKSPACE, owners: { [WORKSPACE]: CALLER } })
      expect(loadBrand).toHaveBeenCalledWith(expect.anything(), WORKSPACE)
      expect(review).toHaveBeenCalledWith(expect.objectContaining({ brand, workspaceId: WORKSPACE }))
    })

    it('uses the clip\'s own workspace first', async () => {
      const { loadBrand } = await brandWorkspaceUsed({
        generationWorkspace: OTHER_WORKSPACE,
        testAdWorkspace: WORKSPACE,
        owners: { [WORKSPACE]: CALLER, [OTHER_WORKSPACE]: CALLER },
      })
      expect(loadBrand).toHaveBeenCalledWith(expect.anything(), OTHER_WORKSPACE)
      expect(loadBrand).toHaveBeenCalledTimes(1)
    })

    it('skips a workspace this person cannot use and tries the next one', async () => {
      const { loadBrand } = await brandWorkspaceUsed({
        generationWorkspace: OTHER_WORKSPACE,
        testAdWorkspace: WORKSPACE,
        owners: { [WORKSPACE]: CALLER, [OTHER_WORKSPACE]: OTHER },
      })
      expect(loadBrand).toHaveBeenCalledWith(expect.anything(), WORKSPACE)
      expect(loadBrand).not.toHaveBeenCalledWith(expect.anything(), OTHER_WORKSPACE)
    })

    it('never uses another person\'s workspace, even when a test ad names it', async () => {
      const { loadBrand, review } = await brandWorkspaceUsed({ testAdWorkspace: WORKSPACE, owners: { [WORKSPACE]: OTHER } })
      expect(loadBrand).not.toHaveBeenCalled()
      expect(review).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: null }))
      expect(review.mock.calls[0]?.[0].brand.hasSavedLook).toBe(false)
    })
  })

  it('reviews an owned library ad and an owned media id', async () => {
    const review = vi.fn(async (params: { platform: AdReview['platform'] }) => ({
      ...reviewFixture(),
      platform: params.platform,
    }))
    const prepareVideo = vi.fn(async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }))
    const loadBrand = vi.fn(async () => brand)

    const mediaClient = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    const mediaQuote = await checkAd(
      CALLER,
      { mediaId: MEDIA, platform: 'reels' },
      { client: mediaClient as unknown as SupabaseClient, actor: staff, review, prepareVideo, loadBrand },
    )
    const media = await checkAd(
      CALLER,
      { mediaId: MEDIA, platform: 'reels', quoteId: quoteIdFrom(mediaQuote.text) },
      { client: mediaClient as unknown as SupabaseClient, actor: staff, review, prepareVideo, loadBrand },
    )
    const mediaBody = media.structured
    if (!mediaBody) throw new Error('missing ad check data')
    expect(media.error).toBeUndefined()
    expect(mediaBody.platform).toBe('reels')
    expect(mediaBody.checks).toHaveLength(9)
    expect(mediaBody.checks.find((check) => check.check === 'hook')?.fix).toBe('Open on a claim in the first 3 seconds.')
    expect(mediaBody.usageCents).toBe(usageCents(0.012))
    expect(review).toHaveBeenCalledWith(expect.objectContaining({ platform: 'reels', videoPath: '/tmp/ad.mp4' }))
    expect(mediaClient.rpcs[0]).toBe('deduct_credits')

    const adClient = fakeClient((table, filters) => {
      if (table === 'content_outputs' && filters.id === AD) {
        return {
          data: {
            id: AD,
            client_workspace_id: WORKSPACE,
            video_url: `${SUPABASE}/storage/v1/object/public/ai_videos/${CALLER}/clip.mp4`,
            video_status: 'completed',
          },
          error: null,
        }
      }
      if (table === 'client_workspaces') return { data: workspaceRow(CALLER), error: null }
      return { data: null, error: null }
    })
    review.mockClear()
    const adQuote = await checkAd(
      CALLER,
      { adId: AD },
      { client: adClient as unknown as SupabaseClient, actor: staff, review, prepareVideo, loadBrand },
    )
    const ad = await checkAd(
      CALLER,
      { adId: AD, quoteId: quoteIdFrom(adQuote.text) },
      { client: adClient as unknown as SupabaseClient, actor: staff, review, prepareVideo, loadBrand },
    )
    expect(ad.text.startsWith('This ad did not pass.')).toBe(true)
    expect(ad.text).not.toContain('{')
    expect(ad.structured?.overall).toBe('fail')
    expect(loadBrand).toHaveBeenCalledWith(expect.anything(), WORKSPACE)
    expect(review).toHaveBeenCalledWith(expect.objectContaining({
      platform: 'tiktok',
      brand,
      workspaceId: WORKSPACE,
    }))
  })

  it('releases a quote when the charge fails and did not land, so the same quote can be retried', async () => {
    let deducts = 0
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    }, (name) => {
      if (name === 'deduct_credits') {
        deducts += 1
        if (deducts === 1) return { data: null, error: { message: 'db down' } }
      }
      return undefined
    })
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const expiresAt = client.quoteRows.find((row) => row.quote_id === quoteId)?.expires_at
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.error).toBe(true)
    expect(failed.text).toContain('usage charge did not go through')
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('refund_usage_difference')
    expect(client.ledger).toEqual([])
    const released = client.quoteRows.find((row) => row.quote_id === quoteId)
    expect(released?.state).toBe('quoted')
    expect(released?.expires_at).toBe(expiresAt)

    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    expect(retried.text.startsWith('This ad did not pass.')).toBe(true)
    expect(retried.text).not.toContain('{')
    expect(retried.structured?.overall).toBe('fail')
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(2)
    expect(client.ledger.filter((row) => row.type === 'deduction')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
  })

  it('charges once when a charge throws but landed, then the same quote is retried (ENG-1983 finding 19)', async () => {
    let deducts = 0
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    }, (name, args, ledger) => {
      if (name === 'deduct_credits') {
        deducts += 1
        if (deducts === 1) {
          // The charge commits, then the connection drops before the answer arrives.
          ledger.push({ publisher_id: CALLER, type: 'deduction', dedupe_id: String(args.p_dedupe_id), amount: -Number(args.p_amount) })
          throw new Error('fetch failed')
        }
      }
      return undefined
    })
    const review = vi.fn<typeof reviewAdVideo>(async () => {
      throw new Error('model down')
    })
    const options = {
      client: client as unknown as SupabaseClient,
      actor: { role: 'b2c' as const },
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    // The thrown charge is looked up by its id, found, and used: the check runs on that one charge.
    const first = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(first.text).toBe(LINK_SERVER_ERROR)
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
    // The review failed after a real charge, so the hold is given back once, keyed on the same charge id.
    const firstId = checkAdChargeId(quoteId, 0)
    expect(client.rpcArgs.filter((call) => call.name === 'refund_usage_difference').map((call) => call.args)).toEqual([
      expect.objectContaining({ p_dedupe_id: `${firstId}:returned`, p_amount: AD_REVIEW_HOLD_CENTS, p_usage_ref: `dd:${firstId}` }),
    ])
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    review.mockImplementation(async () => reviewFixture())
    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    // The retry moved on to the next charge id, because the first was given back.
    expect(client.ledger.filter((row) => row.type === 'deduction').map((row) => row.dedupe_id)).toEqual([
      firstId,
      checkAdChargeId(quoteId, 1),
    ])
    const net = client.ledger.reduce((sum, row) => sum + row.amount, 0)
    expect(net).toBe(-AD_REVIEW_HOLD_CENTS + AD_REVIEW_HOLD_CENTS - usageCents(0.012))
  })

  it('reuses the charge of a thrown attempt on retry and never charges twice', async () => {
    let deducts = 0
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    }, (name, args, ledger) => {
      if (name === 'deduct_credits') {
        deducts += 1
        if (deducts === 1) {
          ledger.push({ publisher_id: CALLER, type: 'deduction', dedupe_id: String(args.p_dedupe_id), amount: -Number(args.p_amount) })
          throw new Error('fetch failed')
        }
      }
      return undefined
    })
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    // The attempt lookup works. The lookup after the throw cannot be read: the outcome is unknown.
    const before = client.ledgerReads.count
    const original = client.from.bind(client)
    client.from = ((table: string) => {
      client.ledgerReads.fail = table === 'credit_transactions' && client.ledgerReads.count === before + 1
      return original(table)
    }) as typeof client.from
    const unknown = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(unknown.error).toBe(true)
    expect(unknown.text).toContain('never charged twice')
    expect(review).not.toHaveBeenCalled()
    // Indeterminate is not failed: nothing is refunded, and the quote can be retried.
    expect(client.rpcs).not.toContain('refund_usage_difference')
    expect(client.rpcs).not.toContain('refund_credits')
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    expect(review).toHaveBeenCalledOnce()
    // The landed charge was found by its id and used. deduct_credits was not called again.
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
    expect(client.ledger.filter((row) => row.type === 'deduction').map((row) => row.dedupe_id)).toEqual([checkAdChargeId(quoteId, 0)])
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
  })

  it('treats a late duplicate answer for its own charge id as the hold, not a new charge', async () => {
    let deducts = 0
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    }, (name, args, ledger) => {
      if (name === 'deduct_credits') {
        deducts += 1
        if (deducts === 1) {
          // Lost before the commit was visible to the lookup: the lookup finds nothing.
          throw new Error('fetch failed')
        }
        if (deducts === 2) {
          // The first request committed late. The retry sends the same id and is answered -1.
          ledger.push({ publisher_id: CALLER, type: 'deduction', dedupe_id: String(args.p_dedupe_id), amount: -Number(args.p_amount) })
          return { data: -1, error: null }
        }
      }
      return undefined
    })
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const lost = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(lost.text).toContain('did not go through')
    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    const ids = client.rpcArgs.filter((call) => call.name === 'deduct_credits').map((call) => call.args.p_dedupe_id)
    expect(ids).toEqual([checkAdChargeId(quoteId, 0), checkAdChargeId(quoteId, 0)])
    expect(client.ledger.filter((row) => row.type === 'deduction')).toHaveLength(1)
  })

  it('refunds a thrown review and lets the same quote charge once in total', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    let thrown = false
    const review = vi.fn(async () => {
      if (!thrown) {
        thrown = true
        throw new Error('model down')
      }
      return reviewFixture()
    })
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.text).toBe(LINK_SERVER_ERROR)
    expect(client.rpcs.filter((name) => name === 'refund_usage_difference')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    expect(retried.text.startsWith('This ad did not pass.')).toBe(true)
    expect(retried.text).not.toContain('{')
    expect(retried.structured?.overall).toBe('fail')
    expect(review).toHaveBeenCalledTimes(2)
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(2)
    // The full give-back plus the settle of the retry.
    expect(client.rpcs.filter((name) => name === 'refund_usage_difference')).toHaveLength(2)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
  })

  it('gives back only what is left when a check fails after its settle returned the unused part', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    // The check finishes and settles, then storing its result drops on the network.
    const from = client.from.bind(client)
    client.from = ((table: string) => {
      const api = from(table)
      if (table !== 'check_ad_quotes') return api
      const quotes = api as ReturnType<typeof from> & { update: (patch: Record<string, unknown>) => unknown }
      const update = quotes.update.bind(quotes)
      quotes.update = (patch: Record<string, unknown>) => {
        if (patch.state === 'done') throw new Error('network down')
        return update(patch)
      }
      return quotes
    }) as typeof client.from
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review: vi.fn(async () => reviewFixture()),
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.text).toBe(LINK_SERVER_ERROR)

    const refunds = client.rpcArgs.filter((call) => call.name === 'refund_usage_difference')
    // The settle of the finished check, then the give-back of the rest. Never the whole hold again.
    expect(refunds).toHaveLength(2)
    const [settle, giveBack] = refunds.map((call) => Number(call.args.p_amount))
    expect(settle).toBeGreaterThan(0)
    expect(giveBack).toBe(AD_REVIEW_HOLD_CENTS - settle)
    const charged = client.ledger.filter((row) => row.type === 'deduction').reduce((sum, row) => sum - row.amount, 0)
    const returned = client.ledger.filter((row) => row.type === 'refund').reduce((sum, row) => sum + row.amount, 0)
    // The person paid nothing for a check they did not get.
    expect(charged).toBe(AD_REVIEW_HOLD_CENTS)
    expect(returned).toBe(AD_REVIEW_HOLD_CENTS)
  })

  it('stores an unreadable video as done', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    const review = vi.fn(async () => {
      throw new AdReviewUnreadable('The video length could not be read, so this was not checked.')
    })
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.error).toBe(true)
    expect(failed.text).toContain('could not be read')
    expect(client.rpcs.filter((name) => name === 'refund_usage_difference')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
    const replay = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(replay.text).toBe(failed.text)
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
  })

  it('keeps an unreadable video\'s quote open when its give-back fails, and gives the hold back on the retry', async () => {
    let refundFails = true
    const client = fakeClient(
      (table, filters) => {
        if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
        return { data: null, error: null }
      },
      (name) => (name === 'refund_usage_difference' && refundFails ? { data: null, error: { message: 'database down' } } : undefined),
    )
    const review = vi.fn(async () => {
      throw new AdReviewUnreadable('The video length could not be read, so this was not checked.')
    })
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.error).toBe(true)
    expect(failed.text).toContain('could not be read')
    // The 68 cents are still held, so the quote is not done: a retry must be able to give them back.
    expect(client.ledger.filter((row) => row.type === 'refund')).toHaveLength(0)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    refundFails = false
    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.text).toContain('could not be read')
    // The retry reuses the same hold (no second charge) and this time gives it back.
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
    const charged = client.ledger.filter((row) => row.type === 'deduction').reduce((sum, row) => sum - row.amount, 0)
    const returned = client.ledger.filter((row) => row.type === 'refund').reduce((sum, row) => sum + row.amount, 0)
    expect(charged).toBe(AD_REVIEW_HOLD_CENTS)
    expect(returned).toBe(AD_REVIEW_HOLD_CENTS)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
  })

  it('reuses a settled hold when the check died before its result was stored, and never charges twice', async () => {
    let giveBackFails = true
    const client = fakeClient(
      (table, filters) => {
        if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
        return { data: null, error: null }
      },
      (name, args) => (name === 'refund_usage_difference' && giveBackFails && String(args.p_dedupe_id).endsWith(':returned')
        ? { data: null, error: { message: 'database down' } }
        : undefined),
    )
    // The check finishes and settles, then storing its result drops on the network, and so does the give-back.
    let storeFails = true
    const from = client.from.bind(client)
    client.from = ((table: string) => {
      const api = from(table)
      if (table !== 'check_ad_quotes') return api
      const quotes = api as ReturnType<typeof from> & { update: (patch: Record<string, unknown>) => unknown }
      const update = quotes.update.bind(quotes)
      quotes.update = (patch: Record<string, unknown>) => {
        if (storeFails && patch.state === 'done') throw new Error('network down')
        return update(patch)
      }
      return quotes
    }) as typeof client.from
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.text).toBe(LINK_SERVER_ERROR)
    const settle = client.ledger.find((row) => row.type === 'refund')?.amount ?? 0
    expect(settle).toBeGreaterThan(0)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    storeFails = false
    giveBackFails = false
    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    expect(retried.structured?.overall).toBe('fail')
    expect(review).toHaveBeenCalledTimes(2)
    // One hold in total, settled once: the person pays for one check, not two.
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
    expect(client.ledger.filter((row) => row.type === 'deduction')).toHaveLength(1)
    expect(client.ledger.filter((row) => row.type === 'refund')).toHaveLength(1)
    const charged = client.ledger.filter((row) => row.type === 'deduction').reduce((sum, row) => sum - row.amount, 0)
    expect(charged - settle).toBe(AD_REVIEW_HOLD_CENTS - settle)
    expect(retried.structured?.usageCents).toBe(AD_REVIEW_HOLD_CENTS - settle)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
  })

  it('gives the hold back and unclaims the quote when storing the result returns false, so a retry does not double-hold', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    // The update answers false (error, no row) and does not throw, and does not write the result.
    let storeFails = true
    const from = client.from.bind(client)
    client.from = ((table: string) => {
      const api = from(table)
      if (table !== 'check_ad_quotes') return api
      const quotes = api as ReturnType<typeof from> & { update: (patch: Record<string, unknown>) => unknown }
      const update = quotes.update.bind(quotes)
      quotes.update = (patch: Record<string, unknown>) => {
        if (storeFails && patch.state === 'done') {
          const chain = {
            eq: () => chain,
            gt: () => chain,
            select: () => chain,
            maybeSingle: async () => ({ data: null, error: { message: 'update failed' } }),
          }
          return chain
        }
        return update(patch)
      }
      return quotes
    }) as typeof client.from
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const heldNow = () => {
      const charged = client.ledger.filter((row) => row.type === 'deduction').reduce((sum, row) => sum - row.amount, 0)
      const returned = client.ledger.filter((row) => row.type === 'refund').reduce((sum, row) => sum + row.amount, 0)
      return charged - returned
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.text).toBe(LINK_SERVER_ERROR)
    expect(failed.error).toBe(true)
    // The quote is open again, and nothing of the 68 cent hold is still taken.
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
    expect(heldNow()).toBe(0)

    storeFails = false
    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.text).not.toContain('already used')
    expect(retried.error).toBeUndefined()
    expect(retried.structured?.overall).toBe('fail')
    // The first hold was given back in full before this try, so only this try's cost is still held.
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(2)
    expect(heldNow()).toBe(retried.structured?.usageCents)
    expect(heldNow()).toBeLessThan(AD_REVIEW_HOLD_CENTS)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
  })

  it('releases a quote when the download fails, so the same quote can be retried', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    let downloads = 0
    const prepareVideo = vi.fn(async () => {
      downloads += 1
      if (downloads === 1) throw new Error('download failed')
      return { path: '/tmp/ad.mp4', cleanup: async () => undefined }
    })
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo,
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.text).toBe(LINK_SERVER_ERROR)
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs.filter((name) => name === 'refund_usage_difference')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(2)
    expect(client.rpcs.filter((name) => name === 'refund_usage_difference')).toHaveLength(2)
  })

  it('refuses an expired quote that is still claimed', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    let now = 1_700_000_000_000
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review: vi.fn(),
      now: () => now,
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const row = client.quoteRows.find((candidate) => candidate.quote_id === quoteId)
    if (!row) throw new Error('missing quote row')
    row.state = 'claimed'
    now += 16 * 60 * 1000
    const refused = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(refused.error).toBe(true)
    expect(refused.text).toContain('expired')
    expect(client.rpcs).not.toContain('deduct_credits')
    expect(row.state).toBe('claimed')
  })

  it('does not review when usage is used up', async () => {
    const owned = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    }, (name) => {
      if (name === 'deduct_credits') return { data: null, error: { message: 'Insufficient credits' } }
      return undefined
    })
    const review = vi.fn()
    const options = { client: owned as unknown as SupabaseClient, actor: staff, review }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const blocked = await checkAd(
      CALLER,
      { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) },
      options,
    )
    expect(blocked.error).toBe(true)
    expect(blocked.text).toContain('weekly usage is used up')
    expect(review).not.toHaveBeenCalled()
    expect(owned.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
  })

  it('refuses an encoded parent segment and a double-encoded one', async () => {
    const encoded = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) {
        return { data: mediaRow(CALLER, null, { storage_path: `${CALLER}/%2e%2e/victim/secret.mp4` }), error: null }
      }
      return { data: null, error: null }
    })
    const encodedResult = await checkAd(
      CALLER,
      { mediaId: MEDIA },
      { client: encoded as unknown as SupabaseClient, actor: staff, review: vi.fn() },
    )
    expect(encodedResult.error).toBe(true)
    expect(encodedResult.text).toContain('not in this account')
    expect(encoded.downloads).toEqual([])
    expect(encoded.rpcs).not.toContain('deduct_credits')

    const doubled = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) {
        return {
          data: mediaRow(CALLER, null, {
            storage_path: null,
            video_url: `${SUPABASE}/storage/v1/object/public/ai_videos/${CALLER}/%252e%252e/victim/secret.mp4`,
          }),
          error: null,
        }
      }
      return { data: null, error: null }
    })
    const doubledResult = await checkAd(
      CALLER,
      { mediaId: MEDIA },
      { client: doubled as unknown as SupabaseClient, actor: staff, review: vi.fn() },
    )
    expect(doubledResult.error).toBe(true)
    expect(doubledResult.text).toContain('not in this account')
    expect(doubled.downloads).toEqual([])
    expect(doubled.rpcs).not.toContain('deduct_credits')
  })

  it('refuses a foreign fal.media url that is not this generation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('should not fetch'))
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) {
        return {
          data: mediaRow(CALLER, null, {
            storage_path: null,
            video_url: 'https://fal.media/files/victim/secret.mp4',
            provider_video_url: 'https://fal.media/files/ours/clip.mp4',
          }),
          error: null,
        }
      }
      return { data: null, error: null }
    })
    const result = await checkAd(
      CALLER,
      { mediaId: MEDIA },
      { client: client as unknown as SupabaseClient, actor: staff, review: vi.fn() },
    )
    expect(result.error).toBe(true)
    expect(result.text).toContain('not in this account')
    expect(client.downloads).toEqual([])
    expect(client.rpcs).not.toContain('deduct_credits')
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('charges once when two confirms claim the same quote together', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const [first, second] = await Promise.all([
      checkAd(CALLER, { mediaId: MEDIA, quoteId }, options),
      checkAd(CALLER, { mediaId: MEDIA, quoteId }, options),
    ])
    const texts = [first.text, second.text]
    expect([first, second].some((result) => result.text.startsWith('This ad did not pass.'))).toBe(true)
    expect([first, second].some((result) => result.structured?.overall === 'fail')).toBe(true)
    expect(texts.some((value) => value.includes('already used') || value === texts[0])).toBe(true)
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
  })

  it('does not charge when a new module reads the stored result', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const first = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    vi.resetModules()
    const fresh = await import('../check-ad')
    const replay = await fresh.checkAd(
      CALLER,
      { mediaId: MEDIA, quoteId },
      { ...options, review: vi.fn(async () => reviewFixture()) },
    )
    expect(replay.text).toBe(first.text)
    expect(replay.text).not.toContain('{')
    expect(replay.structured).toEqual(first.structured)
    expect(replay.error).toBeUndefined()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
  })
})

describe('run traces on Ad review test videos (ENG-2265)', () => {
  const TEST_VIDEO = '44444444-4444-4444-8444-444444444444'

  function traceClient(over: { testVideo: boolean; insertError?: { message: string; code?: string } | null }) {
    return fakeClient(
      (table, filters) => {
        if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER, WORKSPACE), error: null }
        if (table === 'ad_test_videos' && filters.video_generation_id === MEDIA) {
          return { data: over.testVideo ? { id: TEST_VIDEO, client_workspace_id: WORKSPACE } : null, error: null }
        }
        if (table === 'client_workspaces' && filters.id === WORKSPACE) return { data: { ...workspaceRow(CALLER), id: WORKSPACE }, error: null }
        return { data: null, error: null }
      },
      undefined,
      (table) => (table === 'ad_check_runs' ? { error: over.insertError ?? null } : { error: null }),
    )
  }
  const reviewWithAnswer = vi.fn<typeof reviewAdVideo>(async (params) => {
    await params.onCompletion?.({ content: '{"checks":{}}', costUsd: 0.01, requestId: 'req-1' } as never)
    return reviewFixture()
  })
  const optionsFor = (client: ReturnType<typeof fakeClient>) => ({
    client: client as unknown as SupabaseClient,
    actor: { role: 'b2c' as const },
    review: reviewWithAnswer,
    loadBrand: async () => brand,
    prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
  })

  it('records an MCP check of a test video as an mcp run, with its input, result and raw answer', async () => {
    const client = traceClient({ testVideo: true })
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, optionsFor(client))
    const result = await checkAd(CALLER, { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) }, optionsFor(client))
    expect(result.error).toBeUndefined()
    const runs = client.inserts.filter((i) => i.table === 'ad_check_runs')
    expect(runs).toHaveLength(1)
    expect(runs[0].row).toMatchObject({
      ad_test_video_id: TEST_VIDEO,
      client_workspace_id: WORKSPACE,
      source: 'mcp',
      raw_answers: ['{"checks":{}}'],
      input: expect.objectContaining({ platform: 'tiktok', plan: null, mode: 'ad' }),
    })
  })

  // ENG-2264 — the trace keeps what the checker was given, not an empty stand-in.
  const givenPlan = {
    hookLine: 'Meet the lip jelly',
    shots: [{ startSec: 0, endSec: 3, action: 'She holds the pot up', onScreen: 'Meet the lip jelly', line: 'Meet the lip jelly' }],
    captions: [{ startSec: 0, endSec: 3, text: 'Meet the lip jelly' }],
    lessons: ['Open on the product, not a face'],
    bans: ['No emoji in on-screen text'],
  }
  const givenPhotos = { photos: [{ base64: 'AAAA', mimeType: 'image/png' }], paths: [`${CALLER}/product.png`] }
  const reviewSeeingGiven = vi.fn<typeof reviewAdVideo>(async (params) => {
    await params.onCompletion?.({ content: '{"checks":{}}', costUsd: 0.01, requestId: 'req-1' } as never)
    return { ...reviewFixture(), productPhotos: params.productPhotos?.length ?? 0, proofFrames: 2 }
  })
  const givenOptions = {
    review: reviewSeeingGiven,
    loadPlan: async () => givenPlan,
    loadPhotos: async () => givenPhotos,
  }
  const expectGivenRecorded = (row: Record<string, unknown>) => {
    const input = row.input as Record<string, unknown>
    expect(input).toMatchObject({
      plan: givenPlan,
      lessons: ['Open on the product, not a face'],
      productPhotos: [`${CALLER}/product.png`],
    })
    expect(input).not.toHaveProperty('neverList')
    // The saved user text is the one the checker was sent: plan, photo count and proof frames included.
    expect(input.userText).toContain('Meet the lip jelly')
    expect(input.userText).toContain('No emoji in on-screen text')
    expect(input.userText).toContain('Open on the product, not a face')
    expect(input.userText).toMatch(/PRODUCT PHOTO|product photo/)
  }

  it('records the plan, lessons, bans and product photos an MCP check was given (ENG-2264)', async () => {
    const client = traceClient({ testVideo: true })
    const options = { ...optionsFor(client), ...givenOptions }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    await checkAd(CALLER, { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) }, options)
    const runs = client.inserts.filter((i) => i.table === 'ad_check_runs')
    expect(runs).toHaveLength(1)
    expectGivenRecorded(runs[0].row)
    expect(reviewSeeingGiven).toHaveBeenCalledWith(expect.objectContaining({ plan: givenPlan, productPhotos: givenPhotos.photos }))
  })

  it('records the plan, lessons, bans and product photos the automatic check was given (ENG-2264)', async () => {
    const client = traceClient({ testVideo: true })
    await reviewStoredAd(client as unknown as SupabaseClient, CALLER, MEDIA, 'tiktok', {
      loadBrand: async () => brand,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
      ...givenOptions,
    })
    const runs = client.inserts.filter((i) => i.table === 'ad_check_runs')
    expect(runs.map((i) => i.row.source)).toEqual(['auto'])
    expectGivenRecorded(runs[0].row)
  })

  it('records nothing for a clip that is not a test video', async () => {
    const client = traceClient({ testVideo: false })
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, optionsFor(client))
    await checkAd(CALLER, { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) }, optionsFor(client))
    expect(client.inserts.filter((i) => i.table === 'ad_check_runs')).toHaveLength(0)
  })

  it('a failed or missing trace table leaves the result, the stored quote and the charge as they were', async () => {
    for (const insertError of [{ message: 'boom' }, { message: 'relation "public.ad_check_runs" does not exist', code: '42P01' }]) {
      const plain = traceClient({ testVideo: false })
      const failing = traceClient({ testVideo: true, insertError })
      const results = []
      for (const client of [plain, failing]) {
        const quoted = await checkAd(CALLER, { mediaId: MEDIA }, optionsFor(client))
        results.push(await checkAd(CALLER, { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) }, optionsFor(client)))
      }
      expect(results[1].error).toBeUndefined()
      expect(results[1].text).toBe(results[0].text)
      expect(failing.quoteRows[0]).toMatchObject({ state: 'done', result_text: plain.quoteRows[0].result_text })
      const charges = (c: typeof plain) => c.ledger.map(({ type, amount }) => ({ type, amount }))
      expect(charges(failing)).toEqual(charges(plain))
    }
  })

  it('records the automatic make_ad check of a test video as an auto run', async () => {
    const client = traceClient({ testVideo: true })
    await reviewStoredAd(client as unknown as SupabaseClient, CALLER, MEDIA, 'tiktok', {
      review: reviewWithAnswer,
      loadBrand: async () => brand,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    })
    expect(client.inserts.filter((i) => i.table === 'ad_check_runs').map((i) => i.row.source)).toEqual(['auto'])
  })
})

describe('reviewStoredAd (the automatic make_ad check, ENG-2049)', () => {
  it('runs the whole check on the owner\'s ad with no quote and no usage charge (A47 pays)', async () => {
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER && filters.id === MEDIA) {
        return { data: mediaRow(CALLER), error: null }
      }
      return { data: null, error: null }
    })
    const review = vi.fn(async () => reviewFixture())
    const cleanup = vi.fn(async () => undefined)
    const result = await reviewStoredAd(client as unknown as SupabaseClient, CALLER, MEDIA, 'tiktok', {
      review,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup }),
    })
    expect(result.overall).toBe('fail')
    expect(review).toHaveBeenCalledOnce()
    expect(cleanup).toHaveBeenCalledOnce()
    expect(client.rpcs).not.toContain('deduct_credits')
    expect(client.rpcs).not.toContain('refund_usage_difference')
    expect(client.quoteRows).toEqual([])
  })

  it('throws (unknown, never failed) when the ad is not ready or the check errors', async () => {
    const missing = fakeClient(() => ({ data: null, error: null }))
    await expect(reviewStoredAd(missing as unknown as SupabaseClient, CALLER, MEDIA, 'tiktok')).rejects.toBeInstanceOf(StoredAdUnavailable)
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    })
    const cleanup = vi.fn(async () => undefined)
    await expect(reviewStoredAd(client as unknown as SupabaseClient, CALLER, MEDIA, 'tiktok', {
      review: vi.fn(async () => {
        throw new AdReviewUnreadable('no answer')
      }) as unknown as typeof reviewAdVideo,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup }),
    })).rejects.toThrow('no answer')
    expect(cleanup).toHaveBeenCalledOnce()
    expect(client.rpcs).not.toContain('deduct_credits')
  })
})

describe('checkAd in Reel mode (ENG-2037)', () => {
  const pass = { pass: true, reason: 'Fine.' }
  function reelReview(): ReelReview {
    return {
      v: 8,
      promptHash: 'reel',
      mode: 'reel',
      checks: {
        brand: pass,
        hook: pass,
        promise: pass,
        pacing: { pass: true, status: 'warn', reason: 'One still shot from 4 to 12 seconds.', at: '0:04-0:12', whyNotFail: 'Pacing is set to warn, not fail.' },
        payoff: pass,
        send: { pass: false, reason: 'Add "Send this to…" before the end.' },
        loop: pass,
        length: pass,
        captions: pass,
        audio: pass,
        visual: pass,
        caption_match: { pass: true, status: 'skipped', reason: 'Nobody speaks.' },
      },
      overall: 'fail',
      reason: 'Failed send line.',
      durationSeconds: 17,
      hasAudio: true,
      platform: 'reels',
      costUsd: 0.012,
      model: 'google/gemini-4-argon',
      attempts: 1,
    }
  }
  function mediaClient() {
    return fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER && filters.id === MEDIA) {
        return { data: mediaRow(CALLER), error: null }
      }
      return { data: null, error: null }
    })
  }

  it('binds a quote to its mode, runs the Reel check and reports the Reel checks with mode and version', async () => {
    const client = mediaClient()
    const review = vi.fn(async () => reviewFixture())
    const reviewReel = vi.fn(async (_params: object) => reelReview())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      reviewReel,
      prepareVideo: vi.fn(async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined })),
      now: () => 1_700_000_000_000,
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA, platform: 'reels', mode: 'reel' }, options)
    const quoteId = quoteIdFrom(quoted.text)

    // A Reel quote cannot run as an ad, and nothing is charged.
    const asAd = await checkAd(CALLER, { mediaId: MEDIA, platform: 'reels', quoteId }, options)
    expect(asAd.error).toBe(true)
    expect(asAd.text).toContain('does not match')
    expect(client.rpcs).not.toContain('deduct_credits')

    const done = await checkAd(CALLER, { mediaId: MEDIA, platform: 'reels', mode: 'reel', quoteId }, options)
    expect(review).not.toHaveBeenCalled()
    expect(reviewReel).toHaveBeenCalledOnce()
    expect(reviewReel).toHaveBeenCalledWith(expect.objectContaining({ platform: 'reels' }))
    expect(done.text).toBe([
      'This Reel did not pass.',
      'send line: Add "Send this to…" before the end.',
      'Warning, pacing: One still shot from 4 to 12 seconds. (at 0:04-0:12)',
    ].join('\n'))
    expect(done.structured).toMatchObject({ mode: 'reel', version: 8, overall: 'fail' })
    expect(done.structured?.checks.map((check) => check.check)).toEqual([
      'brand', 'hook', 'promise', 'pacing', 'payoff', 'send line', 'loop', 'length', 'captions', 'audio quality', 'visual quality', 'caption accuracy',
    ])
    expect(done.structured?.checks.find((check) => check.check === 'pacing')).toMatchObject({ status: 'warn', pass: true })
  })

  it('keeps the ad quote key and the ad check in ad mode, so quotes made before Reel mode still match', async () => {
    const client = mediaClient()
    const review = vi.fn(async () => reviewFixture())
    const reviewReel = vi.fn(async () => reelReview())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      reviewReel,
      prepareVideo: vi.fn(async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined })),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    expect(quoteClipPath(`${CALLER}/clip.mp4`, 'ad')).toBe(`${CALLER}/clip.mp4`)
    expect(quoteClipPath(`${CALLER}/clip.mp4`, 'reel')).toBe(`${CALLER}/clip.mp4#reel`)
    const done = await checkAd(CALLER, { mediaId: MEDIA, quoteId: quoteIdFrom(quoted.text) }, options)
    expect(review).toHaveBeenCalledOnce()
    expect(reviewReel).not.toHaveBeenCalled()
    expect(done.text.startsWith('This ad')).toBe(true)
    expect(done.structured).not.toHaveProperty('mode')
  })

  it('refuses Reel mode for a customer before anything is read, quoted or charged (ENG-2058)', async () => {
    const client = fakeClient(() => {
      throw new Error('should not read')
    })
    const review = vi.fn()
    const reviewReel = vi.fn()
    const outcome = await checkAd(
      CALLER,
      { mediaId: MEDIA, mode: 'reel' },
      { client: client as unknown as SupabaseClient, actor: { role: 'b2c' }, review, reviewReel },
    )
    expect(outcome).toEqual({ text: REEL_MODE_STAFF_ONLY, error: true })
    expect(review).not.toHaveBeenCalled()
    expect(reviewReel).not.toHaveBeenCalled()
    expect(client.queries).toEqual([])
    expect(client.rpcs).toEqual([])
  })
})

describe('settleExpiredCheckAdHolds (ENG-2055)', () => {
  const START = 1_700_000_000_000
  const QUOTE_TTL = 15 * 60 * 1000
  const afterGrace = (expiresAt: number) => new Date(expiresAt + HOLD_CLEANUP_GRACE_MS + 60_000)
  type Client = ReturnType<typeof fakeClient>

  function mediaClient(onRpc?: Parameters<typeof fakeClient>[1]) {
    return fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    }, onRpc)
  }

  /** The ENG-2049 case: the charge commits (or not), the answer is lost, and the ledger cannot be read either. */
  async function lostCharge(landed = true) {
    let deducts = 0
    const holder: { client: Client | null } = { client: null }
    const client = mediaClient((name, args, ledger) => {
      if (name === 'deduct_credits' && deducts++ === 0) {
        if (landed) ledger.push({ publisher_id: CALLER, type: 'deduction', dedupe_id: String(args.p_dedupe_id), amount: -Number(args.p_amount) })
        if (holder.client) holder.client.ledgerReads.fail = true
        throw new Error('fetch failed')
      }
      return undefined
    })
    holder.client = client
    let now = START
    const review = vi.fn(async () => reviewFixture())
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      now: () => now,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    const lost = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(lost.text).toContain('could not tell')
    client.ledgerReads.fail = false
    const expiresAt = START + QUOTE_TTL
    return { client, quoteId, options, review, expiresAt, setNow: (value: number) => { now = value } }
  }

  /** A quote row written straight in, with a hold landed on the given attempts. */
  function abandoned(client: Client, quoteId: string, expiresAt: number, over: Record<string, unknown> = {}, attempts = [0]) {
    client.quoteRows.push({
      quote_id: quoteId, publisher_id: CALLER, clip_kind: 'media', clip_id: MEDIA, clip_path: `${CALLER}/clip.mp4`,
      platform: 'tiktok', cents: AD_REVIEW_HOLD_CENTS, expires_at: new Date(expiresAt).toISOString(), state: 'quoted',
      result_text: null, ...over,
    })
    for (const n of attempts) {
      client.ledger.push({ publisher_id: CALLER, type: 'deduction', dedupe_id: checkAdChargeId(quoteId, n), amount: -AD_REVIEW_HOLD_CENTS })
    }
  }

  const run = (client: Client, now: Date) => settleExpiredCheckAdHolds(client as unknown as SupabaseClient, { now })
  const refundsOf = (client: Client) => client.rpcArgs.filter((call) => call.name === 'refund_usage_difference')
  const net = (client: Client) => client.ledger.reduce((sum, row) => sum + row.amount, 0)
  const qid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

  it('gives back a landed hold that nobody retried, once and in full, and closes its alert', async () => {
    const { client, quoteId, expiresAt } = await lostCharge()
    const chargeId = checkAdChargeId(quoteId, 0)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')
    expect(client.alerts).toEqual([expect.objectContaining({ kind: CHECK_AD_UNKNOWN_CHARGE_ALERT, dedupe_key: chargeId, status: 'open' })])
    expect(net(client)).toBe(-AD_REVIEW_HOLD_CENTS)

    const summary = await run(client, afterGrace(expiresAt))
    expect(summary).toMatchObject({ scanned: 1, refunded: 1, failed: 0, unreadable: 0, alertsResolved: 1 })
    // The same path and key as the check's own give-back.
    expect(refundsOf(client).map((call) => call.args)).toEqual([
      expect.objectContaining({
        p_dedupe_id: `${chargeId}:returned`,
        p_amount: AD_REVIEW_HOLD_CENTS,
        p_usage_ref: `dd:${chargeId}`,
        p_description: 'Ad check returned',
      }),
    ])
    expect(net(client)).toBe(0)
    expect(client.alerts[0]).toMatchObject({ status: 'resolved', resolved_by: null })
    expect(String((client.alerts[0].context as Record<string, unknown>).autoResolved)).toContain('gave the hold back')
    // The job never writes the quote row.
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')
  })

  it('changes nothing on a second run, and a late retry of the quote is refused and never charged', async () => {
    const { client, quoteId, options, review, expiresAt, setNow } = await lostCharge()
    const at = afterGrace(expiresAt)
    await run(client, at)
    const again = await run(client, at)
    expect(again).toMatchObject({ scanned: 1, refunded: 0, alreadyClosed: 1, alertsResolved: 0 })
    expect(client.ledger.filter((row) => row.type === 'refund')).toHaveLength(1)

    setNow(at.getTime())
    const late = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(late.text).toContain('expired')
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
    expect(net(client)).toBe(0)
  })

  it('gives back one hold once when two runs overlap', async () => {
    const { client, expiresAt } = await lostCharge()
    const at = afterGrace(expiresAt)
    await Promise.all([run(client, at), run(client, at)])
    // Both may call; the key lets one row through, and the other is answered -1 with no money moved.
    expect(client.ledger.filter((row) => row.type === 'refund')).toHaveLength(1)
    expect(net(client)).toBe(0)
    expect(client.alerts.filter((row) => row.kind === 'refund_failure')).toHaveLength(0)
  })

  it('never reads a quote before it is past expiry by the grace, so a check in progress is never refunded under', async () => {
    const client = mediaClient()
    let now = START
    let midCheck: Awaited<ReturnType<typeof settleExpiredCheckAdHolds>> | null = null
    const review = vi.fn(async () => {
      // Confirmed one second before expiry; the check is still running 4 minutes after expiry
      // (the MCP function may run 300 s) when the job fires.
      midCheck = await run(client, new Date(START + QUOTE_TTL + 4 * 60_000))
      return reviewFixture()
    })
    const options = {
      client: client as unknown as SupabaseClient,
      actor: staff,
      review,
      now: () => now,
      prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
    }
    const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
    const quoteId = quoteIdFrom(quoted.text)
    now = START + QUOTE_TTL - 1000
    const done = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(done.error).toBeUndefined()
    expect(midCheck).toMatchObject({ scanned: 0, refunded: 0 })
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')

    // Later runs never read a finished quote: its settle kept the real cost.
    const later = await run(client, afterGrace(START + QUOTE_TTL))
    expect(later.scanned).toBe(0)
    expect(net(client)).toBe(-usageCents(0.012))
  })

  it('never touches a done quote, even one with a charge left on it', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START, { state: 'done', result_text: 'stored' })
    const summary = await run(client, afterGrace(START))
    expect(summary.scanned).toBe(0)
    expect(refundsOf(client)).toHaveLength(0)
  })

  it('gives back a hold left by a check that died while claimed, once its function cannot be running', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START, { state: 'claimed' })
    const early = await run(client, new Date(START + HOLD_CLEANUP_GRACE_MS - 1000))
    expect(early.scanned).toBe(0)
    const summary = await run(client, afterGrace(START))
    expect(summary).toMatchObject({ scanned: 1, refunded: 1 })
    expect(net(client)).toBe(0)
  })

  it('shares one key with the check\'s own give-back, so whichever runs second gives nothing', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START, { state: 'claimed' })
    await run(client, afterGrace(START))
    // A check that somehow outlived its function and failed now runs its own give-back.
    expect(await refundHold(client as unknown as SupabaseClient, CALLER, checkAdChargeId(qid(1), 0))).toBe('returned')
    expect(client.ledger.filter((row) => row.type === 'refund')).toHaveLength(1)
    expect(net(client)).toBe(0)
  })

  it('gives back the kept cents of a check that settled but never saved its result (row stayed claimed)', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START, { state: 'claimed' })
    const chargeId = checkAdChargeId(qid(1), 0)
    client.ledger.push({ publisher_id: CALLER, type: 'refund', dedupe_id: usageDifferenceDedupeId(chargeId), amount: AD_REVIEW_HOLD_CENTS - 3 })
    const summary = await run(client, afterGrace(START))
    expect(summary).toMatchObject({ scanned: 1, refunded: 1, alreadyClosed: 0 })
    expect(refundsOf(client).map((call) => [call.args.p_dedupe_id, call.args.p_amount])).toEqual([[`${chargeId}:returned`, 3]])
    expect(net(client)).toBe(0)
  })

  it('leaves a charge whose settle already returned the whole hold', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START, { state: 'claimed' })
    const chargeId = checkAdChargeId(qid(1), 0)
    client.ledger.push({ publisher_id: CALLER, type: 'refund', dedupe_id: usageDifferenceDedupeId(chargeId), amount: AD_REVIEW_HOLD_CENTS })
    expect(await run(client, afterGrace(START))).toMatchObject({ refunded: 0, alreadyClosed: 1 })
    expect(refundsOf(client)).toHaveLength(0)
  })

  it('refunds nothing when the deduction amount cannot be read, and settles on a later run', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START)
    const chargeId = checkAdChargeId(qid(1), 0)
    const row = client.ledger.find((r: { dedupe_id: string; type: string }) => r.dedupe_id === chargeId && r.type === 'deduction') as { amount?: number }
    const real = row.amount
    row.amount = undefined
    expect(await run(client, afterGrace(START))).toMatchObject({ unreadable: 1, refunded: 0 })
    expect(refundsOf(client)).toHaveLength(0)
    row.amount = real
    expect(await run(client, afterGrace(START))).toMatchObject({ refunded: 1 })
    expect(net(client)).toBe(0)
  })

  it('gives back only the attempt still held when an earlier one was already returned', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START, {}, [0, 1])
    const first = checkAdChargeId(qid(1), 0)
    client.ledger.push({ publisher_id: CALLER, type: 'refund', dedupe_id: usageDifferenceDedupeId(`${first}:returned`), amount: AD_REVIEW_HOLD_CENTS })
    const summary = await run(client, afterGrace(START))
    expect(summary).toMatchObject({ refunded: 1, alreadyClosed: 1 })
    expect(refundsOf(client).map((call) => call.args.p_dedupe_id)).toEqual([`${checkAdChargeId(qid(1), 1)}:returned`])
    expect(net(client)).toBe(0)
  })

  it('creates no refund for a charge that never landed, and closes its alert as nothing taken', async () => {
    const { client, expiresAt } = await lostCharge(false)
    expect(client.ledger).toHaveLength(0)
    const summary = await run(client, afterGrace(expiresAt))
    expect(summary).toMatchObject({ scanned: 1, notCharged: 1, refunded: 0, alertsResolved: 1 })
    expect(refundsOf(client)).toHaveLength(0)
    expect(String((client.alerts[0].context as Record<string, unknown>).autoResolved)).toContain('no charge landed')
  })

  it('refunds nothing while the ledger cannot be read, and settles on the next run', async () => {
    const { client, expiresAt } = await lostCharge()
    const at = afterGrace(expiresAt)
    client.ledgerReads.fail = true
    const blind = await run(client, at)
    expect(blind).toMatchObject({ scanned: 1, unreadable: 1, refunded: 0, alertsResolved: 0 })
    expect(refundsOf(client)).toHaveLength(0)
    expect(client.alerts[0].status).toBe('open')

    client.ledgerReads.fail = false
    const next = await run(client, at)
    expect(next).toMatchObject({ refunded: 1, alertsResolved: 1 })
    expect(net(client)).toBe(0)
  })

  it('refunds nothing when the give-back read fails after the charge read', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START)
    const before = client.ledgerReads.count
    const from = client.from.bind(client)
    client.from = ((table: string) => {
      if (table === 'credit_transactions') client.ledgerReads.fail = client.ledgerReads.count === before + 1
      return from(table)
    }) as typeof client.from
    const summary = await run(client, afterGrace(START))
    expect(summary).toMatchObject({ unreadable: 1, refunded: 0 })
    expect(refundsOf(client)).toHaveLength(0)
  })

  it('keeps the alert open when the give-back fails, then closes it and the refund alert on the next run', async () => {
    let refuse = true
    const { client, quoteId, expiresAt } = await lostCharge()
    const rpc = client.rpc.bind(client)
    client.rpc = (async (name: string, args: RpcArgs = {}) => {
      if (name === 'refund_usage_difference' && refuse) return { data: null, error: { message: 'boom' } }
      return rpc(name, args)
    }) as typeof client.rpc
    const at = afterGrace(expiresAt)
    const failed = await run(client, at)
    expect(failed).toMatchObject({ refunded: 0, failed: 1, alertsResolved: 0 })
    expect(client.alerts.map((row) => [row.kind, row.dedupe_key, row.status])).toEqual([
      [CHECK_AD_UNKNOWN_CHARGE_ALERT, checkAdChargeId(quoteId, 0), 'open'],
      ['refund_failure', checkAdChargeId(quoteId, 0), 'open'],
    ])

    refuse = false
    const next = await run(client, at)
    expect(next).toMatchObject({ refunded: 1, alertsResolved: 2 })
    expect(client.alerts.map((row) => row.status)).toEqual(['resolved', 'resolved'])
    expect(net(client)).toBe(0)
  })

  it('gives back at most the cap per run and leaves the rest for the next run', async () => {
    const client = mediaClient()
    for (let n = 0; n <= HOLD_CLEANUP_MAX_REFUNDS; n += 1) abandoned(client, qid(n), START)
    const at = afterGrace(START)
    const first = await run(client, at)
    expect(first).toMatchObject({ refunded: HOLD_CLEANUP_MAX_REFUNDS, deferred: 1 })
    const second = await run(client, at)
    expect(second).toMatchObject({ refunded: 1, deferred: 0, alreadyClosed: HOLD_CLEANUP_MAX_REFUNDS })
    expect(net(client)).toBe(0)
  })

  it('reads only quotes from the lookback window, and fails the run when quotes cannot be read', async () => {
    const client = mediaClient()
    const now = new Date(START + HOLD_CLEANUP_LOOKBACK_MS + 60_000)
    abandoned(client, qid(1), START - 60_000)
    expect((await run(client, now)).scanned).toBe(0)
    client.quoteReads.fail = true
    await expect(run(client, now)).rejects.toThrow('quote read failed')
  })

  it('counts only this person\'s ledger rows', async () => {
    const client = mediaClient()
    abandoned(client, qid(1), START, {}, [])
    client.ledger.push({ publisher_id: OTHER, type: 'deduction', dedupe_id: checkAdChargeId(qid(1), 0), amount: -AD_REVIEW_HOLD_CENTS })
    expect(await run(client, afterGrace(START))).toMatchObject({ notCharged: 1, refunded: 0 })
  })

  describe('finished checks whose settle failed (Andre, 17 Nov)', () => {
    const EXACT = usageCents(0.012)
    const UNUSED = AD_REVIEW_HOLD_CENTS - EXACT
    /** When the settle alert was last raised: inside the quote's 15 minutes. */
    const RAISED = START + QUOTE_TTL - 60_000
    const ready = new Date(RAISED + HOLD_CLEANUP_SETTLE_DELAY_MS + 60_000)
    const settleMessage = (cents: number) => `Exact-cost settle of ${cents} cents FAILED (Ad check unused usage)`

    /** A real check that gave its result, then failed to give back what it did not use. */
    async function settleFailed() {
      let settleFails = true
      const client = mediaClient((name) => {
        if (name === 'refund_usage_difference' && settleFails) {
          settleFails = false
          return { data: null, error: { message: 'settle down' } }
        }
        return undefined
      })
      const options = {
        client: client as unknown as SupabaseClient,
        actor: staff,
        review: vi.fn(async () => reviewFixture()),
        now: () => START,
        prepareVideo: async () => ({ path: '/tmp/ad.mp4', cleanup: async () => undefined }),
      }
      const quoted = await checkAd(CALLER, { mediaId: MEDIA }, options)
      const quoteId = quoteIdFrom(quoted.text)
      const done = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
      expect(done.error).toBeUndefined()
      const chargeId = checkAdChargeId(quoteId, 0)
      const alert = client.alerts.find((row) => row.kind === 'refund_failure' && row.dedupe_key === chargeId)
      expect(alert).toMatchObject({ status: 'open', message: settleMessage(UNUSED), context: expect.objectContaining({ exactCents: EXACT }) })
      // The real table stamps this; the fake does not.
      alert!.last_seen_at = new Date(RAISED).toISOString()
      return { client, quoteId, chargeId, alert: alert! }
    }

    /** A settle alert written straight in, for a hold landed on the ledger. */
    function settleAlert(client: Client, chargeId: string, context: Record<string, unknown>, message = settleMessage(UNUSED)) {
      client.ledger.push({ publisher_id: CALLER, type: 'deduction', dedupe_id: chargeId, amount: -AD_REVIEW_HOLD_CENTS })
      const row = {
        id: `alert-${client.alerts.length + 1}`, kind: 'refund_failure', dedupe_key: chargeId, message, status: 'open',
        last_seen_at: new Date(RAISED).toISOString(),
        context: { rpc: 'refund_usage_difference', publisherId: CALLER, holdCents: AD_REVIEW_HOLD_CENTS, exactCents: EXACT, ...context },
      }
      client.alerts.push(row)
      return row
    }

    it('gives back the unused part once with the settle key, keeps the real cost, and closes the alert', async () => {
      const { client, quoteId, chargeId, alert } = await settleFailed()
      expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
      expect(net(client)).toBe(-AD_REVIEW_HOLD_CENTS)

      const summary = await run(client, ready)
      expect(summary).toMatchObject({ scanned: 0, finishedChecks: 1, refunded: 1, failed: 0, alertsResolved: 1 })
      expect(refundsOf(client).at(-1)?.args).toEqual(expect.objectContaining({
        p_dedupe_id: chargeId,
        p_amount: UNUSED,
        p_description: 'Ad check unused usage',
        p_usage_ref: `dd:${chargeId}`,
      }))
      expect(net(client)).toBe(-EXACT)
      expect(alert).toMatchObject({ status: 'resolved', resolved_by: null })
      expect(String((alert.context as Record<string, unknown>).autoResolved)).toContain(`kept its real cost (${EXACT} cents)`)
      expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')

      const again = await run(client, ready)
      expect(again).toMatchObject({ finishedChecks: 0, refunded: 0 })
      expect(net(client)).toBe(-EXACT)
    })

    it('waits until the quote has expired by the grace, so no retry or running check shares the charge', async () => {
      const { client } = await settleFailed()
      const early = await run(client, new Date(RAISED + HOLD_CLEANUP_SETTLE_DELAY_MS - 60_000))
      expect(early).toMatchObject({ finishedChecks: 0, refunded: 0 })
      expect(net(client)).toBe(-AD_REVIEW_HOLD_CENTS)
      expect(HOLD_CLEANUP_SETTLE_DELAY_MS).toBeGreaterThanOrEqual(QUOTE_TTL + HOLD_CLEANUP_GRACE_MS)
    })

    it('leaves a check that also failed its full give-back, a settle with no cost, and another tool\'s alert', async () => {
      const client = mediaClient()
      settleAlert(client, checkAdChargeId(qid(1), 0), { refundCents: AD_REVIEW_HOLD_CENTS })
      settleAlert(client, checkAdChargeId(qid(2), 0), { exactCents: undefined })
      settleAlert(client, checkAdChargeId(qid(3), 0), {}, 'Exact-cost settle of 60 cents FAILED (Video enhance unused usage)')
      const summary = await run(client, ready)
      expect(summary).toMatchObject({ finishedChecks: 0, refunded: 0 })
      expect(refundsOf(client)).toHaveLength(0)
      expect(client.alerts.map((row) => row.status)).toEqual(['open', 'open', 'open'])
    })

    it('closes the alert without money when the settle or a full give-back already landed', async () => {
      const client = mediaClient()
      const settled = checkAdChargeId(qid(1), 0)
      const returned = checkAdChargeId(qid(2), 0)
      settleAlert(client, settled, {})
      settleAlert(client, returned, {})
      client.ledger.push({ publisher_id: CALLER, type: 'refund', dedupe_id: usageDifferenceDedupeId(settled), amount: UNUSED })
      client.ledger.push({ publisher_id: CALLER, type: 'refund', dedupe_id: usageDifferenceDedupeId(`${returned}:returned`), amount: AD_REVIEW_HOLD_CENTS })
      const summary = await run(client, ready)
      expect(summary).toMatchObject({ finishedChecks: 2, refunded: 0, alreadyClosed: 2, alertsResolved: 2 })
      expect(refundsOf(client)).toHaveLength(0)
    })

    it('finds its alert behind a full page of other tools\' open refund alerts', async () => {
      const client = mediaClient()
      for (let n = 0; n < 200; n += 1) {
        client.alerts.push({
          id: `other-${n}`, kind: 'refund_failure', dedupe_key: `gen-${n}`, status: 'open',
          message: 'Exact-cost settle of 60 cents FAILED (Video enhance unused usage)',
          last_seen_at: new Date(RAISED - 60_000).toISOString(),
          context: { rpc: 'refund_usage_difference', publisherId: CALLER, exactCents: 5 },
        })
      }
      const alert = settleAlert(client, checkAdChargeId(qid(1), 0), {})
      expect(await run(client, ready)).toMatchObject({ finishedChecks: 1, refunded: 1 })
      expect(alert.status).toBe('resolved')
      expect(net(client)).toBe(-EXACT)
    })

    it('keeps the whole hold when the recorded cost used all of it, and leaves the alert to staff', async () => {
      const client = mediaClient()
      const alert = settleAlert(client, checkAdChargeId(qid(1), 0), { exactCents: AD_REVIEW_HOLD_CENTS })
      expect(await run(client, ready)).toMatchObject({ finishedChecks: 1, refunded: 0, alreadyClosed: 1 })
      expect(refundsOf(client)).toHaveLength(0)
      expect(alert.status).toBe('open')
    })

    it('never gives back on another person\'s ledger row, or while the ledger cannot be read', async () => {
      const client = mediaClient()
      const chargeId = checkAdChargeId(qid(1), 0)
      settleAlert(client, chargeId, {})
      client.ledger[0].publisher_id = OTHER
      expect(await run(client, ready)).toMatchObject({ finishedChecks: 1, unreadable: 1, refunded: 0 })

      client.ledger[0].publisher_id = CALLER
      client.ledgerReads.fail = true
      expect(await run(client, ready)).toMatchObject({ finishedChecks: 1, unreadable: 1, refunded: 0 })
      expect(refundsOf(client)).toHaveLength(0)

      client.ledgerReads.fail = false
      expect(await run(client, ready)).toMatchObject({ refunded: 1 })
      expect(net(client)).toBe(-EXACT)
    })

    it('keeps the alert open when the replayed settle fails, and gives it back on the next run', async () => {
      const { client, alert } = await settleFailed()
      const rpc = client.rpc.bind(client)
      let refuse = true
      client.rpc = (async (name: string, args: RpcArgs = {}) => {
        if (name === 'refund_usage_difference' && refuse) return { data: null, error: { message: 'boom' } }
        return rpc(name, args)
      }) as typeof client.rpc
      expect(await run(client, ready)).toMatchObject({ finishedChecks: 1, failed: 1, refunded: 0, alertsResolved: 0 })
      expect(alert.status).toBe('open')
      refuse = false
      expect(await run(client, ready)).toMatchObject({ refunded: 1, alertsResolved: 1 })
      expect(net(client)).toBe(-EXACT)
    })
  })

  it('still reports the run when the alerts cannot be read, and gives back nothing on a finished check', async () => {
    const { client, expiresAt } = await lostCharge()
    const from = client.from.bind(client)
    client.from = ((table: string) => {
      if (table !== 'ops_alerts') return from(table)
      const down = { data: null, error: { message: 'alerts down' } }
      const chain: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'in', 'lt', 'gte', 'like', 'order', 'limit']) chain[name] = () => chain
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(down).then(resolve)
      return chain
    }) as typeof client.from
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const summary = await run(client, new Date(expiresAt + HOLD_CLEANUP_SETTLE_DELAY_MS + 60_000))
    err.mockRestore()
    // The quote path's give-back still happened and is reported; the finished-check path read nothing.
    expect(summary).toMatchObject({ refunded: 1, finishedChecks: 0, unreadable: 1 })
    expect(net(client)).toBe(0)
  })

  describe('the one-off catch-up (Andre, 17 Nov)', () => {
    it('reads back past the 3-day look-back when asked, and only then', async () => {
      const client = mediaClient()
      const now = new Date(START + HOLD_CLEANUP_LOOKBACK_MS + 24 * 60 * 60 * 1000)
      abandoned(client, qid(1), START)
      expect(await run(client, now)).toMatchObject({ scanned: 0, refunded: 0 })
      const caughtUp = await settleExpiredCheckAdHolds(client as unknown as SupabaseClient, { now, since: new Date(START - 60_000) })
      expect(caughtUp).toMatchObject({ scanned: 1, refunded: 1 })
      expect(net(client)).toBe(0)
    })

    it('pages through more quotes than one run reads, and never skips one that shares the page\'s last timestamp', async () => {
      const client = mediaClient()
      for (let n = 0; n < HOLD_CLEANUP_MAX_QUOTES; n += 1) abandoned(client, qid(n), START + n * 1000, {}, [])
      // Two quotes expire in the same millisecond, across the page boundary; the second holds a charge.
      const boundary = START + (HOLD_CLEANUP_MAX_QUOTES - 1) * 1000
      abandoned(client, qid(HOLD_CLEANUP_MAX_QUOTES), boundary)
      const at = afterGrace(boundary)
      const first = await run(client, at)
      expect(first).toMatchObject({ scanned: HOLD_CLEANUP_MAX_QUOTES, truncated: true })
      expect(first.nextAfter).toBe(new Date(boundary).toISOString())
      const second = await settleExpiredCheckAdHolds(client as unknown as SupabaseClient, { now: at, after: first.nextAfter })
      // The boundary is read again (harmless), and the tied quote is not lost.
      expect(second).toMatchObject({ scanned: 2, refunded: 1, truncated: false, nextAfter: null })
      expect(net(client)).toBe(0)
    })

    it('keeps the page cursor at the earliest quote the cap deferred, so paging forward leaves none behind', async () => {
      const client = mediaClient()
      for (let n = 0; n < HOLD_CLEANUP_MAX_QUOTES; n += 1) abandoned(client, qid(n), START + n * 1000)
      const at = afterGrace(START + HOLD_CLEANUP_MAX_QUOTES * 1000)
      let after: string | null = null
      let calls = 0
      do {
        const page = await settleExpiredCheckAdHolds(client as unknown as SupabaseClient, { now: at, after })
        after = page.nextAfter
        calls += 1
      } while (after !== null && calls < 20)
      expect(after).toBeNull()
      expect(client.ledger.filter((row) => row.type === 'refund')).toHaveLength(HOLD_CLEANUP_MAX_QUOTES)
      expect(net(client)).toBe(0)
    })
  })

  it('waits longer than the MCP function can run', () => {
    const route = readFileSync(join(process.cwd(), 'src/app/api/mcp/route.ts'), 'utf8')
    const seconds = Number(/export const maxDuration = (\d+)/.exec(route)?.[1])
    expect(seconds).toBeGreaterThan(0)
    expect(HOLD_CLEANUP_GRACE_MS).toBeGreaterThanOrEqual(seconds * 1000 + 5 * 60 * 1000)
  })
})

describe('check_ad id wording (ENG-2170)', () => {
  it('tells the caller to pass mediaId, the id make_ad and list_library_links return', async () => {
    const none = await checkAd(CALLER, {}, { actor: { role: 'b2c' as const } })
    expect(none.text).toBe('Pass mediaId: the id from make_ad, start_video or list_library_links.')
    const both = await checkAd(CALLER, { adId: MEDIA, mediaId: MEDIA }, { actor: { role: 'b2c' as const } })
    expect(both.text).toContain('Pass one id: mediaId')
    expect(CHECK_AD_ID_NOT_FOUND).toContain('Pass mediaId')
    expect(CHECK_AD_ID_NOT_FOUND).not.toContain('adId')
  })

  it('names mediaId first in the tool description, the connect guide and the public tool line', () => {
    const route = readFileSync(join(process.cwd(), 'src/app/api/mcp/route.ts'), 'utf8')
    expect(route).toContain('Is this ad good before you post it? Pass mediaId: the id that make_ad')
    expect(route).not.toContain('Pass adId (a video in your workspace library)')
    const connect = readFileSync(join(process.cwd(), 'src/lib/mcp/connect.ts'), 'utf8')
    expect(connect).not.toContain('Pass \\`adId\\` or \\`mediaId\\`')
    const publicTools = readFileSync(join(process.cwd(), 'src/lib/mcp/public-tools.ts'), 'utf8')
    expect(publicTools).not.toContain('Pass adId or mediaId')
  })
})

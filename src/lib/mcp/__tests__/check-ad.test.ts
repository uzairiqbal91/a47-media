/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { AdReviewUnreadable, type AdReview, type AdReviewBrand, type ReelReview, type reviewAdVideo } from '@/lib/ads/ad-review'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import {
  adCheckData,
  CHECK_AD_ID_NOT_FOUND,
  checkAd,
  checkAdChargeId,
  checkAdQuoteText,
  formatAdCheck,
  quoteClipPath,
  reviewStoredAd,
  StoredAdUnavailable,
  usageDifferenceDedupeId,
  type CheckAdInput,
} from '@/lib/mcp/check-ad'
import { REEL_MODE_STAFF_ONLY } from '@/lib/mcp/reel-mode'
import { AD_REVIEW_HOLD_CENTS, usageCents } from '@/lib/usage/prices'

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
) {
  const queries: Query[] = []
  const rpcs: string[] = []
  const rpcArgs: Array<{ name: string; args: RpcArgs }> = []
  const ledger: LedgerRow[] = []
  const ledgerReads = { fail: false, count: 0 }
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
  function matches(row: Record<string, unknown>, filters: { op: 'eq' | 'gt'; column: string; value: unknown }[]) {
    return filters.every((filter) => {
      const value = row[filter.column]
      if (filter.op === 'eq') return value === filter.value
      return typeof value === 'string' && typeof filter.value === 'string' && value > filter.value
    })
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
        const filters: { op: 'eq' | 'gt'; column: string; value: unknown }[] = []
        const chain = {
          eq: (column: string, value: unknown) => {
            filters.push({ op: 'eq', column, value })
            return chain
          },
          gt: (column: string, value: unknown) => {
            filters.push({ op: 'gt', column, value })
            return chain
          },
          maybeSingle: async () => {
            const row = quoteRows.find((candidate) => matches(candidate, filters))
            return { data: row ? { ...row } : null, error: null }
          },
        }
        return chain
      },
      update(patch: Record<string, unknown>) {
        const filters: { op: 'eq' | 'gt'; column: string; value: unknown }[] = []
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
    rpcs,
    rpcArgs,
    ledger,
    ledgerReads,
    downloads,
    quoteRows,
    from(table: string) {
      if (table === 'check_ad_quotes') return quoteApi()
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

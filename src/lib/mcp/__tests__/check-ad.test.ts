/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { AdReviewUnreadable, type AdReview, type AdReviewBrand } from '@/lib/ads/ad-review'
import { LINK_NOT_FOUND, LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { McpToolAccessError } from '@/lib/mcp/tool-access'
import {
  adCheckData,
  checkAd,
  checkAdQuoteText,
  formatAdCheck,
  type CheckAdInput,
} from '@/lib/mcp/check-ad'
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

function reviewFixture(over: Partial<AdReview['checks']['hook']> = {}): AdReview {
  const pass = { pass: true, reason: 'Fine.' }
  const hook = { pass: false, reason: 'Open on a claim in the first 3 seconds.', ...over }
  return {
    v: 2,
    promptHash: 'test',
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
    },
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

function fakeClient(
  onTable: (table: string, filters: Filters, mode: 'maybe' | 'single') => { data: unknown; error: { message: string } | null },
  onRpc?: (name: string) => { data: unknown; error: { message: string } | null },
) {
  const queries: Query[] = []
  const rpcs: string[] = []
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
    downloads,
    quoteRows,
    from(table: string) {
      if (table === 'check_ad_quotes') return quoteApi()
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
    rpc: async (name: string) => {
      rpcs.push(name)
      if (onRpc) return onRpc(name)
      if (name === 'is_staff') return { data: false, error: null }
      if (name === 'deduct_credits') return { data: 40, error: null }
      return { data: 40, error: null }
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
  it('refuses a B2C caller before it reads the ad', async () => {
    const client = fakeClient(() => {
      throw new Error('should not read')
    })
    const review = vi.fn()
    await expect(checkAd(
      CALLER,
      { mediaId: MEDIA, confirmedUsageCents: AD_REVIEW_HOLD_CENTS },
      { client: client as unknown as SupabaseClient, actor: { role: 'b2c' }, review },
    )).rejects.toBeInstanceOf(McpToolAccessError)
    expect(review).not.toHaveBeenCalled()
    expect(client.queries).toEqual([])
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
    expect(quoted.error).toBe(true)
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
    expect(result.text).toBe(LINK_NOT_FOUND)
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
    expect(result.text).toBe(LINK_NOT_FOUND)
    expect(review).not.toHaveBeenCalled()
    expect(prepareVideo).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('deduct_credits')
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

  it('releases a quote when the charge fails, so the same quote can be retried', async () => {
    let deducts = 0
    const client = fakeClient((table, filters) => {
      if (table === 'ai_video_generations' && filters.publisher_id === CALLER) return { data: mediaRow(CALLER), error: null }
      return { data: null, error: null }
    }, (name) => {
      if (name === 'deduct_credits') {
        deducts += 1
        if (deducts === 1) return { data: null, error: { message: 'db down' } }
        return { data: 40, error: null }
      }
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
    const expiresAt = client.quoteRows.find((row) => row.quote_id === quoteId)?.expires_at
    const failed = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(failed.error).toBe(true)
    expect(failed.text).toContain('usage charge failed')
    expect(review).not.toHaveBeenCalled()
    expect(client.rpcs).not.toContain('refund_credits')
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
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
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
    expect(client.rpcs.filter((name) => name === 'refund_credits')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    expect(retried.text.startsWith('This ad did not pass.')).toBe(true)
    expect(retried.text).not.toContain('{')
    expect(retried.structured?.overall).toBe('fail')
    expect(review).toHaveBeenCalledTimes(2)
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(2)
    expect(client.rpcs.filter((name) => name === 'refund_credits')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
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
    expect(client.rpcs.filter((name) => name === 'refund_credits')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('done')
    const replay = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(replay.text).toBe(failed.text)
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(1)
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
    expect(client.rpcs.filter((name) => name === 'refund_credits')).toHaveLength(1)
    expect(client.quoteRows.find((row) => row.quote_id === quoteId)?.state).toBe('quoted')

    const retried = await checkAd(CALLER, { mediaId: MEDIA, quoteId }, options)
    expect(retried.error).toBeUndefined()
    expect(review).toHaveBeenCalledOnce()
    expect(client.rpcs.filter((name) => name === 'deduct_credits')).toHaveLength(2)
    expect(client.rpcs.filter((name) => name === 'refund_credits')).toHaveLength(1)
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
      return { data: null, error: null }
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

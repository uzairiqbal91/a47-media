/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { POST } from '@/app/api/mcp/route'
import { LINK_NOT_FOUND, LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { resizeAd, resizeAdQuoteText, SHAPE_AND_UPSCALE, SHAPE_AND_UPSCALE_QUOTE, type ResizeAdDeps, type ResizeAdInput } from '@/lib/mcp/resize-ad'
import { MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'
import { lumaReframeCents, topazUpscaleCents } from '@/lib/usage/prices'
import type { UpscaleSource } from '@/lib/ai/topaz-video-upscale'
import { TopazApiError } from '@/lib/ai/topaz-video-upscale'
import { ReframeError, resolveReframeSource, type ReframeQuote, type ReframeSource } from '@/lib/video-reframe/reframe-service'
import { tooLongMessage } from '@/lib/video-reframe/reframe-shape'
import { PUBLISHER_ID, makeChain } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const { readTopazStatus } = vi.hoisted(() => ({ readTopazStatus: vi.fn() }))
vi.mock('@/lib/ai/topaz-video-upscale', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/topaz-video-upscale')>()
  return { ...actual, readTopazStatus: (...args: unknown[]) => readTopazStatus(...args) }
})

const CALLER = '33333333-3333-4333-8333-333333333333'
const OTHER = '44444444-4444-4444-8444-444444444444'
const MEDIA = '99999999-9999-4999-8999-999999999999'
const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const QUOTE = '22222222-2222-4222-8222-222222222222'
const NOW = Date.parse('2026-11-08T12:00:00.000Z')
const b2c = { role: 'b2c' as const }
const staff = { role: 'staff' as const }

type Row = Record<string, unknown>
type Filter = { op: 'eq' | 'gt'; column: string; value: unknown }

function source(over: Partial<ReframeSource> = {}): ReframeSource {
  return {
    signedUrl: 'https://proj.supabase.co/signed',
    bytes: Buffer.alloc(0),
    container: 'mp4',
    durationSec: 8,
    probedDurationSec: 8,
    frameRate: 24,
    width: 720,
    height: 1280,
    ...over,
  }
}

function upscaleSource(): UpscaleSource {
  return {
    signedUrl: 'https://proj.supabase.co/signed',
    container: 'mp4',
    sizeBytes: 1000,
    durationSec: 8,
    frameRate: 24,
    width: 720,
    height: 1280,
    hasAudio: true,
  }
}

function memory(video: Row | null, jobs: Row[] = []) {
  const quotes: Row[] = []
  const match = (row: Row, filters: Filter[]) => filters.every((filter) => {
    const value = row[filter.column]
    if (filter.op === 'eq') return value === filter.value
    return typeof value === 'string' && typeof filter.value === 'string' && value > filter.value
  })
  const client = {
    quotes,
    from(table: string) {
      if (table === 'ai_video_generations') {
        const filters: Record<string, string> = {}
        const chain = {
          select: () => chain,
          eq: (column: string, value: string) => {
            filters[column] = value
            return chain
          },
          maybeSingle: async () => {
            if (!video) return { data: null, error: null }
            const same = Object.entries(filters).every(([key, value]) => video[key] === value)
            return { data: same ? { ...video } : null, error: null }
          },
        }
        return chain
      }
      if (table === 'video_reframes' || table === 'video_upscales') {
        const filters: Filter[] = []
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push({ op: 'eq' as const, column, value })
            return chain
          },
          maybeSingle: async () => {
            const row = jobs.find((candidate) => candidate.table === table && match(candidate, filters))
            return { data: row ? { ...row } : null, error: null }
          },
        }
        return chain
      }
      if (table !== 'resize_ad_quotes') throw new Error(`unexpected table ${table}`)
      return {
        insert(row: Row) {
          quotes.push({ ...row })
          const chain = {
            select: () => chain,
            maybeSingle: async () => ({ data: { quote_id: row.quote_id }, error: null }),
          }
          return chain
        },
        select() {
          const filters: Filter[] = []
          const chain = {
            eq: (column: string, value: unknown) => {
              filters.push({ op: 'eq' as const, column, value })
              return chain
            },
            maybeSingle: async () => {
              const row = quotes.find((candidate) => match(candidate, filters))
              return { data: row ? { ...row } : null, error: null }
            },
          }
          return chain
        },
        update(patch: Row) {
          const filters: Filter[] = []
          const chain = {
            eq: (column: string, value: unknown) => {
              filters.push({ op: 'eq' as const, column, value })
              return chain
            },
            gt: (column: string, value: unknown) => {
              filters.push({ op: 'gt' as const, column, value })
              return chain
            },
            select: () => chain,
            maybeSingle: async () => {
              const index = quotes.findIndex((candidate) => match(candidate, filters))
              if (index < 0) return { data: null, error: null }
              quotes[index] = { ...quotes[index], ...patch }
              return { data: { ...quotes[index] }, error: null }
            },
          }
          return chain
        },
      }
    },
    rpc: async () => {
      throw new Error('resize_ad must not charge on its own')
    },
  }
  return client
}

function video(publisherId = CALLER, workspaceId: string | null = null): Row {
  return {
    id: MEDIA,
    publisher_id: publisherId,
    client_workspace_id: workspaceId,
  }
}

function baseDeps(client: ReturnType<typeof memory>, over: ResizeAdDeps = {}): ResizeAdDeps {
  return {
    client: client as unknown as SupabaseClient,
    actor: b2c,
    now: () => NOW,
    createId: () => QUOTE,
    resolveSource: vi.fn(async () => ({ storagePath: `${CALLER}/clip.mp4`, generationId: MEDIA })),
    inspectReframe: async () => source(),
    reframeEnabled: () => true,
    upscaleEnabled: () => true,
    workspaceAccess: async () => 'ok',
    startReframe: vi.fn(async () => ({ kind: 'started' as const, id: 'reframe-job', status: 'processing' as const, cents: 1 })),
    startUpscale: vi.fn(async () => ({ kind: 'started' as const, id: 'upscale-job', status: 'processing' as const, cents: 1 })),
    ...over,
  }
}

async function quote(client: ReturnType<typeof memory>, input: ResizeAdInput = { mediaId: MEDIA, aspectRatio: '1:1' }, over: ResizeAdDeps = {}) {
  const deps = baseDeps(client, over)
  const result = await resizeAd(CALLER, input, deps)
  return { result, deps }
}

function quoteIdFrom(value: string): string {
  const id = /quoteId: ([0-9a-f-]{36})/.exec(value)?.[1]
  if (!id) throw new Error('missing quoteId')
  return id
}

const RETURNING = 'This resize failed. The charge is being returned.'
const REFUNDED = 'This resize failed and the charge was returned. Nothing was posted.'

function raceJobClient(table: 'video_reframes' | 'video_upscales', job: Row, quote: Row) {
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let rpcCalls = 0
  const match = (row: Row, filters: { column: string; value: unknown; op: 'eq' | 'in' }[]) => filters.every((filter) => {
    if (filter.op === 'eq') return row[filter.column] === filter.value
    return Array.isArray(filter.value) && filter.value.includes(row[filter.column])
  })
  const client = {
    release,
    rpcCalls: () => rpcCalls,
    from(name: string) {
      if (name === 'resize_ad_quotes') {
        const filters: { column: string; value: unknown; op: 'eq' | 'in' }[] = []
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => { filters.push({ column, value, op: 'eq' as const }); return chain },
          maybeSingle: async () => ({ data: match(quote, filters) ? { ...quote } : null, error: null }),
        }
        return chain
      }
      if (name !== table) {
        const empty = {
          select: () => empty,
          update: () => empty,
          eq: () => empty,
          in: () => empty,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (resolve: (value: unknown) => void) => { resolve({ data: null, error: null }) },
        }
        return empty
      }
      let patch: Row | null = null
      const filters: { column: string; value: unknown; op: 'eq' | 'in' }[] = []
      const run = () => {
        const hits = [job].filter((row) => match(row, filters))
        if (patch) for (const hit of hits) Object.assign(hit, patch)
        return hits
      }
      const chain = {
        update(next: Row) { patch = next; return chain },
        select: () => chain,
        eq(column: string, value: unknown) { filters.push({ column, value, op: 'eq' as const }); return chain },
        in(column: string, value: unknown[]) { filters.push({ column, value, op: 'in' as const }); return chain },
        maybeSingle: async () => {
          const hits = run()
          return { data: hits[0] ? { ...hits[0] } : null, error: null }
        },
        then: (resolve: (value: unknown) => void) => { run(); resolve({ data: null, error: null }) },
      }
      return chain
    },
    rpc: async () => {
      rpcCalls += 1
      await gate
      job.credits_refunded = true
      return { data: 1, error: null }
    },
    storage: { from: () => ({ remove: async () => ({ data: [], error: null }) }) },
  }
  return client
}

async function overlappingConfirm(table: 'video_reframes' | 'video_upscales', job: Row) {
  const quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  const quote = {
    quote_id: quoteId,
    publisher_id: CALLER,
    media_id: MEDIA,
    workspace_id: null,
    aspect_ratio: '1:1',
    upscale: table === 'video_upscales',
    cents: 135,
    reframe_cents: table === 'video_upscales' ? 0 : 135,
    upscale_cents: table === 'video_upscales' ? 135 : 0,
    expires_at: '2026-11-08T12:30:00.000Z',
    state: 'done',
    result_text: `We could not tell if this started. The charge stays until we know. Nothing was posted.\nid: ${job.id}`,
  }
  const db = raceJobClient(table, job, quote)
  const deps = baseDeps({} as never, { client: db as unknown as SupabaseClient })
  const input = { quoteId, confirmedUsageCents: 135 }
  const winner = resizeAd(CALLER, input, deps)
  await vi.waitFor(() => expect(db.rpcCalls()).toBe(1))
  const loser = await resizeAd(CALLER, input, deps)
  expect(loser).toEqual({ text: RETURNING, error: true })
  expect(db.rpcCalls()).toBe(1)
  db.release()
  const won = await winner
  expect(won).toEqual({ text: REFUNDED, error: true })
  expect(db.rpcCalls()).toBe(1)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('resize_ad quote', () => {
  it('quotes with lumaReframeCents and does not start', async () => {
    const client = memory(video())
    const { result, deps } = await quote(client)
    const cents = lumaReframeCents('720p', 8)
    expect(result.error).toBeUndefined() // ENG-2120: a quote is a normal answer
    expect(result.text).toBe(resizeAdQuoteText(QUOTE, cents))
    expect(result.text).toMatch(/^This would use \$[0-9]+\.[0-9]{2}\. Say yes to start\. Nothing is posted\. quoteId: /)
    expect(client.quotes[0]).toMatchObject({
      publisher_id: CALLER,
      media_id: MEDIA,
      aspect_ratio: '1:1',
      upscale: false,
      cents,
      reframe_cents: cents,
      upscale_cents: 0,
      state: 'quoted',
    })
    expect(deps.startReframe).not.toHaveBeenCalled()
    expect(deps.startUpscale).not.toHaveBeenCalled()
  })

  it('stores the service quote instead of a second price', async () => {
    const client = memory(video())
    const quoteReframe = vi.fn(async () => ({ cents: 12345 }) as ReframeQuote)
    const { result } = await quote(client, { mediaId: MEDIA, aspectRatio: '16:9' }, { quoteReframe })
    expect(quoteReframe).toHaveBeenCalledWith(
      expect.objectContaining({ durationSec: 8 }),
      expect.objectContaining({ mode: 'ai_fill', aspectRatio: '16:9', resolution: '720p' }),
      expect.objectContaining({ publisherId: CALLER, writePrompt: false }),
    )
    expect(result.text).toContain('This would use $123.45. Say yes to start. Nothing is posted.')
    expect(result.text).toContain('confirmedUsageCents: 12345.')
  })

  it('ENG-1987: a new shape plus sharpening is refused before any quote (it would sharpen the original)', async () => {
    const client = memory(video())
    const quoteUpscale = vi.fn(async () => ({ cents: topazUpscaleCents(4) }) as Awaited<ReturnType<NonNullable<ResizeAdDeps['quoteUpscale']>>>)
    const { result } = await quote(
      client,
      { mediaId: MEDIA, aspectRatio: '1:1', upscale: true },
      { quoteUpscale, inspectUpscale: async () => upscaleSource() },
    )
    expect(result).toEqual({ text: SHAPE_AND_UPSCALE, error: true })
    expect(quoteUpscale).not.toHaveBeenCalled()
    expect(client.quotes).toHaveLength(0)
  })

  it('squares a short ad when no shape is given', async () => {
    const client = memory(video())
    await quote(client, { mediaId: MEDIA })
    expect(client.quotes[0]?.aspect_ratio).toBe('1:1')
    expect(client.quotes[0]?.upscale).toBe(false)
  })

  it('sharpens a long ad when no shape is given', async () => {
    const client = memory(video())
    const quoteUpscale = vi.fn(async () => ({ cents: topazUpscaleCents(2) }) as Awaited<ReturnType<NonNullable<ResizeAdDeps['quoteUpscale']>>>)
    const { result } = await quote(client, { mediaId: MEDIA }, {
      inspectReframe: async () => {
        throw new ReframeError(tooLongMessage(15), 422, 'too_long')
      },
      inspectUpscale: async () => upscaleSource(),
      quoteUpscale,
    })
    expect(result.text).toBe(resizeAdQuoteText(QUOTE, topazUpscaleCents(2)))
    expect(client.quotes[0]).toMatchObject({ aspect_ratio: '', upscale: true, reframe_cents: 0 })
    expect(quoteUpscale).toHaveBeenCalledWith(expect.objectContaining({ durationSec: 8 }), '1080p')
  })

  it('refuses a reframe the service cannot run', async () => {
    const client = memory(video())
    const quoteUpscale = vi.fn()
    const { result } = await quote(client, { mediaId: MEDIA, aspectRatio: '1:1' }, {
      inspectReframe: async () => {
        throw new ReframeError(tooLongMessage(15), 422, 'too_long')
      },
      quoteUpscale,
    })
    expect(result).toEqual({ text: tooLongMessage(15), error: true })
    expect(client.quotes).toHaveLength(0)
    expect(quoteUpscale).not.toHaveBeenCalled()
  })

  it('refuses a shape the video already has', async () => {
    const client = memory(video())
    const { result, deps } = await quote(client, { mediaId: MEDIA, aspectRatio: '9:16' })
    expect(result.error).toBe(true)
    expect(result.text).toBe('This video is already 9:16')
    expect(client.quotes).toHaveLength(0)
    expect(deps.startReframe).not.toHaveBeenCalled()
  })

  it('hides an ad from another account', async () => {
    const client = memory(video(OTHER))
    const { result, deps } = await quote(client)
    expect(result).toEqual({ text: LINK_NOT_FOUND })
    expect(client.quotes).toHaveLength(0)
    expect(deps.resolveSource).not.toHaveBeenCalled()
  })

  it('hides an ad in a workspace this account cannot open', async () => {
    const client = memory(video(CALLER, WORKSPACE))
    const workspaceAccess = vi.fn(async () => 'no' as const)
    const { result, deps } = await quote(client, { mediaId: MEDIA, aspectRatio: '1:1' }, { workspaceAccess })
    expect(workspaceAccess).toHaveBeenCalledWith(expect.anything(), WORKSPACE, CALLER)
    expect(result).toEqual({ text: LINK_NOT_FOUND })
    expect(client.quotes).toHaveLength(0)
    expect(deps.resolveSource).not.toHaveBeenCalled()
  })

  it('copies a fal-only clip into storage, then quotes it', async () => {
    const row: Row = {
      ...video(),
      status: 'completed',
      storage_path: null,
      storage_provider: 'supabase',
      video_url: 'https://v3b.fal.media/files/clip.mp4',
      provider_video_url: 'https://v3b.fal.media/files/clip.mp4',
      reupload_status: 'pending',
    }
    const client = memory(row)
    const persistVideo = vi.fn(async () => {
      row.storage_path = `${CALLER}/${MEDIA}.mp4`
      return { ok: true as const, videoUrl: 'https://stored.example/clip.mp4', alreadyStored: false }
    })
    const { result } = await quote(client, { mediaId: MEDIA, aspectRatio: '1:1' }, {
      resolveSource: resolveReframeSource,
      persistVideo,
    })
    const cents = lumaReframeCents('720p', 8)
    expect(persistVideo).toHaveBeenCalledWith(expect.anything(), MEDIA, { pastWindow: true })
    expect(result.text).toBe(resizeAdQuoteText(QUOTE, cents))
    expect(client.quotes[0]).toMatchObject({ cents, reframe_cents: cents, upscale_cents: 0 })
  })

  it('copies a failed fal-only clip into storage, then quotes it', async () => {
    const row: Row = {
      ...video(),
      status: 'completed',
      storage_path: null,
      storage_provider: 'supabase',
      video_url: 'https://v3b.fal.media/files/clip.mp4',
      provider_video_url: 'https://v3b.fal.media/files/clip.mp4',
      reupload_status: 'failed',
    }
    const client = memory(row)
    const persistVideo = vi.fn(async () => {
      row.storage_path = `${CALLER}/${MEDIA}.mp4`
      return { ok: true as const, videoUrl: 'https://stored.example/clip.mp4', alreadyStored: false }
    })
    const { result } = await quote(client, { mediaId: MEDIA, aspectRatio: '1:1' }, {
      resolveSource: resolveReframeSource,
      persistVideo,
    })
    const cents = lumaReframeCents('720p', 8)
    expect(persistVideo).toHaveBeenCalledWith(expect.anything(), MEDIA, { pastWindow: true })
    expect(result.text).toBe(resizeAdQuoteText(QUOTE, cents))
    expect(client.quotes[0]).toMatchObject({ cents, reframe_cents: cents, upscale_cents: 0 })
  })

  it('gives the real reason when a save state cannot be copied', async () => {
    const row = {
      ...video(),
      status: 'completed',
      storage_path: null,
      storage_provider: 'supabase',
      video_url: 'https://v3b.fal.media/files/clip.mp4',
      provider_video_url: 'https://v3b.fal.media/files/clip.mp4',
      reupload_status: 'completed',
    }
    const client = memory(row)
    const persistVideo = vi.fn(async () => ({ ok: false as const, reason: 'saved without a file' }))
    const saved = await quote(client, { mediaId: MEDIA, aspectRatio: '1:1' }, {
      resolveSource: resolveReframeSource,
      persistVideo,
    })
    expect(saved.result).toEqual({
      text: 'This video is marked saved, but the file is not in our storage.',
      error: true,
    })
    expect(saved.result.text).not.toContain('not pending')
    expect(client.quotes).toHaveLength(0)

    const refused = await quote(memory(row), { mediaId: MEDIA, aspectRatio: '1:1' }, {
      resolveSource: resolveReframeSource,
      persistVideo: vi.fn(async () => ({ ok: false as const, reason: 'not pending' })),
    })
    expect(refused.result).toEqual({
      text: 'This video cannot be copied into storage from its current save state.',
      error: true,
    })
    expect(refused.result.text).not.toContain('not pending')
  })

  it('says the source link expired instead of asking for a retry', async () => {
    const row = {
      ...video(),
      status: 'completed',
      storage_path: null,
      storage_provider: 'supabase',
      video_url: 'https://v3b.fal.media/files/expired.mp4',
      provider_video_url: 'https://v3b.fal.media/files/expired.mp4',
      reupload_status: 'pending',
    }
    const client = memory(row)
    const persistVideo = vi.fn(async () => ({ ok: false as const, reason: 'Failed to download video (HTTP 403)' }))
    const { result } = await quote(client, { mediaId: MEDIA, aspectRatio: '1:1' }, {
      resolveSource: resolveReframeSource,
      persistVideo,
    })
    expect(result).toEqual({
      text: 'The source link for this video has expired (HTTP 403), so it cannot be copied into storage.',
      error: true,
    })
    expect(result.text).not.toContain('Try again in a minute')
    expect(client.quotes).toHaveLength(0)
  })

  it('does not copy a fal clip or a path the caller does not own', async () => {
    const fal = {
      ...video(OTHER),
      status: 'completed',
      storage_path: null,
      storage_provider: 'supabase',
      video_url: 'https://v3b.fal.media/files/clip.mp4',
      provider_video_url: 'https://v3b.fal.media/files/clip.mp4',
    }
    const falClient = memory(fal)
    const persistFal = vi.fn()
    const hidden = await quote(falClient, { mediaId: MEDIA, aspectRatio: '1:1' }, {
      resolveSource: resolveReframeSource,
      persistVideo: persistFal,
    })
    expect(hidden.result).toEqual({ text: LINK_NOT_FOUND })
    expect(persistFal).not.toHaveBeenCalled()
    expect(falClient.quotes).toHaveLength(0)

    const foreign = { ...video(), status: 'completed', storage_path: `${OTHER}/clip.mp4` }
    const foreignClient = memory(foreign)
    const persistForeign = vi.fn()
    const refused = await quote(foreignClient, { mediaId: MEDIA, aspectRatio: '1:1' }, {
      resolveSource: resolveReframeSource,
      persistVideo: persistForeign,
    })
    expect(refused.result).toEqual({ text: 'That file is not in this account.', error: true })
    expect(persistForeign).not.toHaveBeenCalled()
    expect(foreignClient.quotes).toHaveLength(0)
  })

  it('does not start from a number alone', async () => {
    const client = memory(video())
    const result = await resizeAd(CALLER, { mediaId: MEDIA, confirmedUsageCents: 216 }, baseDeps(client))
    expect(result).toEqual({
      text: 'Pass the quoteId from the quote. A number by itself does not start the resize.',
      error: true,
    })
    expect(client.quotes).toHaveLength(0)
  })
})

describe('resize_ad confirm', () => {
  it('starts only when the quote id and the cents match', async () => {
    const client = memory(video())
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const quoteId = quoteIdFrom(quoted.text)
    const startedDeps = baseDeps(client, {
      startReframe: vi.fn(async () => ({ kind: 'started' as const, id: 'reframe-job', status: 'processing' as const, cents })),
    })
    const wrong = await resizeAd(CALLER, { quoteId, confirmedUsageCents: cents + 1 }, startedDeps)
    expect(wrong).toEqual({ text: 'That quote does not match this ad.', error: true })
    expect(startedDeps.startReframe).not.toHaveBeenCalled()

    const started = await resizeAd(CALLER, { quoteId, confirmedUsageCents: cents }, startedDeps)
    expect(started.error).toBeUndefined()
    expect(started.text).toBe('Started. It saves to your library when it is ready. Nothing was posted.\nid: reframe-job')
    expect(startedDeps.startReframe).toHaveBeenCalledTimes(1)
    expect(startedDeps.startReframe).toHaveBeenCalledWith(
      expect.anything(),
      CALLER,
      { storagePath: `${CALLER}/clip.mp4`, generationId: MEDIA },
      expect.objectContaining({ mode: 'ai_fill', aspectRatio: '1:1', resolution: '720p' }),
      cents,
      null,
    )
    expect(startedDeps.startUpscale).not.toHaveBeenCalled()
    expect(client.quotes[0]?.state).toBe('done')

    const again = await resizeAd(CALLER, { quoteId, confirmedUsageCents: cents }, startedDeps)
    expect(again.text).toBe(started.text)
    expect(startedDeps.startReframe).toHaveBeenCalledTimes(1)
  })

  it('lets a staff caller confirm the same way', async () => {
    const client = memory(video())
    const cents = lumaReframeCents('720p', 8)
    const deps = baseDeps(client, { actor: staff })
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA }, deps)
    const started = await resizeAd(
      CALLER,
      { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents },
      deps,
    )
    expect(started.text).toContain('Nothing was posted.')
    expect(deps.startReframe).toHaveBeenCalledTimes(1)
  })

  it('ENG-1987: an older quote for a shape plus sharpening is not started, and says nothing was charged', async () => {
    const client = memory(video())
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    // A combined quote saved before the refusal existed.
    Object.assign(client.quotes[0] ?? {}, { upscale: true })
    const deps = baseDeps(client)
    const result = await resizeAd(CALLER, { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: lumaReframeCents('720p', 8) }, deps)
    expect(result).toEqual({ text: SHAPE_AND_UPSCALE_QUOTE, error: true })
    expect(deps.startReframe).not.toHaveBeenCalled()
    expect(client.quotes[0]?.state).toBe('quoted')
  })

  it('does not start when reframe is switched off', async () => {
    const client = memory(video())
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const deps = baseDeps(client, { reframeEnabled: () => false })
    const result = await resizeAd(
      CALLER,
      { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents },
      deps,
    )
    expect(result).toEqual({ text: 'Reframe is not switched on, so nothing was started.', error: true })
    expect(deps.startReframe).not.toHaveBeenCalled()
    expect(client.quotes[0]?.state).toBe('quoted')
  })

  it('shows a higher price again and does not start', async () => {
    const client = memory(video())
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const quoteId = quoteIdFrom(quoted.text)
    const deps = baseDeps(client, {
      startReframe: vi.fn(async () => ({ kind: 'price_changed' as const, quote: { cents: 200 } as ReframeQuote })),
    })
    const result = await resizeAd(CALLER, { quoteId, confirmedUsageCents: lumaReframeCents('720p', 8) }, deps)
    expect(result.text).toBe(resizeAdQuoteText(quoteId, 200))
    expect(client.quotes[0]).toMatchObject({ state: 'quoted', cents: 200, reframe_cents: 200 })
    expect(deps.startUpscale).not.toHaveBeenCalled()
  })

  it('puts the quote back when usage is used up', async () => {
    const client = memory(video())
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const deps = baseDeps(client, {
      startReframe: vi.fn(async () => ({ kind: 'insufficient' as const, required: cents })),
    })
    const result = await resizeAd(CALLER, { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents }, deps)
    expect(result).toEqual({ text: 'Your weekly usage is used up, so this was not started.', error: true })
    expect(client.quotes[0]?.state).toBe('quoted')
  })

  it('refuses an expired quote', async () => {
    const client = memory(video())
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const deps = baseDeps(client, { now: () => NOW + 16 * 60 * 1000 })
    const result = await resizeAd(
      CALLER,
      { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: lumaReframeCents('720p', 8) },
      deps,
    )
    expect(result).toEqual({ text: 'That quote expired. Ask for a new quote.', error: true })
    expect(deps.startReframe).not.toHaveBeenCalled()
  })

  it('returns a server error when the quote cannot be saved', async () => {
    const client = memory(video())
    client.from = ((table: string) => {
      if (table === 'resize_ad_quotes') {
        return {
          insert: () => ({
            select: () => ({
              maybeSingle: async () => ({ data: null, error: { message: 'missing relation' } }),
            }),
          }),
        }
      }
      return memory(video()).from(table)
    }) as typeof client.from
    const result = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    expect(result).toEqual({ text: LINK_SERVER_ERROR, error: true })
  })
})

const RAW_KEY = 'personal-key-personal-key-personal'

function installClient(staffUser: boolean) {
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      if (name === 'publishers') return makeChain({ data: { is_staff: staffUser }, error: null })
      if (name === 'api_keys') {
        return makeChain({
          data: { publisher_id: PUBLISHER_ID, scopes: ['media:read', 'media:write'], revoked_at: null },
          error: null,
        })
      }
      if (name === 'ai_video_generations' || name === 'resize_ad_quotes') {
        return makeChain({ data: null, error: null })
      }
      throw new Error(`unexpected table ${name}`)
    },
    rpc: async (name: string) => {
      if (name === 'is_staff') return { data: staffUser, error: null }
      return { data: null, error: null }
    },
  }) as never)
}

function post(body: unknown) {
  return POST(new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${RAW_KEY}`,
    },
    body: JSON.stringify(body),
  }))
}

async function rpcText(res: Response): Promise<{ error?: boolean; text: string }> {
  const raw = await res.text()
  const dataLines = raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice('data:'.length).trim())
  const parsed = JSON.parse(dataLines.at(-1) || raw) as {
    result?: { isError?: boolean; content?: { text?: string }[] }
  }
  return {
    error: parsed.result?.isError,
    text: parsed.result?.content?.map((part) => part.text ?? '').join('\n') ?? '',
  }
}

describe('resize_ad review blockers', () => {
  it('does not put a failed refund back to quoted', async () => {
    const client = memory(video())
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const deps = baseDeps(client, {
      startReframe: vi.fn(async () => {
        throw new ReframeError(
          'The AI fill did not start. The refund did not go through, so the charge is still on your account.',
          502,
          'refund_failed',
        )
      }),
    })
    const result = await resizeAd(CALLER, { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents }, deps)
    expect(result.error).toBe(true)
    expect(result.text).toContain('refund did not go through')
    expect(client.quotes[0]?.state).toBe('done')
  })

  it('keeps isError when that failed refund is read again', async () => {
    const client = memory(video())
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const message = 'The AI fill did not start. The refund did not go through, so the charge is still on your account.'
    const deps = baseDeps(client, {
      startReframe: vi.fn(async () => {
        throw new ReframeError(message, 502, 'refund_failed')
      }),
    })
    const quoteId = quoteIdFrom(quoted.text)
    const first = await resizeAd(CALLER, { quoteId, confirmedUsageCents: cents }, deps)
    expect(first).toEqual({ text: message, error: true })
    const again = await resizeAd(CALLER, { quoteId, confirmedUsageCents: cents }, deps)
    expect(again).toEqual({ text: message, error: true })
    expect(deps.startReframe).toHaveBeenCalledTimes(1)
  })

  it('reports an unknown submit as pending, not started', async () => {
    const client = memory(video())
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const deps = baseDeps(client, {
      startReframe: vi.fn(async () => ({ kind: 'pending' as const, id: 'job-pending', status: 'checking' as const, cents })),
    })
    const result = await resizeAd(CALLER, { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents }, deps)
    expect(result.error).toBe(true)
    expect(result.text).toContain('could not tell if this started')
    expect(result.text).not.toContain('Started.')
    expect(client.quotes[0]?.state).toBe('done')
  })

  it('reads a failed refunded job on replay instead of the old Started line', async () => {
    const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const client = memory(video(), [{
      table: 'video_reframes',
      id: jobId,
      status: 'failed',
      credits_refunded: true,
      result_generation_id: null,
    }])
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const deps = baseDeps(client, {
      startReframe: vi.fn(async () => ({ kind: 'started' as const, id: jobId, status: 'processing' as const, cents })),
    })
    const started = await resizeAd(CALLER, { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents }, deps)
    expect(started.text).toContain('Started.')
    const again = await resizeAd(CALLER, { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents }, deps)
    expect(again.error).toBe(true)
    expect(again.text).toBe('This resize failed and the charge was returned. Nothing was posted.')
    expect(again.text).not.toContain('Started.')
    expect(deps.startReframe).toHaveBeenCalledTimes(1)
  })

  it('reports a held job as refunded once the reconciler closes it', async () => {
    const jobId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const job = {
      table: 'video_reframes',
      id: jobId,
      status: 'checking',
      credits_refunded: false,
      result_generation_id: null,
      fal_request_id: null,
    }
    const client = memory(video(), [job])
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    const deps = baseDeps(client, {
      startReframe: vi.fn(async () => ({ kind: 'pending' as const, id: jobId, status: 'checking' as const, cents })),
      reconcileReframe: vi.fn(async () => {
        job.status = 'failed'
        job.credits_refunded = true
        return 'failed' as const
      }),
    })
    const quoteId = quoteIdFrom(quoted.text)
    const first = await resizeAd(CALLER, { quoteId, confirmedUsageCents: cents }, deps)
    expect(first.error).toBe(true)
    expect(first.text).toContain('could not tell if this started')
    const again = await resizeAd(CALLER, { quoteId, confirmedUsageCents: cents }, deps)
    expect(again).toEqual({
      text: 'This resize failed and the charge was returned. Nothing was posted.',
      error: true,
    })
    expect(deps.startReframe).toHaveBeenCalledTimes(1)
    expect(deps.reconcileReframe).toHaveBeenCalledTimes(1)
  })

  it('says the charge is still there only after the refund call is marked failed', async () => {
    const jobId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const client = memory(video(), [{
      table: 'video_reframes',
      id: jobId,
      status: 'failed',
      credits_refunded: false,
      error_message: 'refund_error: rpc down',
      result_generation_id: null,
    }])
    const cents = lumaReframeCents('720p', 8)
    const quoted = await resizeAd(CALLER, { mediaId: MEDIA, aspectRatio: '1:1' }, baseDeps(client))
    client.quotes[0].state = 'done'
    client.quotes[0].result_text = `id: ${jobId}`
    const again = await resizeAd(CALLER, { quoteId: quoteIdFrom(quoted.text), confirmedUsageCents: cents }, baseDeps(client))
    expect(again).toEqual({
      text: 'This resize failed. The refund did not go through, so the charge is still on your account.',
      error: true,
    })
  })

  it('refunds one overlapping reframe confirm and tells the other the charge is being returned', async () => {
    const created = new Date(Date.now() - 16 * 60 * 1000).toISOString()
    await overlappingConfirm('video_reframes', {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      publisher_id: CALLER,
      mode: 'ai_fill',
      status: 'checking',
      fal_request_id: null,
      credit_cost: 135,
      credits_refunded: false,
      error_message: null,
      created_at: created,
      updated_at: created,
      result_generation_id: null,
    })
  })

  it('refunds one overlapping upscale confirm and tells the other the charge is being returned', async () => {
    const created = new Date(Date.now() - 16 * 60 * 1000).toISOString()
    readTopazStatus.mockRejectedValue(new TopazApiError('not found', 'rejected', 404))
    await overlappingConfirm('video_upscales', {
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      publisher_id: CALLER,
      status: 'checking',
      topaz_request_id: 'req-missing',
      credit_cost: 135,
      credits_refunded: false,
      error_message: null,
      created_at: created,
      updated_at: created,
      result_generation_id: null,
    })
  })

  it('refuses a path that leaves this account before any storage call', async () => {
    for (const storage_path of [
      `${CALLER}/../secret.mp4`,
      `${CALLER}/%2e%2e/secret.mp4`,
      `${CALLER}/./clip.mp4`,
      `${CALLER}\\clip.mp4`,
    ]) {
      const client = memory({ ...video(), storage_path })
      const { result, deps } = await quote(client)
      expect(result).toEqual({ text: 'That file is not in this account.', error: true })
      expect(deps.resolveSource).not.toHaveBeenCalled()
      expect(client.quotes).toHaveLength(0)
    }
  })
})

describe('POST /api/mcp resize_ad', () => {
  it('lets a B2C key reach the ownership check', async () => {
    installClient(false)
    const result = await rpcText(await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'resize_ad', arguments: { mediaId: MEDIA } },
    }))
    expect(result.text).toBe(LINK_NOT_FOUND)
    expect(result.text).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
    expect(result.error).not.toBe(true)
  })

  it('lets a staff key reach the same check', async () => {
    installClient(true)
    const result = await rpcText(await post({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'resize_ad', arguments: { mediaId: MEDIA } },
    }))
    expect(result.text).toBe(LINK_NOT_FOUND)
    expect(result.text).not.toContain(MCP_TOOL_ROLE_REFUSAL_SUFFIX)
  })
})

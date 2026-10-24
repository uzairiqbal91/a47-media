import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { burnShowcaseLogo, extractShowcaseFrame, showcaseVideoSize, uploadVideoToStorage } = vi.hoisted(() => ({
  burnShowcaseLogo: vi.fn(),
  extractShowcaseFrame: vi.fn(),
  showcaseVideoSize: vi.fn(),
  uploadVideoToStorage: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/storage/upload-video', () => ({ uploadVideoToStorage }))
vi.mock('@/lib/dashboard/showcase-logo-exec', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dashboard/showcase-logo-exec')>()),
  burnShowcaseLogo,
  extractShowcaseFrame,
  showcaseVideoSize,
}))

import {
  LOGO_BURN_FAILURE_LIMIT,
  logoBurnDue,
  nextShowcaseLogoPost,
  publishHeldShowcaseInline,
  publishStoredShowcaseLogo,
} from '../showcase-logo-publish'

type Row = Record<string, unknown>

function client(rows: Row[]) {
  const reads: string[] = []
  const storage = {
    from: () => ({
      upload: vi.fn(async () => ({ error: null })),
      download: vi.fn(async () => ({ data: null, error: { message: 'not here' } })),
    }),
  }
  return {
    reads,
    storage,
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      let op: 'select' | 'update' = 'select'
      let patch: Row = {}
      let limitN = 100
      let sortKey: string | null = null
      let rangeFrom = 0
      let rangeTo = Number.POSITIVE_INFINITY
      let ranged = false
      const api = {
        select() {
          if (op === 'select') reads.push(table)
          return api
        },
        update(next: Row) { op = 'update'; patch = next; return api },
        eq(col: string, value: unknown) { filters.push((row) => row[col] === value); return api },
        not(col: string, operator: string, value: unknown) {
          if (operator === 'is') filters.push((row) => row[col] != value)
          return api
        },
        or(expr: string) {
          filters.push((row) => {
            if (row.generation_claimed_at == null) return true
            const quoted = expr.match(/lt\."([^"]+)"/)
            return quoted ? String(row.generation_claimed_at) < quoted[1] : false
          })
          return api
        },
        order(col: string) { sortKey = col; return api },
        limit(count: number) { limitN = count; return api },
        range(from: number, to: number) {
          rangeFrom = from
          rangeTo = to
          ranged = true
          return api
        },
        maybeSingle() {
          const result = run()
          return Promise.resolve({ data: result.data[0] ?? null, error: null })
        },
        then(resolve: (value: { data: Row[]; error: null }) => void, reject?: (reason: unknown) => void) {
          return Promise.resolve(run()).then(resolve, reject)
        },
      }
      function run() {
        let matched = rows.filter((row) => filters.every((filter) => filter(row)))
        if (sortKey) {
          const key = sortKey
          matched = [...matched].sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')))
        }
        if (op === 'update') {
          for (const row of matched) Object.assign(row, patch)
        }
        const windowed = ranged ? matched.slice(rangeFrom, rangeTo + 1) : matched.slice(0, limitN)
        return { data: windowed, error: null }
      }
      return api
    },
  }
}

function held(overrides: Row = {}): Row & { id: string } {
  return {
    id: 'row-1',
    status: 'held',
    title: 'Market walk',
    prompt: 'A walk through the market',
    settings: { aspectRatio: '9:16', width: 1080, height: 1920, creditCost: 40 },
    final_video_url: 'https://v3b.fal.media/files/final.mp4',
    owned_video_url: null,
    owned_poster_path: '/inspiration/posters/showcase-recipe.webp',
    reviewed_by: 'user-1',
    reviewed_at: '2026-10-05T00:00:00.000Z',
    model_key: 'seedance-2-5',
    generation_claimed_at: null,
    generation_error: null,
    logo_corner: 'top-right',
    logo_width_ratio: 0.3,
    logo_margin_px: 48,
    ...overrides,
  }
}

describe('scheduled showcase logo run (ENG-1520)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      arrayBuffer: async () => Uint8Array.from([9, 9]).buffer,
    })))
    burnShowcaseLogo.mockResolvedValue(Buffer.from('mp4'))
    extractShowcaseFrame.mockResolvedValue(Buffer.from('frame'))
    showcaseVideoSize.mockResolvedValue({ width: 1080, height: 1920 })
    uploadVideoToStorage.mockResolvedValue({ videoUrl: 'https://cdn.example/logo.mp4' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('picks the oldest held post that is ready for its logo', async () => {
    const rows = [
      held({ id: 'newer', reviewed_at: '2026-10-06T00:00:00.000Z' }),
      held({ id: 'no-logo', reviewed_at: '2026-10-01T00:00:00.000Z', logo_corner: null }),
      held({ id: 'on-home', reviewed_at: '2026-10-02T00:00:00.000Z', owned_video_url: 'https://cdn.example/x.mp4' }),
      held({ id: 'no-owner', reviewed_at: '2026-10-02T12:00:00.000Z', reviewed_by: null }),
      held({ id: 'claimed', reviewed_at: '2026-10-03T00:00:00.000Z', generation_claimed_at: new Date().toISOString() }),
      held({ id: 'stopped', reviewed_at: '2026-10-03T12:00:00.000Z', settings: { logoBurnFailures: 3, logoBurnFailedAt: '2026-10-01T00:00:00.000Z' } }),
      held({ id: 'oldest', reviewed_at: '2026-10-04T00:00:00.000Z' }),
    ]
    const service = client(rows)
    await expect(nextShowcaseLogoPost(service as never)).resolves.toMatchObject({ id: 'oldest' })
    expect(service.reads).toEqual(['showcase_intake'])
  })

  it('leaves a post claimed 7 minutes ago to the run still burning it, and takes over after 11', async () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString()
    const row = held({ generation_claimed_at: minutesAgo(7) })
    const service = client([row])

    await expect(nextShowcaseLogoPost(service as never)).resolves.toBeNull()
    await expect(publishStoredShowcaseLogo(service as never, row, '/tmp/ffmpeg')).resolves.toBe('waiting')
    expect(burnShowcaseLogo).not.toHaveBeenCalled()
    expect(row.status).toBe('held')

    row.generation_claimed_at = minutesAgo(12)
    await expect(nextShowcaseLogoPost(service as never)).resolves.toMatchObject({ id: 'row-1' })
    await expect(publishStoredShowcaseLogo(service as never, row, '/tmp/ffmpeg')).resolves.toBe('published')
    expect(burnShowcaseLogo).toHaveBeenCalledTimes(1)
  })

  it('skips a full page of stopped burns and still finds the next ready post', async () => {
    const stopped = Array.from({ length: 25 }, (_, index) => held({
      id: `stopped-${index}`,
      reviewed_at: `2026-10-01T00:${String(index).padStart(2, '0')}:00.000Z`,
      settings: { logoBurnFailures: 3, logoBurnFailedAt: '2026-10-01T00:00:00.000Z' },
    }))
    const service = client([...stopped, held({ id: 'ready', reviewed_at: '2026-10-02T00:00:00.000Z' })])
    await expect(nextShowcaseLogoPost(service as never)).resolves.toMatchObject({ id: 'ready' })
    expect(service.reads).toEqual(['showcase_intake', 'showcase_intake'])
  })

  it('reports nothing waiting after one read', async () => {
    const service = client([held({ status: 'published' }), held({ id: 'row-2', logo_corner: null })])
    await expect(nextShowcaseLogoPost(service as never)).resolves.toBeNull()
    expect(service.reads).toEqual(['showcase_intake'])
  })

  it('waits ten minutes after a failed burn before trying again', () => {
    const now = Date.parse('2026-10-21T12:00:00.000Z')
    expect(logoBurnDue({}, now)).toBe(true)
    expect(logoBurnDue({ logoBurnFailures: 1, logoBurnFailedAt: '2026-10-21T11:55:00.000Z' }, now)).toBe(false)
    expect(logoBurnDue({ logoBurnFailures: 2, logoBurnFailedAt: '2026-10-21T11:49:00.000Z' }, now)).toBe(true)
    expect(logoBurnDue({ logoBurnFailures: 3, logoBurnFailedAt: '2026-10-20T00:00:00.000Z' }, now)).toBe(false)
  })

  it('burns the stored logo plan and publishes the post', async () => {
    const row = held({ logo_corner: 'bottom-right', logo_width_ratio: 0.12, logo_margin_px: 16 })
    const service = client([row])
    await expect(publishStoredShowcaseLogo(service as never, row, '/tmp/ffmpeg')).resolves.toBe('published')
    expect(burnShowcaseLogo).toHaveBeenCalledWith(expect.objectContaining({ corner: 'bottom-right', widthRatio: 0.12, marginPx: 16, modelKey: 'seedance-2-5' }))
    expect(row.status).toBe('published')
    expect(row.owned_video_url).toBe('https://cdn.example/logo.mp4')
    expect(row.generation_claimed_at).toBeNull()
  })

  it(`stops after ${LOGO_BURN_FAILURE_LIMIT} failed burns and says so on the card`, async () => {
    burnShowcaseLogo.mockRejectedValue(new Error('ffmpeg timed out after 240s'))
    const row = held()
    const service = client([row])
    const start = Date.parse('2026-10-21T12:00:00.000Z')

    vi.useFakeTimers()
    try {
      for (let attempt = 1; attempt <= LOGO_BURN_FAILURE_LIMIT; attempt += 1) {
        vi.setSystemTime(start + (attempt - 1) * 11 * 60 * 1000)
        const next = await nextShowcaseLogoPost(service as never)
        expect(next?.id).toBe('row-1')
        const outcome = await publishStoredShowcaseLogo(service as never, next!, '/tmp/ffmpeg')
        expect(outcome).toBe(attempt === LOGO_BURN_FAILURE_LIMIT ? 'failed' : 'waiting')
        expect((row.settings as Row).logoBurnFailures).toBe(attempt)
        expect(row.generation_claimed_at).toBeNull()
        if (attempt < LOGO_BURN_FAILURE_LIMIT) {
          expect(row.generation_error).toBe('ffmpeg timed out after 240s')
          // Inside the back-off window the post is skipped.
          vi.setSystemTime(start + (attempt - 1) * 11 * 60 * 1000 + 60_000)
          await expect(nextShowcaseLogoPost(service as never)).resolves.toBeNull()
        }
      }
      expect(row.generation_error).toBe('Logo failed 3 times: ffmpeg timed out after 240s')
      expect(row.status).toBe('held')
      // Other settings keys survive the failure record.
      expect(row.settings).toMatchObject({ aspectRatio: '9:16', width: 1080, height: 1920, creditCost: 40 })

      vi.setSystemTime(start + 24 * 60 * 60 * 1000)
      await expect(nextShowcaseLogoPost(service as never)).resolves.toBeNull()
      expect(burnShowcaseLogo).toHaveBeenCalledTimes(LOGO_BURN_FAILURE_LIMIT)
    } finally {
      vi.useRealTimers()
    }
  })

  it('staff Burn Logo & Publish resets the count and tries again', async () => {
    const row = held({
      settings: { aspectRatio: '9:16', width: 1080, height: 1920, logoBurnFailures: 3, logoBurnFailedAt: '2026-10-21T11:00:00.000Z' },
      generation_error: 'Logo failed 3 times: ffmpeg timed out after 240s',
    })
    const service = client([row])
    burnShowcaseLogo.mockRejectedValueOnce(new Error('ffmpeg exited 1'))

    await expect(publishHeldShowcaseInline(service as never, 'row-1', 'staff-1', '/tmp/ffmpeg')).rejects.toThrow('ffmpeg exited 1')
    expect(row.settings).toEqual({ aspectRatio: '9:16', width: 1080, height: 1920 })
    expect(row.generation_error).toBe('ffmpeg exited 1')
    // A fresh count: the scheduled run picks the post up again.
    await expect(nextShowcaseLogoPost(service as never)).resolves.toMatchObject({ id: 'row-1' })

    await expect(publishHeldShowcaseInline(service as never, 'row-1', 'staff-1', '/tmp/ffmpeg')).resolves.toMatchObject({ success: true, id: 'row-1' })
    expect(row.status).toBe('published')
    expect(row.generation_error).toBeNull()
  })
})

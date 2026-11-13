/**
 * @vitest-environment node
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const execFile = vi.hoisted(() => vi.fn())
const uploadVideoToStorage = vi.hoisted(() => vi.fn())
const deleteVideoFromStorage = vi.hoisted(() => vi.fn())

vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => execFile(...args),
}))

vi.mock('@/lib/storage/upload-video', () => ({
  uploadVideoToStorage: (...args: unknown[]) => uploadVideoToStorage(...args),
  deleteVideoFromStorage: (...args: unknown[]) => deleteVideoFromStorage(...args),
}))

vi.mock('@/lib/clip-reel/compose-seventy-thirty', () => ({
  ffmpegBinaryPath: () => '/usr/bin/ffmpeg',
  FFMPEG_TIMEOUT_MS: 120_000,
}))

import { planAd } from '@/lib/ads/plan-ad'
import {
  AD_CAPTION_BURN_STYLE,
  AD_CAPTION_Y_FRACTION,
  CAPTION_CLAIM_STALE_MS,
  CAPTION_SOURCE_MAX_BYTES,
  CAPTIONS_FAILED_NOTE,
  CAPTIONS_PENDING_NOTE,
  buildCaptionAss,
  buildCaptionDrawtextFilter,
  burnStoredAdCaptions,
  captionBeatsFromPlan,
  captionCuesForBurn,
  timeCaptionsToSpeech,
  captionDecision,
  captionLink,
  captionStorageTarget,
  type AdCaptionRecord,
} from '@/lib/ads/burn-ad-captions'
import { REUPLOAD_CLAIM_STALE_MS } from '@/lib/storage/reupload-claim'

type Row = {
  id: string
  publisher_id: string
  video_url: string | null
  storage_path: string | null
  storage_provider: string | null
  options: Record<string, unknown> | null
  reupload_status?: string
}

function memory(initial: Row) {
  let row: Row = { reupload_status: 'completed', ...initial, options: initial.options ? { ...initial.options } : null }
  const client = {
    row: () => row,
    from: () => {
      const filters: { col: string; op: string; value: unknown }[] = []
      let payload: Record<string, unknown> | null = null
      const current = (col: string) => {
        const captions = row.options?.adCaptions as { status?: string; claimedAt?: string; token?: string } | undefined
        if (col === 'options->adCaptions->>status') return captions?.status
        if (col === 'options->adCaptions->>claimedAt') return captions?.claimedAt
        if (col === 'options->adCaptions->>token') return captions?.token
        return (row as Record<string, unknown>)[col]
      }
      const matches = () => filters.every((filter) => {
        const value = current(filter.col)
        if (filter.op === 'eq') return value === filter.value
        if (filter.op === 'is') return value == null
        return false
      })
      const chain: Record<string, unknown> = {}
      const self = () => chain
      chain.select = self
      chain.limit = self
      chain.not = self
      chain.update = (next: Record<string, unknown>) => {
        payload = next
        return chain
      }
      chain.eq = (col: string, value: unknown) => {
        filters.push({ col, op: 'eq', value })
        return chain
      }
      chain.filter = (col: string, op: string, value: unknown) => {
        filters.push({ col, op, value })
        return chain
      }
      chain.is = (col: string, value: unknown) => {
        filters.push({ col, op: 'is', value })
        return chain
      }
      chain.maybeSingle = async () => {
        if (!matches()) return { data: null, error: null }
        if (payload) row = { ...row, ...payload }
        return { data: { ...row }, error: null }
      }
      return chain
    },
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([Buffer.from('video')]), error: null }),
      }),
    },
  }
  return client
}

function encodeCalls(): unknown[][] {
  return execFile.mock.calls.filter((call) => Array.isArray(call[1]) && (call[1] as string[]).includes('-i'))
}

const beats = [
  { role: 'hook', startSec: 0, endSec: 3, text: 'Look at this glow' },
  { role: 'proof', startSec: 7, endSec: 11, text: 'Made for dull skin' },
  { role: 'cta', startSec: 13, endSec: 15, text: 'Shop now.' },
]

function record(overrides: Partial<AdCaptionRecord> = {}): AdCaptionRecord {
  return { status: 'pending', beats, ...overrides }
}

beforeEach(() => {
  execFile.mockReset()
  execFile.mockImplementation((...args: unknown[]) => {
    const argv = args[1]
    const done = args.at(-1)
    if (Array.isArray(argv) && argv.includes('-filters')) {
      if (typeof done === 'function') done(null, ' T.C drawtext V->V Draw text\n', '')
      return
    }
    if (Array.isArray(argv) && typeof argv.at(-1) === 'string' && String(argv.at(-1)).endsWith('.mp4')) {
      writeFileSync(argv.at(-1) as string, 'captioned')
    }
    if (typeof done === 'function') done(null, '', '')
  })
  deleteVideoFromStorage.mockReset()
  deleteVideoFromStorage.mockResolvedValue(undefined)
  uploadVideoToStorage.mockReset()
  uploadVideoToStorage.mockImplementation(async (
    _file: Buffer,
    publisherId: string,
    rowId: string,
    _client: unknown,
    _upsert?: boolean,
    _container?: string,
    objectName?: string,
  ) => ({
    storagePath: `${publisherId}/${objectName ?? rowId}.mp4`,
    videoUrl: 'https://cdn.example/captioned.mp4',
    storageProvider: 'supabase',
  }))
})

describe('caption plan', () => {
  it('keeps hook, proof and cta, and drops an empty proof when the brief has no problem', () => {
    const withProblem = planAd({
      template: 'unboxing',
      product: 'Futuredew',
      problem: 'dull skin',
      hook: 'Look at this glow',
      offer: 'Free shipping',
      cta: 'Shop now.',
    })
    expect(withProblem.ok).toBe(true)
    if (!withProblem.ok) return
    if (withProblem.plan.medium !== 'video') throw new Error('image plan')
    const kept = captionBeatsFromPlan(withProblem.plan)
    expect(kept.map((beat) => beat.role)).toEqual(['hook', 'proof', 'offer', 'cta'])
    expect(kept.find((beat) => beat.role === 'proof')?.text).toBe('Made for dull skin')
    expect(kept.find((beat) => beat.role === 'hook')?.startSec).toBe(0)

    const noProblem = planAd({
      template: 'unboxing',
      product: 'Futuredew',
      hook: 'Look at this glow',
      offer: 'Free shipping',
      cta: 'Shop now.',
    })
    expect(noProblem.ok).toBe(true)
    if (!noProblem.ok) return
    if (noProblem.plan.medium !== 'video') throw new Error('image plan')
    const skipped = captionBeatsFromPlan(noProblem.plan)
    expect(skipped.map((beat) => beat.role)).not.toContain('proof')
    expect(skipped.some((beat) => /usual hassle/i.test(beat.text))).toBe(false)
    expect(skipped.every((beat) => beat.text.trim().length > 0)).toBe(true)
  })
})

describe('drawtext filter', () => {
  it('places each beat in the safe zone with an outline and a timed window', () => {
    const filter = buildCaptionDrawtextFilter([
      { role: 'hook', startSec: 0, endSec: 3, text: "It's 50% off: today" },
      ...beats.slice(1),
    ])
    expect(filter).toContain('fontsize=68')
    expect(filter).toContain('borderw=4')
    expect(filter).toContain('bordercolor=black')
    expect(filter).toContain('box=1')
    expect(filter).toContain('boxcolor=black@0.62')
    expect(filter).toContain('x=(w-text_w)/2')
    expect(filter).toContain('y=h*0.18')
    expect(filter).not.toContain('y=h*0.5')
    expect(filter).toContain("enable='between(t\\,0.00\\,3.00)'")
    expect(filter).toContain("enable='between(t\\,7.00\\,11.00)'")
    expect(filter).toContain("enable='between(t\\,13.00\\,15.00)'")
    expect(filter).toContain('It\u2019s 50\\% off\\: today')
    expect(filter).not.toContain("It's")
    const wrapped = buildCaptionDrawtextFilter([
      { role: 'hook', startSec: 0, endSec: 3, text: 'Who has time for a twelve step routine in the morning?' },
    ])
    expect(wrapped).toContain('\\n')
  })
})

describe('ass script', () => {
  it('uses the same beats, a black box, and the safe-zone margin', () => {
    const script = buildCaptionAss([
      { role: 'hook', startSec: 0, endSec: 3, text: "It's 50% off: today" },
      { role: 'proof', startSec: 7, endSec: 11, text: '' },
      ...beats.slice(1),
    ])
    expect(script).toContain('BorderStyle, Outline')
    expect(script).toContain(',3,16,0,8,65,65,346,1')
    expect(script).toContain('Dialogue: 0,0:00:00.00,0:00:03.00,Caption,,0,0,0,,It\'s 50% off: today')
    expect(script).toContain('Dialogue: 0,0:00:07.00,0:00:11.00,Caption,,0,0,0,,Made for dull skin')
    expect(script).toContain('Dialogue: 0,0:00:13.00,0:00:15.00,Caption,,0,0,0,,Shop now.')
    expect(script).not.toContain('Dialogue: 0,0:00:07.00,0:00:11.00,Caption,,0,0,0,,\n')
    const wrapped = buildCaptionAss([
      { role: 'hook', startSec: 0, endSec: 3, text: 'Who has time for a twelve step routine in the morning?' },
    ])
    expect(wrapped).toContain('\\N')
  })

  it('burns phone-ugc one word at a time in the lower third, timed to the spoken words', () => {
    const beats = [
      { role: 'hook', startSec: 0, endSec: 3, text: 'Look at this glow' },
      { role: 'demo', startSec: 3, endSec: 8, text: 'This is Futuredew' },
    ]
    const words = [
      { text: 'Look', startSec: 0.2, endSec: 0.5 },
      { text: 'at', startSec: 0.5, endSec: 0.7 },
      { text: 'this', startSec: 0.7, endSec: 0.9 },
      { text: 'glow', startSec: 0.9, endSec: 1.3 },
      { text: 'This', startSec: 3.4, endSec: 3.7 },
      { text: 'is', startSec: 3.7, endSec: 3.9 },
      { text: 'Futuredew', startSec: 3.9, endSec: 4.6 },
    ]
    const cues = captionCuesForBurn(beats, { style: 'word-by-word', placement: 'lower', words })
    expect(cues.map((cue) => cue.text)).toEqual(['Look', 'at', 'this', 'glow', 'This', 'is', 'Futuredew'])
    expect(cues[0]).toMatchObject({ startSec: 0.2, endSec: 0.5 })
    expect(cues[3]).toMatchObject({ startSec: 0.9, endSec: 1.3 })
    expect(cues[6]).toMatchObject({ startSec: 3.9, endSec: 4.6 })
    const script = buildCaptionAss(beats, { style: 'word-by-word', placement: 'lower', words })
    expect(script).toContain(',3,16,0,8,65,65,1382,1')
    expect(script).toContain('Dialogue: 0,0:00:00.20,0:00:00.50,Caption,,0,0,0,,Look')
    expect(script).not.toContain('Look at this glow')
    const filter = buildCaptionDrawtextFilter(beats, { style: 'word-by-word', placement: 'lower', words })
    expect(filter).toContain('y=h*0.72')
    expect(filter).toContain("text='Look'")
    expect(filter).not.toContain("text='Look at this glow'")
    const missed = timeCaptionsToSpeech(beats, [{ text: 'bonjour', startSec: 0, endSec: 1 }])
    expect(missed).toEqual(beats)
    const headline = captionCuesForBurn(beats, { style: 'word-by-word', hookStyle: 'headline', words })
    expect(headline[0].text).toBe('Look at this glow')
    expect(headline[0].startSec).toBe(0.2)
    expect(headline[0].endSec).toBe(1.3)
  })

  it('keeps a lower-third caption inside 68 to 80 percent of the frame', () => {
    const top = AD_CAPTION_Y_FRACTION.lower
    const boxBottom = top + (AD_CAPTION_BURN_STYLE.fontSize + AD_CAPTION_BURN_STYLE.boxPadPx * 2) / 1920
    expect(top).toBeGreaterThan(0.58)
    expect(top).toBeGreaterThanOrEqual(0.68)
    expect(boxBottom).toBeGreaterThanOrEqual(0.68)
    expect(boxBottom).toBeLessThanOrEqual(0.8)
    expect(buildCaptionDrawtextFilter(
      [{ role: 'hook', startSec: 0, endSec: 2, text: 'Look' }],
      { placement: 'lower' },
    )).toContain(`y=h*${top}`)
  })

  it('times words to the transcript when speech starts late, and to the beat when there is none', () => {
    const beats = [{ role: 'hook', startSec: 0, endSec: 4, text: 'Look at this glow' }]
    const words = [
      { text: 'Look', startSec: 2.1, endSec: 2.4 },
      { text: 'at', startSec: 2.4, endSec: 2.6 },
      { text: 'this', startSec: 2.6, endSec: 2.9 },
      { text: 'glow', startSec: 2.9, endSec: 3.4 },
    ]
    const cues = captionCuesForBurn(beats, { style: 'word-by-word', words })
    expect(cues.map((cue) => cue.text)).toEqual(['Look', 'at', 'this', 'glow'])
    expect(cues[0].startSec).toBe(2.1)
    expect(cues[0].startSec).toBeGreaterThanOrEqual(2)
    expect(cues[3]).toMatchObject({ startSec: 2.9, endSec: 3.4 })
    const held = captionCuesForBurn(beats, { style: 'headline', words })
    expect(held[0]).toMatchObject({ text: 'Look at this glow', startSec: 2.1, endSec: 3.4 })
    const fallback = captionCuesForBurn(beats, { style: 'word-by-word' })
    expect(fallback[0].startSec).toBe(0)
    expect(fallback[3].endSec).toBe(4)
    const missed = timeCaptionsToSpeech(beats, [{ text: 'unrelated', startSec: 2, endSec: 3 }])
    expect(missed).toEqual(beats)
  })
})

describe('caption claim', () => {
  const now = 1_700_000_000_000

  it('burns once, waits on a fresh claim, and expires a stale one', () => {
    expect(captionDecision(null, now, true)).toEqual({ action: 'skip' })
    expect(captionDecision(record(), now, false)).toEqual({ action: 'wait' })
    expect(captionDecision(record(), now, true)).toEqual({ action: 'burn' })
    expect(captionDecision(record({ status: 'failed' }), now, true)).toEqual({ action: 'failed' })
    expect(captionDecision(record({
      status: 'ready',
      captionedStoragePath: 'user-1/vid-1-captions.mp4',
    }), now, true)).toEqual({ action: 'done' })
    expect(captionDecision(record({
      status: 'burning',
      claimedAt: new Date(now - 1_000).toISOString(),
    }), now, true)).toEqual({ action: 'wait' })
    expect(captionDecision(record({
      status: 'burning',
      claimedAt: new Date(now - 300_000).toISOString(),
    }), now, true)).toEqual({ action: 'wait' })
    expect(captionDecision(record({
      status: 'burning',
      claimedAt: new Date(now - CAPTION_CLAIM_STALE_MS - 1).toISOString(),
    }), now, true)).toEqual({ action: 'expire' })
    expect(CAPTION_CLAIM_STALE_MS).toBe(REUPLOAD_CLAIM_STALE_MS)
    const route = readFileSync('src/app/api/internal/ad-captions/route.ts', 'utf8')
    const routeLimit = Number(route.match(/export const maxDuration = (\d+)/)?.[1]) * 1000
    expect(routeLimit).toBe(300_000)
    expect(CAPTION_CLAIM_STALE_MS).toBeGreaterThan(routeLimit)
    expect(captionLink({ adCaptions: record({ status: 'burning', claimedAt: new Date(now).toISOString() }) }).note).toBe(CAPTIONS_PENDING_NOTE)
    expect(captionLink({ adCaptions: record({ status: 'failed' }) }).note).toBe(CAPTIONS_FAILED_NOTE)
    expect(captionStorageTarget({
      adCaptions: record({ status: 'failed', originalVideoUrl: 'https://cdn.example.volces.com/a.mp4' }),
    }, 'user-1/vid-1.mp4')).toEqual({
      kind: 'file',
      path: 'user-1/vid-1.mp4',
      note: CAPTIONS_FAILED_NOTE,
    })
    expect(captionStorageTarget({
      adCaptions: record({ status: 'pending' }),
    }, null)).toEqual({ kind: 'retry' })
  })

  it('does not encode a finished ad or a claim that is still fresh', async () => {
    const ready = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/captioned.mp4',
      storage_path: 'user-1/vid-1-captions.mp4',
      storage_provider: 'supabase',
      options: {
        adCaptions: record({
          status: 'ready',
          captionedStoragePath: 'user-1/vid-1-captions.mp4',
          captionedVideoUrl: 'https://cdn.example/captioned.mp4',
        }),
      },
    })
    await expect(burnStoredAdCaptions(ready as never, 'vid-1', now)).resolves.toMatchObject({
      state: 'ready',
      videoUrl: 'https://cdn.example/captioned.mp4',
    })

    const fresh = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record({ status: 'burning', claimedAt: new Date(now - 1_000).toISOString() }) },
    })
    await expect(burnStoredAdCaptions(fresh as never, 'vid-1', now)).resolves.toEqual({ state: 'pending' })
    expect(execFile).not.toHaveBeenCalled()
    expect(uploadVideoToStorage).not.toHaveBeenCalled()
  })

  it('encodes a pending file once, then leaves the captioned copy as the primary file', async () => {
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    const first = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(first).toEqual({ state: 'ready', videoUrl: 'https://cdn.example/captioned.mp4' })
    expect(encodeCalls()).toHaveLength(1)
    const filter = (encodeCalls()[0]?.[1] as string[])[(encodeCalls()[0]?.[1] as string[]).indexOf('-vf') + 1]
    expect(filter).toContain('drawtext=')
    const objectName = uploadVideoToStorage.mock.calls[0]?.[6]
    expect(objectName).toMatch(/^vid-1-captions-[0-9a-f-]{36}$/)
    expect(client.row().storage_path).toBe(`user-1/${objectName}.mp4`)
    expect(client.row().video_url).toBe('https://cdn.example/captioned.mp4')
    const saved = client.row().options?.adCaptions as AdCaptionRecord
    expect(saved.status).toBe('ready')
    expect(saved.originalStoragePath).toBe('user-1/vid-1.mp4')
    expect(saved.originalVideoUrl).toBe('https://cdn.example/plain.mp4')

    const second = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(second.state).toBe('ready')
    expect(encodeCalls()).toHaveLength(1)
  })

  it('rejects a stale fail during the upload and keeps the new file', async () => {
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    client.storage = {
      from: () => ({
        download: async () => {
          const captions = client.row().options?.adCaptions as AdCaptionRecord
          const query = client.from() as {
            update: (next: Record<string, unknown>) => {
              eq: (col: string, value: unknown) => {
                filter: (col: string, op: string, value: unknown) => {
                  filter: (col: string, op: string, value: unknown) => {
                    select: (cols: string) => {
                      maybeSingle: () => Promise<{ data: { id?: string } | null }>
                    }
                  }
                }
              }
            }
          }
          const stale = await query
            .update({
              options: {
                adCaptions: { ...captions, status: 'failed', token: undefined, failure: 'stale' },
              },
            })
            .eq('id', 'vid-1')
            .filter('options->adCaptions->>status', 'eq', 'burning')
            .filter('options->adCaptions->>token', 'eq', 'old-token')
            .select('id')
            .maybeSingle()
          expect(stale.data).toBeNull()
          expect((client.row().options?.adCaptions as AdCaptionRecord).status).toBe('burning')
          expect((client.row().options?.adCaptions as AdCaptionRecord).token).toBe(captions.token)
          return { data: new Blob([Buffer.from('video')]), error: null }
        },
      }),
    }
    const result = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(result).toEqual({ state: 'ready', videoUrl: 'https://cdn.example/captioned.mp4' })
    expect(deleteVideoFromStorage).not.toHaveBeenCalled()
    expect(client.row().storage_path).toMatch(/^user-1\/vid-1-captions-/)
    expect(client.row().storage_path).not.toContain('old-token')
  })

  it('deletes only the file this run uploaded when the claim was lost', async () => {
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    client.storage = {
      from: () => ({
        download: async () => {
          const current = client.row()
          const captions = current.options?.adCaptions as AdCaptionRecord
          current.options = { adCaptions: { ...captions, token: 'winner-token' } }
          return { data: new Blob([Buffer.from('video')]), error: null }
        },
      }),
    }
    const result = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(result).toEqual({ state: 'busy' })
    const objectName = uploadVideoToStorage.mock.calls[0]?.[6] as string
    expect(objectName).toMatch(/^vid-1-captions-/)
    expect(objectName).not.toContain('winner-token')
    expect(deleteVideoFromStorage).toHaveBeenCalledTimes(1)
    expect(deleteVideoFromStorage.mock.calls[0]?.[0]).toBe(`user-1/${objectName}.mp4`)
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    expect((client.row().options?.adCaptions as AdCaptionRecord).token).toBe('winner-token')
  })

  it('fails a source over the size cap and does not encode it', async () => {
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    client.storage = {
      from: () => ({
        download: async () => ({
          data: {
            size: CAPTION_SOURCE_MAX_BYTES + 1,
            stream: () => {
              throw new Error('streamed')
            },
          } as unknown as Blob,
          error: null,
        }),
      }),
    }
    const result = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(result).toEqual({ state: 'failed' })
    expect(encodeCalls()).toHaveLength(0)
    expect(uploadVideoToStorage).not.toHaveBeenCalled()
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    expect((client.row().options?.adCaptions as AdCaptionRecord).status).toBe('failed')
  })

  it('marks a stale burn failed and does not encode again', async () => {
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: {
        adCaptions: record({
          status: 'burning',
          claimedAt: new Date(now - CAPTION_CLAIM_STALE_MS - 5_000).toISOString(),
        }),
      },
    })
    const result = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(result).toEqual({ state: 'failed' })
    expect(encodeCalls()).toHaveLength(0)
    expect(uploadVideoToStorage).not.toHaveBeenCalled()
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    expect(client.row().video_url).toBe('https://cdn.example/plain.mp4')
    const saved = client.row().options?.adCaptions as AdCaptionRecord
    expect(saved.status).toBe('failed')
    expect(saved.originalStoragePath).toBe('user-1/vid-1.mp4')

    const again = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(again).toEqual({ state: 'failed' })
    expect(encodeCalls()).toHaveLength(0)
  })

  it('keeps the original file when the encode fails', async () => {
    execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1]
      const done = args.at(-1)
      if (Array.isArray(argv) && argv.includes('-filters')) {
        if (typeof done === 'function') done(null, 'drawtext', '')
        return
      }
      if (typeof done === 'function') done(new Error('ffmpeg broke'))
    })
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    const result = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(result).toEqual({ state: 'failed' })
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    expect(client.row().video_url).toBe('https://cdn.example/plain.mp4')
    expect((client.row().options?.adCaptions as AdCaptionRecord).status).toBe('failed')
    expect(uploadVideoToStorage).not.toHaveBeenCalled()
  })

  it('burns with the subtitle script when the binary has no drawtext, and does not encode without ffmpeg', async () => {
    execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1]
      const done = args.at(-1)
      if (Array.isArray(argv) && argv.includes('-filters')) {
        if (typeof done === 'function') done(null, ' ... subtitles  V->V Render text subtitles\n', '')
        return
      }
      if (Array.isArray(argv) && typeof argv.at(-1) === 'string' && String(argv.at(-1)).endsWith('.mp4')) {
        writeFileSync(argv.at(-1) as string, 'captioned')
      }
      if (typeof done === 'function') done(null, '', '')
    })
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    const burned = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(burned.state).toBe('ready')
    const filter = (encodeCalls()[0]?.[1] as string[])[(encodeCalls()[0]?.[1] as string[]).indexOf('-vf') + 1]
    expect(filter).toContain('subtitles=')
    expect(filter).not.toContain('drawtext=')

    execFile.mockClear()
    const missing = memory({
      id: 'vid-2',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-2.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    const waiting = await burnStoredAdCaptions(missing as never, 'vid-2', now, '/no/such/ffmpeg')
    expect(waiting).toEqual({ state: 'pending' })
    expect(execFile).not.toHaveBeenCalled()
    expect((missing.row().options?.adCaptions as AdCaptionRecord).status).toBe('pending')
  })

  it('does not encode while a copy claim is live, and does not read a provider url', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('provider fetch'))
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example.volces.com/signed.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      reupload_status: 'uploading',
      options: { adCaptions: record() },
    })
    const result = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(result).toEqual({ state: 'pending' })
    expect(execFile).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(client.row().video_url).toBe('https://cdn.example.volces.com/signed.mp4')
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    expect((client.row().options?.adCaptions as AdCaptionRecord).status).toBe('pending')
    fetchSpy.mockRestore()
  })
})

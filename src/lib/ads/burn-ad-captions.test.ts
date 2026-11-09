/**
 * @vitest-environment node
 */
import { writeFileSync } from 'node:fs'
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
  CAPTION_CLAIM_STALE_MS,
  CAPTIONS_FAILED_NOTE,
  CAPTIONS_PENDING_NOTE,
  buildCaptionAss,
  buildCaptionDrawtextFilter,
  burnStoredAdCaptions,
  captionBeatsFromPlan,
  captionDecision,
  captionLink,
  captionStorageTarget,
  type AdCaptionRecord,
} from '@/lib/ads/burn-ad-captions'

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
        const captions = row.options?.adCaptions as { status?: string; claimedAt?: string } | undefined
        if (col === 'options->adCaptions->>status') return captions?.status
        if (col === 'options->adCaptions->>claimedAt') return captions?.claimedAt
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
  uploadVideoToStorage.mockReset()
  uploadVideoToStorage.mockResolvedValue({
    storagePath: 'user-1/vid-1-captions.mp4',
    videoUrl: 'https://cdn.example/captioned.mp4',
    storageProvider: 'supabase',
  })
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
    expect(filter).toContain('fontsize=42')
    expect(filter).toContain('borderw=3')
    expect(filter).toContain('bordercolor=black')
    expect(filter).toContain('box=1')
    expect(filter).toContain('boxcolor=black@0.55')
    expect(filter).toContain('x=(w-text_w)/2')
    expect(filter).toContain('y=h*0.62-text_h')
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
    expect(script).toContain(',3,0,0,2,65,65,672,1')
    expect(script).toContain('Dialogue: 0,0:00:00.00,0:00:03.00,Caption,,0,0,0,,It\'s 50% off: today')
    expect(script).toContain('Dialogue: 0,0:00:07.00,0:00:11.00,Caption,,0,0,0,,Made for dull skin')
    expect(script).toContain('Dialogue: 0,0:00:13.00,0:00:15.00,Caption,,0,0,0,,Shop now.')
    expect(script).not.toContain('Dialogue: 0,0:00:07.00,0:00:11.00,Caption,,0,0,0,,\n')
    const wrapped = buildCaptionAss([
      { role: 'hook', startSec: 0, endSec: 3, text: 'Who has time for a twelve step routine in the morning?' },
    ])
    expect(wrapped).toContain('\\N')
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
      claimedAt: new Date(now - CAPTION_CLAIM_STALE_MS - 1).toISOString(),
    }), now, true)).toEqual({ action: 'expire' })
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
    expect(client.row().storage_path).toBe('user-1/vid-1-captions.mp4')
    expect(client.row().video_url).toBe('https://cdn.example/captioned.mp4')
    const saved = client.row().options?.adCaptions as AdCaptionRecord
    expect(saved.status).toBe('ready')
    expect(saved.originalStoragePath).toBe('user-1/vid-1.mp4')
    expect(saved.originalVideoUrl).toBe('https://cdn.example/plain.mp4')

    const second = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(second.state).toBe('ready')
    expect(encodeCalls()).toHaveLength(1)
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

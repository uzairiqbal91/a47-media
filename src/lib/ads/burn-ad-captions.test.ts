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

const probeMedia = vi.hoisted(() => vi.fn())
const loadAdCaptionLook = vi.hoisted(() => vi.fn())

vi.mock('@/lib/clip-reel/compose-seventy-thirty', () => ({
  ffmpegBinaryPath: () => '/usr/bin/ffmpeg',
  FFMPEG_TIMEOUT_MS: 120_000,
}))

// ENG-2214: the burn probes through probe-media (binary first), never compose-seventy-thirty.
vi.mock('@/lib/clip-reel/probe-media', () => ({
  probeMediaWith: (...args: unknown[]) => probeMedia(...args),
}))

vi.mock('@/lib/ads/ad-caption-brand', () => ({
  loadAdCaptionLook: (...args: unknown[]) => loadAdCaptionLook(...args),
}))

const pointFeedCardAtFile = vi.hoisted(() => vi.fn())
vi.mock('@/lib/agent/media-bridge', () => ({
  pointFeedCardAtFile: (...args: unknown[]) => pointFeedCardAtFile(...args),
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
  ctaWithoutOffer,
  planEndCard,
  isCaptionNetworkError,
  readCaptionRecord,
  requeueAdCaptions,
  saveAdCaptionPlan,
  captionBeatsWithSpeech,
  spokenBeatsFromPlan,
  SPEECH_CAPTION_ROLE,
  type AdCaptionRecord,
} from '@/lib/ads/burn-ad-captions'
import { REUPLOAD_CLAIM_STALE_MS } from '@/lib/storage/reupload-claim'
import {
  captionLookFromBrand,
  DEFAULT_AD_CAPTION_LOOK,
  END_CARD_MAX_AD_SECONDS,
  phoneShapeRefusal,
  stripCaptionEmoji,
} from '@/lib/ads/ad-caption-look'
import { DEFAULT_AD_LENGTH_RANGES } from '@/lib/ads/ad-review'

type Row = {
  id: string
  publisher_id: string
  video_url: string | null
  storage_path: string | null
  storage_provider: string | null
  options: Record<string, unknown> | null
  reupload_status?: string
  client_workspace_id?: string | null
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
  // ENG-2322: the logo is measured before the encode, to a pipe.
  return execFile.mock.calls.filter((call) => Array.isArray(call[1]) && (call[1] as string[]).includes('-i') && !(call[1] as string[]).includes('pipe:1'))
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
  probeMedia.mockReset()
  probeMedia.mockResolvedValue({ width: 720, height: 1280, durationSeconds: 15.07, hasAudio: true })
  loadAdCaptionLook.mockReset()
  loadAdCaptionLook.mockResolvedValue(DEFAULT_AD_CAPTION_LOOK)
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
  pointFeedCardAtFile.mockReset()
  pointFeedCardAtFile.mockResolvedValue({ updated: 1 })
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
    // ENG-2007: one box (BorderStyle 4) behind both lines, padded 16. #2471: Inter 68, upper third (alignment 8, top 346).
    expect(script).toContain('Style: Caption,Inter,68,&H00FFFFFF,&H00FFFFFF,&H61000000,&H61000000,-1,0,0,0,100,100,0,0,4,16,0,8,65,65,346,1')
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
    const script = buildCaptionAss(beats, DEFAULT_AD_CAPTION_LOOK, null, { style: 'word-by-word', placement: 'lower', words })
    // ENG-2007 keeps one box behind both lines (BorderStyle 4); ENG-2070 moves it to the lower third.
    expect(script).toContain(',4,16,0,8,65,65,1382,1')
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

  const brandRow = (overrides: Partial<Row> = {}): Row => ({
    id: 'vid-1',
    publisher_id: 'user-1',
    video_url: 'https://cdn.example/plain.mp4',
    storage_path: 'user-1/vid-1.mp4',
    storage_provider: 'supabase',
    client_workspace_id: 'brand-1',
    options: { adCaptions: record() },
    ...overrides,
  })

  it('ENG-2007 part 2: an ad filed under a brand loads that brand\'s look, not the owner\'s personal one', async () => {
    libassBinary()
    const client = memory(brandRow())
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    expect(loadAdCaptionLook).toHaveBeenCalledWith(client, 'user-1', 'brand-1')
  })

  it('ENG-2007 part 2: saves the product and offer for the end card with the caption plan', async () => {
    // The save awaits a plain update, so this fake records what was written.
    const saving = () => {
      const writes: Record<string, unknown>[] = []
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: brandRow({ options: {} }), error: null }),
        update: (next: Record<string, unknown>) => {
          writes.push(next)
          return chain
        },
        then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
      }
      return { client: { from: () => chain }, writes }
    }
    const withCard = saving()
    await saveAdCaptionPlan(withCard.client as never, 'user-1', 'vid-1', beats, undefined, { endCard: { product: '  Tree Runner ', offer: '20% off today' }, adPlanId: 'plan-1' })
    const saved = readCaptionRecord(withCard.writes[0]?.options)
    expect(saved?.status).toBe('pending')
    expect(saved?.endCard).toEqual({ product: 'Tree Runner', offer: '20% off today' })
    expect(withCard.writes[0]?.options).toMatchObject({ adPlanId: 'plan-1' })

    const bare = saving()
    await saveAdCaptionPlan(bare.client as never, 'user-1', 'vid-1', beats)
    expect(readCaptionRecord(bare.writes[0]?.options)?.endCard).toBeUndefined()
    expect(readCaptionRecord(bare.writes[0]?.options)?.noEndCard).toBeUndefined()

    // A Reel is marked so the burn adds no end card, and keeps no end card text.
    const reel = saving()
    await saveAdCaptionPlan(reel.client as never, 'user-1', 'vid-1', beats, undefined, { endCard: { product: 'Tree Runner' }, noEndCard: true })
    expect(readCaptionRecord(reel.writes[0]?.options)).toMatchObject({ noEndCard: true })
    expect(readCaptionRecord(reel.writes[0]?.options)?.endCard).toBeUndefined()
  })

  it('ENG-2341: a replayed start keeps the lines already waiting to be burned, and writes them when there are none', async () => {
    const at = (options: Record<string, unknown>) => {
      const writes: Array<Record<string, unknown>> = []
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: brandRow({ options }), error: null }),
        update: (values: Record<string, unknown>) => { writes.push(values); return chain },
        then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
      }
      return { client: { from: () => chain }, writes }
    }
    const pending = at({ adCaptions: { status: 'pending', beats } })
    await saveAdCaptionPlan(pending.client as never, 'user-1', 'vid-1', beats, undefined, { keepPending: true })
    expect(pending.writes).toEqual([])
    await saveAdCaptionPlan(pending.client as never, 'user-1', 'vid-1', beats)
    expect(pending.writes).toHaveLength(1)
    const none = at({})
    await saveAdCaptionPlan(none.client as never, 'user-1', 'vid-1', beats, undefined, { keepPending: true })
    expect(none.writes).toHaveLength(1)
  })

  it('ENG-2007 part 2: a caption plan that could not be read or written throws, so start_video can say so', async () => {
    const failing = (read: { data: unknown; error: unknown }, write: { error: unknown }) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => read,
        update: () => chain,
        then: (resolve: (value: { error: unknown }) => void) => resolve(write),
      }
      return { from: () => chain }
    }
    await expect(
      saveAdCaptionPlan(failing({ data: brandRow({ options: {} }), error: null }, { error: { message: 'timeout' } }) as never, 'user-1', 'vid-1', beats),
    ).rejects.toThrow('caption plan was not saved')
    await expect(
      saveAdCaptionPlan(failing({ data: null, error: { message: 'timeout' } }, { error: null }) as never, 'user-1', 'vid-1', beats),
    ).rejects.toThrow('could not be read')
  })

  it('ENG-2200: moves the brand ad card from the plain file to the captioned one, after it is saved', async () => {
    const client = memory(brandRow())
    let videoRowWhenCardMoved: string | null = null
    pointFeedCardAtFile.mockImplementation(async () => {
      videoRowWhenCardMoved = client.row().video_url
      return { updated: 1 }
    })
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    expect(videoRowWhenCardMoved).toBe('https://cdn.example/captioned.mp4')
    expect(pointFeedCardAtFile).toHaveBeenCalledWith(client, {
      generationId: 'vid-1',
      workspaceId: 'brand-1',
      fromUrl: 'https://cdn.example/plain.mp4',
      toUrl: 'https://cdn.example/captioned.mp4',
    })
  })

  it('ENG-2200: an ad captioned before the fix gets its card moved on the next call, without a new encode', async () => {
    const client = memory(brandRow({
      video_url: 'https://cdn.example/captioned.mp4',
      storage_path: 'user-1/vid-1-captions.mp4',
      options: {
        adCaptions: record({
          status: 'ready',
          originalVideoUrl: 'https://cdn.example/plain.mp4',
          originalStoragePath: 'user-1/vid-1.mp4',
          captionedVideoUrl: 'https://cdn.example/captioned.mp4',
          captionedStoragePath: 'user-1/vid-1-captions.mp4',
        }),
      },
    }))
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    expect(encodeCalls()).toHaveLength(0)
    expect(pointFeedCardAtFile).toHaveBeenCalledWith(client, {
      generationId: 'vid-1',
      workspaceId: 'brand-1',
      fromUrl: 'https://cdn.example/plain.mp4',
      toUrl: 'https://cdn.example/captioned.mp4',
    })
  })

  it('ENG-2200: a personal ad has no card to move', async () => {
    const client = memory(brandRow({ client_workspace_id: null }))
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    expect(pointFeedCardAtFile).not.toHaveBeenCalled()
  })

  it('ENG-2200: a failed card update is logged and keeps the captions on the video', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    pointFeedCardAtFile.mockRejectedValueOnce(new Error('permission denied for table content_outputs'))
    const client = memory(brandRow())
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    expect((client.row().options?.adCaptions as AdCaptionRecord).status).toBe('ready')
    expect(client.row().video_url).toBe('https://cdn.example/captioned.mp4')
    expect(quiet).toHaveBeenCalledWith('[ad-captions] card still has the uncaptioned file', 'vid-1', 'permission denied for table content_outputs')
    quiet.mockRestore()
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
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(result).toEqual({ state: 'failed' })
    // A binary without libass is logged, so production can't quietly ship the plain look.
    expect(warn).toHaveBeenCalledWith('[ad-captions] ffmpeg has no libass: plain captions, no box or end card')
    warn.mockRestore()
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    expect(client.row().video_url).toBe('https://cdn.example/plain.mp4')
    expect((client.row().options?.adCaptions as AdCaptionRecord).status).toBe('failed')
    expect(uploadVideoToStorage).not.toHaveBeenCalled()
  })

  it('ENG-2354: a network error puts the plan back to wait, twice at most, then fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    uploadVideoToStorage.mockRejectedValue(new TypeError('fetch failed'))
    const captions = () => client.row().options?.adCaptions as AdCaptionRecord
    expect(await burnStoredAdCaptions(client as never, 'vid-1', now)).toEqual({ state: 'pending' })
    expect(captions()).toMatchObject({ status: 'pending', networkRetries: 1 })
    expect(captions().token).toBeUndefined()
    // Someone opening the video straight away does not use up a try.
    expect(await burnStoredAdCaptions(client as never, 'vid-1', Date.now())).toEqual({ state: 'pending' })
    expect(captions().networkRetries).toBe(1)
    expect(await burnStoredAdCaptions(client as never, 'vid-1', Date.now() + 120_000)).toEqual({ state: 'pending' })
    expect(captions().networkRetries).toBe(2)
    expect(await burnStoredAdCaptions(client as never, 'vid-1', Date.now() + 120_000)).toEqual({ state: 'failed' })
    expect(captions()).toMatchObject({ status: 'failed', failure: 'fetch failed' })
    expect(await burnStoredAdCaptions(client as never, 'vid-1', Date.now() + 120_000)).toEqual({ state: 'failed' })
    expect(uploadVideoToStorage).toHaveBeenCalledTimes(3)
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    warn.mockRestore()
  })

  it('ENG-2354: the run after a network error burns the captions once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    uploadVideoToStorage.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await burnStoredAdCaptions(client as never, 'vid-1', now)).toEqual({ state: 'pending' })
    expect((await burnStoredAdCaptions(client as never, 'vid-1', Date.now() + 120_000)).state).toBe('ready')
    const captions = client.row().options?.adCaptions as AdCaptionRecord
    expect(captions.status).toBe('ready')
    expect(captions.networkRetries).toBeUndefined()
    expect(captions.retryAt).toBeUndefined()
    // Each run has its own claim, so its own file.
    expect(uploadVideoToStorage.mock.calls[0]?.[6]).not.toBe(uploadVideoToStorage.mock.calls[1]?.[6])
    warn.mockRestore()
  })

  it('ENG-2354: a claim taken by another run while this one hit a network error is left alone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record() },
    })
    uploadVideoToStorage.mockImplementationOnce(async () => {
      const captions = client.row().options?.adCaptions as AdCaptionRecord
      client.row().options = { adCaptions: { ...captions, token: 'winner-token' } }
      throw new TypeError('fetch failed')
    })
    expect(await burnStoredAdCaptions(client as never, 'vid-1', now)).toEqual({ state: 'busy' })
    expect(client.row().options?.adCaptions).toMatchObject({ status: 'burning', token: 'winner-token' })
    warn.mockRestore()
  })

  it('ENG-2354: tells a network error from an encode error or a bad file', () => {
    const coded = Object.assign(new Error('connect'), { code: 'ECONNRESET' })
    for (const error of [new TypeError('fetch failed'), new Error('stored file download failed (503)'), coded,
      new Error('upload stopped', { cause: coded }), new DOMException('The operation was aborted due to timeout', 'TimeoutError')]) {
      expect(isCaptionNetworkError(error), String(error)).toBe(true)
    }
    for (const error of [new Error('ffmpeg broke'), new Error('stored file is too large'), new Error('stored file download failed (404)'),
      new Error('Command failed: ffmpeg network'), Object.assign(new Error('fetch failed'), { killed: true }), new Error(phoneShapeRefusal(1920, 1080) ?? '')]) {
      expect(isCaptionNetworkError(error), String(error)).toBe(false)
    }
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

function libassBinary(): void {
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
}

function pendingRow() {
  return memory({
    id: 'vid-1',
    publisher_id: 'user-1',
    video_url: 'https://cdn.example/plain.mp4',
    storage_path: 'user-1/vid-1.mp4',
    storage_provider: 'supabase',
    options: { adCaptions: record() },
  })
}

describe('brand look and end card (ENG-2007)', () => {
  const now = 1_700_000_000_000
  const brandLook = captionLookFromBrand({
    roles: { background: '#254b48', foreground: '#ffffff', accent: '#502f38' },
    font: { family: 'Brand Sans, sans-serif', fileName: 'brand.ttf', bytes: Buffer.from('font') },
    logo: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
    handle: 'aurumstory',
  })

  it('keeps the default look for a brand with nothing set, and uses the brand font and colours otherwise', () => {
    const empty = captionLookFromBrand({ roles: null, font: null, logo: null, handle: null })
    expect(empty).toEqual(DEFAULT_AD_CAPTION_LOOK)
    expect(buildCaptionAss(beats, empty)).toBe(buildCaptionAss(beats))

    expect(brandLook.source).toBe('brand')
    const script = buildCaptionAss(beats, brandLook)
    expect(script).toContain('Style: Caption,Brand Sans,68,&H00FFFFFF,&H00FFFFFF,&H26484B25,&H26484B25,')
    expect(script).not.toContain('Style: Caption,Inter')
  })

  it('falls back to black or white text when the brand text colour would be hard to read on its box', () => {
    const look = captionLookFromBrand({ roles: { background: '#f5f5f5', foreground: '#eeeeee', accent: '#ffcc00' }, font: null, logo: null, handle: null })
    expect(look.textHex).toBe('#000000')
    expect(look.accentTextHex).toBe('#000000')
  })

  it('keeps every caption to two lines and leaves emoji out without dropping words', () => {
    const long = 'For I just want my skin to look good without spending twenty minutes layering products.'
    const script = buildCaptionAss([{ role: 'proof', startSec: 0, endSec: 3, text: `${long} ✨🔥` }])
    const dialogue = script.split('\n').find((line) => line.startsWith('Dialogue:')) ?? ''
    expect(dialogue).toMatch(/\{\\fs\d+\}/)
    expect(dialogue.split('\\N')).toHaveLength(2)
    expect(dialogue).not.toMatch(/\p{Extended_Pictographic}/u)
    expect(stripCaptionEmoji('Glow all day ✨🔥 shop now 👉🏽')).toBe('Glow all day shop now')
    expect(stripCaptionEmoji('Made with ♥ and © care')).toBe('Made with ♥ and © care')
  })

  it('closes on an end card: product and offer when saved, the cta beat otherwise, then the handle', () => {
    const saved = readCaptionRecord({ adCaptions: { status: 'pending', beats, endCard: { product: 'Futuredew', offer: '20% off', cta: 'Shop at glossier.com', extra: 1 } } })
    expect(saved?.endCard).toEqual({ product: 'Futuredew', offer: '20% off', cta: 'Shop at glossier.com' })

    const fromBeats = planEndCard({ beats }, DEFAULT_AD_CAPTION_LOOK, 15.07)
    expect(fromBeats).toMatchObject({ startSec: 15.07, cta: 'Shop now.', hasLogo: false })
    expect(planEndCard({ beats }, DEFAULT_AD_CAPTION_LOOK, null)).toBeNull()
    // The card never takes the ad past Meta feed's 30 s, or check_ad would fail the length.
    expect(END_CARD_MAX_AD_SECONDS).toBe(DEFAULT_AD_LENGTH_RANGES.meta_feed.maxSeconds)
    expect(planEndCard({ beats }, DEFAULT_AD_CAPTION_LOOK, 27.5)).toMatchObject({ startSec: 27.5 })
    expect(planEndCard({ beats }, DEFAULT_AD_CAPTION_LOOK, 28)).toBeNull()

    const card = planEndCard(saved!, brandLook, 15.07)!
    const script = buildCaptionAss(beats, brandLook, card)
    expect(script).toContain('Style: EndGround,')
    expect(script).toContain('Style: EndCta,Brand Sans,60,&H00FFFFFF,&H00FFFFFF,&H00382F50,')
    expect(script).toMatch(/Dialogue: 0,0:00:15\.07,[^,]+,EndGround,.*\\p1\}m 0 0 l 1080 0 1080 1920 0 1920/)
    expect(script).toMatch(/EndTitle,,0,0,0,,\{\\an5\\pos\(540,\d+\)\}Futuredew/)
    expect(script).toMatch(/EndBody,,0,0,0,,\{\\an5\\pos\(540,\d+\)\}20% off/)
    expect(script).toMatch(/EndCta,,0,0,0,,\{\\an5\\pos\(540,\d+\)\}Shop at glossier\.com/)
    expect(script).toMatch(/EndBody,,0,0,0,,\{\\an5\\pos\(540,\d+\)\}@aurumstory/)
  })

  it('ENG-2007: shows the offer once on the end card, dropping it from the cta line', () => {
    const offerBeats = [...beats.filter((beat) => beat.role !== 'cta'), { role: 'cta' as const, text: '20% off this week. Shop now.', startSec: 13, endSec: 15 }]
    const record = readCaptionRecord({ adCaptions: { status: 'pending', beats: offerBeats, endCard: { product: 'Tree Runner', offer: '20% off this week' } } })!
    const card = planEndCard(record, brandLook, 6)!
    expect(card).toMatchObject({ product: 'Tree Runner', offer: '20% off this week', cta: 'Shop now.' })
    const script = buildCaptionAss(offerBeats, brandLook, card)
    const endLines = script.split('\n').filter((line) => /,End(Body|Cta),/.test(line))
    expect(endLines.filter((line) => line.includes('20% off this week'))).toHaveLength(1)

    expect(ctaWithoutOffer('Shop now. 20% OFF this week!', '20% off this week')).toBe('Shop now.')
    expect(ctaWithoutOffer('20% off this week', '20% off this week')).toBeUndefined()
    expect(ctaWithoutOffer('Shop at glossier.com', '20% off')).toBe('Shop at glossier.com')
    expect(ctaWithoutOffer('Shop now.', undefined)).toBe('Shop now.')
    expect(ctaWithoutOffer('Shop now — 20% off this week', '20% off this week')).toBe('Shop now')
  })

  it('ENG-2007: an offer inside the cta sentence stays there and the offer line is left off', () => {
    expect(ctaWithoutOffer('Get 20% off this week', '20% off this week')).toBe('Get 20% off this week')
    expect(ctaWithoutOffer('20% off ends Sunday. Shop now.', '20% off')).toBe('20% off ends Sunday. Shop now.')

    const offerBeats = [...beats.filter((beat) => beat.role !== 'cta'), { role: 'cta' as const, text: 'Get 20% off this week', startSec: 13, endSec: 15 }]
    const record = readCaptionRecord({ adCaptions: { status: 'pending', beats: offerBeats, endCard: { product: 'Tree Runner', offer: '20% off this week' } } })!
    const card = planEndCard(record, brandLook, 6)!
    expect(card.offer).toBeUndefined()
    expect(card).toMatchObject({ product: 'Tree Runner', cta: 'Get 20% off this week' })
    const script = buildCaptionAss(offerBeats, brandLook, card)
    const endLines = script.split('\n').filter((line) => /,End(Body|Cta),/.test(line))
    expect(endLines.filter((line) => line.includes('20% off this week'))).toHaveLength(1)
  })

  it('ENG-2007 part 2: a Reel never gets the end card, even with a brand logo; other ads and older rows still do', () => {
    const reel = readCaptionRecord({ adCaptions: { status: 'pending', beats, noEndCard: true } })
    expect(reel?.noEndCard).toBe(true)
    expect(planEndCard(reel!, brandLook, 15.07)).toBeNull()
    // An older row (no flag) and a non-Reel ad keep the end card, logo included.
    const older = readCaptionRecord({ adCaptions: { status: 'pending', beats } })
    expect(older?.noEndCard).toBeUndefined()
    expect(planEndCard(older!, brandLook, 15.07)).toMatchObject({ startSec: 15.07, hasLogo: true, cta: 'Shop now.' })
    expect(readCaptionRecord({ adCaptions: { status: 'pending', beats, noEndCard: 'yes' } })?.noEndCard).toBeUndefined()
  })

  it('refuses a clip that is not 9:16, keeps the original, and ends the row as failed with the reason', async () => {
    expect(phoneShapeRefusal(720, 1280)).toBeNull()
    expect(phoneShapeRefusal(480, 864)).toBeNull()
    expect(phoneShapeRefusal(1080, 1080)).toMatch(/^This clip is 1080×1080, not the 9:16 phone shape/)
    probeMedia.mockResolvedValue({ width: 1280, height: 720, durationSeconds: 8, hasAudio: true })
    const client = pendingRow()
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toEqual({ state: 'failed' })
    expect(encodeCalls()).toHaveLength(0)
    expect(uploadVideoToStorage).not.toHaveBeenCalled()
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
    expect(client.row().video_url).toBe('https://cdn.example/plain.mp4')
    const saved = client.row().options?.adCaptions as AdCaptionRecord
    expect(saved.status).toBe('failed')
    expect(saved.failure).toBe('This clip is 1280×720, not the 9:16 phone shape, so captions were not added. The original clip is kept.')
    expect(captionLink(client.row().options).note).toBe(saved.failure)
  })

  it('ENG-2214: a probe that read nothing fails as unreadable, not as "not 9:16"', async () => {
    probeMedia.mockResolvedValue({ width: null, height: null, durationSeconds: null, hasAudio: false })
    const client = pendingRow()
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toEqual({ state: 'failed' })
    expect(encodeCalls()).toHaveLength(0)
    const saved = client.row().options?.adCaptions as AdCaptionRecord
    expect(saved.status).toBe('failed')
    expect(saved.failure ?? '').not.toMatch(/9:16/)
    expect(client.row().video_url).toBe('https://cdn.example/plain.mp4')
  })

  it('burns with libass: scaled to 1080×1920, the last frame held for the end card, sound padded, logo over it', async () => {
    loadAdCaptionLook.mockResolvedValue(brandLook)
    libassBinary()
    const client = pendingRow()
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    expect(loadAdCaptionLook).toHaveBeenCalledWith(client, 'user-1', null)
    // ENG-2214: the probe runs the burn's own binary on the downloaded clip.
    const argv = encodeCalls()[0]?.[1] as string[]
    expect(probeMedia).toHaveBeenCalledWith(encodeCalls()[0]?.[0], argv[argv.indexOf('-i') + 1])
    const graph = argv[argv.indexOf('-filter_complex') + 1]
    expect(graph).toContain('scale=1080:1920:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=2.5,subtitles=')
    expect(graph).toContain("overlay=x=(W-w)/2:y=420+(200-h)/2:enable='gte(t\\,15.07)'")
    expect(argv).toContain('apad=whole_dur=17.57')
    expect(argv.filter((arg) => arg === '-i')).toHaveLength(2)
    expect((client.row().options?.adCaptions as AdCaptionRecord).status).toBe('ready')
  })

  /** The logo measures as a dark block on an empty ground; `encode` decides how an encode ends. */
  function darkLogoBinary(encode: (argv: string[]) => Error | null): void {
    const rgba = Buffer.alloc(40 * 20 * 4)
    for (let x = 10; x < 30; x += 1) for (let y = 5; y < 15; y += 1) rgba[(y * 40 + x) * 4 + 3] = 255
    const pam = Buffer.concat([Buffer.from('P7\nWIDTH 40\nHEIGHT 20\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'), rgba])
    execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1] as string[]
      const done = args.at(-1) as (error: Error | null, result?: unknown) => void
      if (argv.includes('-filters')) return done(null, ' ... subtitles  V->V Render text subtitles\n')
      if (argv.includes('pipe:1')) return done(null, { stdout: pam })
      const error = encode(argv)
      if (!error) writeFileSync(argv.at(-1) as string, 'captioned')
      done(error)
    })
  }
  const isOutlined = (argv: string[]) => argv.some((arg) => arg.endsWith('logo-outline.pam'))

  it('ENG-2322: an encode that fails with the logo outline is run once more without it, and logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    loadAdCaptionLook.mockResolvedValue(brandLook)
    darkLogoBinary((argv) => (isOutlined(argv) ? new Error('Error reinitializing filters') : null))
    await expect(burnStoredAdCaptions(pendingRow() as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    const [first, second, ...more] = encodeCalls().map((call) => call[1] as string[])
    expect([isOutlined(first!), isOutlined(second!), more.length]).toEqual([true, false, 0])
    const graph = second![second!.indexOf('-filter_complex') + 1]
    expect(graph).toContain('[1:v]scale=w=440:h=200:force_original_aspect_ratio=decrease[logo];[cap][logo]overlay=')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('without the logo outline'), expect.stringContaining('reinitializing'))
    warn.mockRestore()
  })

  it('ENG-2322: an encode that ran out of time, or fails without the outline too, is not run again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    loadAdCaptionLook.mockResolvedValue(brandLook)
    darkLogoBinary(() => Object.assign(new Error('Command failed'), { killed: true }))
    await expect(burnStoredAdCaptions(pendingRow() as never, 'vid-1', now)).resolves.toEqual({ state: 'failed' })
    expect(encodeCalls()).toHaveLength(1)

    execFile.mockClear()
    darkLogoBinary(() => new Error('Command failed'))
    await expect(burnStoredAdCaptions(pendingRow() as never, 'vid-1', now)).resolves.toEqual({ state: 'failed' })
    expect(encodeCalls()).toHaveLength(2)
    warn.mockRestore()
  })

  it('uses the default look when the brand look cannot be loaded', async () => {
    loadAdCaptionLook.mockRejectedValue(new Error('brand read failed'))
    libassBinary()
    const client = pendingRow()
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toMatchObject({ state: 'ready' })
    const argv = encodeCalls()[0]?.[1] as string[]
    expect(argv[argv.indexOf('-vf') + 1]).toContain('scale=1080:1920')
    expect(argv).not.toContain('-filter_complex')
  })
})

describe('ENG-2267: burning the captions again after a captions fail', () => {
  const now = 1_700_000_000_000
  const spoken = [
    { role: SPEECH_CAPTION_ROLE, startSec: 0, endSec: 3, text: 'Dull skin every morning?' },
    { role: SPEECH_CAPTION_ROLE, startSec: 3, endSec: 7, text: 'One drop and it glows.' },
    { role: SPEECH_CAPTION_ROLE, startSec: 7, endSec: 12, text: 'It soaks in, no shine.' },
  ]
  const readyRow = (extra: Partial<AdCaptionRecord> = {}): Row => ({
    id: 'vid-1',
    publisher_id: 'user-1',
    video_url: 'https://cdn.example/captioned-1.mp4',
    storage_path: 'user-1/vid-1-captions-a.mp4',
    storage_provider: 'supabase',
    client_workspace_id: 'brand-1',
    options: {
      adCaptions: record({
        status: 'ready',
        spoken,
        originalStoragePath: 'user-1/vid-1.mp4',
        originalVideoUrl: 'https://cdn.example/plain.mp4',
        captionedStoragePath: 'user-1/vid-1-captions-a.mp4',
        captionedVideoUrl: 'https://cdn.example/captioned-1.mp4',
        ...extra,
      }),
    },
  })

  it('captions the speech that had no on-screen line, and leaves the existing captions as they are', () => {
    const fixed = captionBeatsWithSpeech(beats, spoken)
    // 0–3 has the hook and 7–11 the proof: speech gets 3–7 and the 1 s left at 11–12.
    expect(fixed).toEqual([
      beats[0],
      { role: SPEECH_CAPTION_ROLE, startSec: 3, endSec: 7, text: 'One drop and it glows.' },
      beats[1],
      { role: SPEECH_CAPTION_ROLE, startSec: 11, endSec: 12, text: 'It soaks in, no shine.' },
      beats[2],
    ])
    // A stretch under 0.8 s gets nothing.
    expect(captionBeatsWithSpeech(beats, [{ role: SPEECH_CAPTION_ROLE, startSec: 2.5, endSec: 3.5, text: 'Hi' }])).toEqual(beats)
    expect(captionBeatsWithSpeech(beats, [])).toEqual(beats)
  })

  it('make_ad keeps the plan\'s spoken lines, and they survive the claim and the burn', async () => {
    const planned = planAd({ template: 'talking-head', product: 'Futuredew', problem: 'dull skin', hook: 'Look at this glow', cta: 'Shop now.' })
    if (!planned.ok || planned.plan.medium !== 'video') throw new Error('no video plan')
    const lines = spokenBeatsFromPlan(planned.plan)
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((line) => line.role === SPEECH_CAPTION_ROLE && line.text.length > 0)).toBe(true)
    const client = memory({
      id: 'vid-1',
      publisher_id: 'user-1',
      video_url: 'https://cdn.example/plain.mp4',
      storage_path: 'user-1/vid-1.mp4',
      storage_provider: 'supabase',
      options: { adCaptions: record({ spoken }) },
    })
    await burnStoredAdCaptions(client as never, 'vid-1', now)
    const saved = readCaptionRecord(client.row().options)
    expect(saved?.status).toBe('ready')
    expect(saved?.spoken).toEqual(spoken)
  })

  it('requeues a ready ad with the fix written in, burns it from the uncaptioned original, and moves the card', async () => {
    const client = memory(readyRow())
    const downloads: string[] = []
    client.storage.from = () => ({
      download: async (path: string) => {
        downloads.push(path)
        return { data: new Blob([Buffer.from('video')]), error: null }
      },
    }) as never
    const queued = await requeueAdCaptions(client as never, 'user-1', 'vid-1')
    expect(queued).toMatchObject({ state: 'queued', added: 2 })
    const pending = readCaptionRecord(client.row().options)!
    expect(pending.status).toBe('pending')
    expect(pending.reburns).toBe(1)
    expect(pending.beats.some((beat) => beat.text === 'One drop and it glows.')).toBe(true)
    // Until the new file is ready, the first captioned file is still the one played and posted.
    expect(captionLink(client.row().options)).toEqual({ url: 'https://cdn.example/captioned-1.mp4', note: null })
    expect(captionStorageTarget(client.row().options, client.row().storage_path)).toEqual({
      kind: 'file', path: 'user-1/vid-1-captions-a.mp4', note: null,
    })

    const burned = await burnStoredAdCaptions(client as never, 'vid-1', now)
    expect(burned.state).toBe('ready')
    expect(downloads).toEqual(['user-1/vid-1.mp4'])
    const ready = readCaptionRecord(client.row().options)!
    expect(ready.status).toBe('ready')
    expect(ready.originalStoragePath).toBe('user-1/vid-1.mp4')
    expect(pointFeedCardAtFile).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      fromUrl: 'https://cdn.example/captioned-1.mp4',
      toUrl: 'https://cdn.example/captioned.mp4',
    }))

    // Once only.
    await expect(requeueAdCaptions(client as never, 'user-1', 'vid-1')).resolves.toMatchObject({ state: 'not_possible' })
  })

  it('a re-burn that fails goes back to the first captioned file', async () => {
    const client = memory(readyRow())
    await requeueAdCaptions(client as never, 'user-1', 'vid-1')
    probeMedia.mockResolvedValue({ width: null, height: null, durationSeconds: null, hasAudio: false })
    await expect(burnStoredAdCaptions(client as never, 'vid-1', now)).resolves.toEqual({ state: 'failed' })
    const back = readCaptionRecord(client.row().options)!
    expect(back.status).toBe('ready')
    expect(back.captionedStoragePath).toBe('user-1/vid-1-captions-a.mp4')
    expect(back.captionedVideoUrl).toBe('https://cdn.example/captioned-1.mp4')
    expect(back.reburnFailure).toMatch(/could not read/)
    expect(client.row().storage_path).toBe('user-1/vid-1-captions-a.mp4')
    expect(captionLink(client.row().options).url).toBe('https://cdn.example/captioned-1.mp4')
  })

  it('does not requeue when nothing would change, a burn is running or failed, or the row is someone else\'s', async () => {
    const covered = memory(readyRow({ spoken: [{ role: SPEECH_CAPTION_ROLE, startSec: 0, endSec: 3, text: 'Hook said' }] }))
    await expect(requeueAdCaptions(covered as never, 'user-1', 'vid-1')).resolves.toEqual({ state: 'unchanged' })
    expect(readCaptionRecord(covered.row().options)?.status).toBe('ready')

    const burning = memory(readyRow({ status: 'burning', claimedAt: new Date(now).toISOString(), token: 't' }))
    await expect(requeueAdCaptions(burning as never, 'user-1', 'vid-1')).resolves.toEqual({ state: 'busy' })

    const failed = memory(readyRow({ status: 'failed', failure: 'stored file is too large' }))
    await expect(requeueAdCaptions(failed as never, 'user-1', 'vid-1')).resolves.toMatchObject({ state: 'not_possible' })

    const other = memory(readyRow())
    await expect(requeueAdCaptions(other as never, 'user-2', 'vid-1')).resolves.toMatchObject({ state: 'not_possible' })
    expect(readCaptionRecord(other.row().options)?.status).toBe('ready')
  })
})

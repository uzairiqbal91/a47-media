/**
 * @vitest-environment node
 *
 * ENG-2453 — MCP can start Wan 3.0 I2V and HappyHorse 1.1 I2V. DashScope reads the start frame
 * from `imgUrl`, and the shape comes from that picture.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { estimateVideoCost } from '@/lib/mcp/start-media'
import { listMcpVideoModels, referenceCapsForModel, type McpVideoReferenceRole } from '@/lib/mcp/video-catalog'
import { prepareMcpVideoQuote } from '@/lib/mcp/video-quote'
import { resolveMcpVideoReferencesWith, type ReferenceLibrary } from '@/lib/mcp/video-references'

const USER = '11111111-1111-4111-8111-111111111111'
const FIRST = '22222222-2222-4222-8222-222222222222'
const LAST = '33333333-3333-4333-8333-333333333333'
const BASE = 'https://x.supabase.co'
const upload = (id: string) => `${BASE}/storage/v1/object/public/ai_videos/${USER}/uploads/mcp-ref-${id}.png`

const library: ReferenceLibrary = {
  images: async (publisherId, ids) => ids.map((id) => ({
    id,
    storagePath: `${publisherId}/${id}.png`,
    durationSec: null,
    unusable: false,
  })),
  videos: async () => [],
  audios: async () => [],
  copyToUploads: async () => true,
}

function refs(...pairs: [string, McpVideoReferenceRole][]) {
  return pairs.map(([id, role]) => ({ id, role }))
}

async function mapped(model: string, references: { id: string; role: McpVideoReferenceRole }[]) {
  const result = await resolveMcpVideoReferencesWith(USER, references, model, library)
  if (!result.ok) throw new Error(result.message)
  return result.options
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE)
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('list_video_models (ENG-2453)', () => {
  it('lists Wan 3.0 I2V with a first and last frame, 2–30s, no shape choice', () => {
    const wan = listMcpVideoModels().find((model) => model.id === 'wan3.0-i2v')
    expect(wan).toMatchObject({
      durations: { min: 2, max: 30, default: 5 },
      ratios: [],
      resolutions: ['720P', '1080P'],
      references: [
        { role: 'first_frame', max: 1, media: 'image' },
        { role: 'last_frame', max: 1, media: 'image' },
      ],
    })
  })

  it('lists HappyHorse 1.1 I2V with a first frame only, 2–15s', () => {
    const horse = listMcpVideoModels().find((model) => model.id === 'happyhorse-1.1-i2v')
    expect(horse).toMatchObject({
      durations: { min: 2, max: 15, default: 5 },
      ratios: [],
      resolutions: ['720P', '1080P'],
      references: [{ role: 'first_frame', max: 1, media: 'image' }],
    })
  })

  it('keeps the text-only and Kling caps as they were', () => {
    expect(referenceCapsForModel('wan3.0-t2v')).toEqual([])
    expect(referenceCapsForModel('happyhorse-1.1-t2v')).toEqual([])
    expect(referenceCapsForModel('gemini-omni-flash')).toEqual([])
    expect(referenceCapsForModel('kling-3-0-turbo').map((cap) => cap.role)).toEqual(['first_frame'])
    expect(referenceCapsForModel('kling-3-0').map((cap) => cap.role)).toEqual(['first_frame', 'last_frame'])
  })
})

describe('reference mapping (ENG-2453)', () => {
  it('sends a DashScope I2V first frame as imgUrl', async () => {
    expect(await mapped('wan3.0-i2v', refs([FIRST, 'first_frame']))).toEqual({ imgUrl: upload(FIRST) })
    expect(await mapped('happyhorse-1.1-i2v', refs([FIRST, 'first_frame']))).toEqual({ imgUrl: upload(FIRST) })
  })

  it('sends a Wan 3.0 I2V first and last frame as imgUrl and lastFrameUrl', async () => {
    expect(await mapped('wan3.0-i2v', refs([FIRST, 'first_frame'], [LAST, 'last_frame']))).toEqual({
      imgUrl: upload(FIRST),
      lastFrameUrl: upload(LAST),
    })
  })

  it('keeps Kling on firstFrameUrl and Seedance and MiniMax on the references list', async () => {
    expect(await mapped('kling-3-0', refs([FIRST, 'first_frame'], [LAST, 'last_frame']))).toEqual({
      firstFrameUrl: upload(FIRST),
      lastFrameUrl: upload(LAST),
    })
    for (const model of ['seedance-2-5', 'minimax-h3-max']) {
      expect(await mapped(model, refs([FIRST, 'first_frame'], [LAST, 'last_frame']))).toEqual({
        references: [
          { type: 'image', url: upload(FIRST), role: 'first_frame' },
          { type: 'image', url: upload(LAST), role: 'last_frame' },
        ],
      })
    }
  })
})

describe('quote (ENG-2453)', () => {
  it('quotes Wan 3.0 I2V with the picture as imgUrl and no ratio', async () => {
    const references = refs([FIRST, 'first_frame'])
    const quote = prepareMcpVideoQuote(
      { prompt: 'The cat turns its head', model: 'wan3.0-i2v', references },
      await mapped('wan3.0-i2v', references),
    )
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    expect(quote.usageCents).toBeGreaterThan(0)
    expect(quote.body.options).toEqual({ duration: 5, resolution: '720P', quantity: 1, imgUrl: upload(FIRST) })
  })

  it('quotes a first and last frame, and does not refuse or send a 1:1 shape', async () => {
    const references = refs([FIRST, 'first_frame'], [LAST, 'last_frame'])
    const quote = prepareMcpVideoQuote(
      { prompt: 'p', model: 'wan3.0-i2v', ratio: '1:1', duration: 10, resolution: '1080P', references },
      await mapped('wan3.0-i2v', references),
    )
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    expect(quote.body.options).toEqual({
      duration: 10,
      resolution: '1080P',
      quantity: 1,
      imgUrl: upload(FIRST),
      lastFrameUrl: upload(LAST),
    })
  })

  it('ENG-2462: notes an ignored ratio without changing the price or the body', async () => {
    for (const [model, label] of [['wan3.0-i2v', 'Wan 3.0 I2V'], ['happyhorse-1.1-i2v', 'HappyHorse 1.1 I2V']]) {
      const references = refs([FIRST, 'first_frame'])
      const options = await mapped(model, references)
      const plain = prepareMcpVideoQuote({ prompt: 'p', model, references }, options)
      const shaped = prepareMcpVideoQuote({ prompt: 'p', model, ratio: '9:16', references }, options)
      if (!plain.ok || !shaped.ok) throw new Error('expected both quotes')
      expect(plain.note).toBeUndefined()
      expect(shaped.note).toBe(`${label} makes the video in your photo's shape, so the 9:16 you asked for is ignored.`)
      expect(shaped.usageCents).toBe(plain.usageCents)
      expect(shaped.body).toEqual(plain.body)
    }
  })

  it('quotes HappyHorse 1.1 I2V and refuses a last frame for it', async () => {
    const references = refs([FIRST, 'first_frame'])
    const quote = prepareMcpVideoQuote(
      { prompt: 'p', model: 'happyhorse-1.1-i2v', references },
      await mapped('happyhorse-1.1-i2v', references),
    )
    expect(quote.ok && quote.body.options).toMatchObject({ imgUrl: upload(FIRST) })
    const withLast = prepareMcpVideoQuote(
      { prompt: 'p', model: 'happyhorse-1.1-i2v', references: refs([FIRST, 'first_frame'], [LAST, 'last_frame']) },
      { imgUrl: upload(FIRST), lastFrameUrl: upload(LAST) },
    )
    expect(withLast).toEqual({ ok: false, message: 'HappyHorse 1.1 I2V does not take a last frame.' })
  })

  it('refuses an image-to-video model with no picture, in plain words', () => {
    for (const [model, label] of [['wan3.0-i2v', 'Wan 3.0 I2V'], ['happyhorse-1.1-i2v', 'HappyHorse 1.1 I2V']]) {
      expect(prepareMcpVideoQuote({ prompt: 'p', model }, {})).toEqual({
        ok: false,
        message: `${label} animates a picture. Add one as first_frame, a photo, or referenceChoice.`,
      })
    }
  })

  it('keeps the default Kling quote on 16:9', () => {
    const quote = prepareMcpVideoQuote({ prompt: 'p' }, {})
    expect(quote.ok && quote.body.options).toMatchObject({ ratio: '16:9' })
    expect(quote.ok && quote.historicalDefault).toBe(true)
  })

  it('estimate_video_cost quotes a ChatGPT photo for Wan 3.0 I2V before it is saved', async () => {
    const result = await estimateVideoCost(USER, {
      prompt: 'p',
      model: 'wan3.0-i2v',
      photo: { download_url: 'https://files.example.com/cat.png', file_id: 'file-1' },
    })
    expect(result.error).toBeFalsy()
    expect(result.text).toMatch(/^This would use .*confirmedUsageCents: \d+\.$/)
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  read: vi.fn(),
  chat: vi.fn(),
  photo: vi.fn(),
  upload: vi.fn(),
  createSignedUrls: vi.fn(),
  fetchImage: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => ({
    storage: { from: () => ({ upload: mocks.upload, createSignedUrls: mocks.createSignedUrls }) },
  })),
}))

vi.mock('@/lib/ai/read-operator-url', () => ({ readOperatorUrl: mocks.read }))
vi.mock('@/lib/ai/openrouter', () => ({ callOpenRouter: mocks.chat }))
vi.mock('@/lib/content/source-image', () => ({ extractSourceImageUrl: mocks.photo }))
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: mocks.fetchImage }))

import { POST } from './route'

const page = {
  ok: true,
  url: 'https://shop.example/soap',
  source: {
    excerpt: 'Rush soap cuts the morning wash down to one minute.',
    candidate: { title: 'Rush soap', url: 'https://shop.example/soap' },
  },
}

const briefJson = JSON.stringify({
  reason: 'It cuts the morning rush.',
  durationSec: 8,
  productName: 'Rush soap',
  personName: 'Mina',
  whyFilming: 'She is late.',
  tone: 'Plain',
  personCard: '32, grey hoodie, chipped nail',
  room: 'A small bathroom',
  slices: [
    {
      startSec: 0,
      endSec: 4,
      camera: 'Phone on the sink',
      action: 'She rushes',
      line: 'Mornings run long.',
      emotion: 'rushed',
      tone: 'flat',
      pace: 'quick',
    },
    {
      startSec: 4,
      endSec: 8,
      camera: 'Closer phone',
      action: 'She holds it',
      line: 'This soap ends it.',
      emotion: 'relieved',
      tone: 'warm',
      pace: 'easy',
    },
  ],
  character: {
    age: '32',
    skin: 'warm medium skin',
    hair: 'dark hair tied up',
    mark: 'a chipped nail',
    accessory: 'a hair tie',
    occupation: 'nurse',
    personality: 'direct',
    outfit: 'a grey hoodie',
    palette: ['grey', 'white', 'brown', 'steel', 'blue'],
    expressions: ['Neutral', 'Soft smile', 'rushed', 'relieved', 'talking'],
    note: 'Mornings run long.',
  },
})

function request(url = 'https://shop.example/soap') {
  return new NextRequest('http://localhost/api/ai-videos/ugc-brief', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  })
}

describe('POST /api/ai-videos/ugc-brief', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
    mocks.photo.mockResolvedValue(null)
  })

  it('rejects a signed-out caller', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null })
    const response = await POST(request())
    expect(response.status).toBe(401)
    expect(mocks.read).not.toHaveBeenCalled()
  })

  it('returns the read failure and does not write a script', async () => {
    mocks.read.mockResolvedValue({ ok: false, url: 'https://shop.example/soap', finalUrl: 'https://shop.example/soap', reason: 'fetch_failed', httpStatus: 404 })
    const response = await POST(request())
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({
      error: 'That page could not be opened. Nothing else was searched, and nothing was charged.',
    })
    expect(mocks.chat).not.toHaveBeenCalled()
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  it('returns a script before any product photo is stored', async () => {
    mocks.read.mockResolvedValue(page)
    mocks.chat.mockResolvedValue(JSON.stringify({
      reason: 'It cuts the morning rush.',
      durationSec: 8,
      productName: 'Rush soap',
      personName: 'Mina',
      whyFilming: 'She is late.',
      tone: 'Plain',
      personCard: '32, grey hoodie, chipped nail',
      room: 'A small bathroom',
      slices: [
        { startSec: 0, endSec: 4, camera: 'Phone on the sink', action: 'She rushes', line: 'Mornings run long.', emotion: 'rushed', tone: 'flat', pace: 'quick' },
        { startSec: 4, endSec: 8, camera: 'Closer phone', action: 'She holds it', line: 'This soap ends it.', emotion: 'relieved', tone: 'warm', pace: 'easy' },
      ],
      character: {
        age: '32', skin: 'warm medium skin', hair: 'dark hair tied up', mark: 'a chipped nail', accessory: 'a hair tie',
        occupation: 'nurse', personality: 'direct', outfit: 'a grey hoodie',
        palette: ['grey', 'white', 'brown', 'steel', 'blue'],
        expressions: ['Neutral', 'Soft smile', 'rushed', 'relieved', 'talking'],
        note: 'Mornings run long.',
      },
    }))

    const response = await POST(request())
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.brief.prompt).toContain('@Image 1')
    expect(body.brief.prompt).toContain('@Image 2')
    expect(body.productPhotoUrl).toBeNull()
    expect(body.productPhotoError).toMatch(/no product photo/)
    expect(mocks.chat).toHaveBeenCalledTimes(1)
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  it('asks once more when the spoken lines are too long', async () => {
    mocks.read.mockResolvedValue(page)
    const long = JSON.parse(briefJson) as { slices: Array<{ line: string }> }
    long.slices[0].line = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree twentyfour twentyfive twentysix'
    mocks.chat.mockResolvedValueOnce(JSON.stringify(long)).mockResolvedValueOnce(briefJson)

    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(mocks.chat).toHaveBeenCalledTimes(2)
    const repair = String(mocks.chat.mock.calls[1]?.[1])
    expect(repair).toMatch(/at most 28/)
    expect(repair).toMatch(/Shorten the lines/)
  })

  it('still reports no script when the second reply is also unusable', async () => {
    mocks.read.mockResolvedValue(page)
    mocks.chat.mockResolvedValue('not json')

    const response = await POST(request())
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({
      error: 'The page was read, but it did not produce a short ad script. Nothing was charged.',
    })
    expect(mocks.chat).toHaveBeenCalledTimes(2)
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  it('copies a real product photo into video storage', async () => {
    mocks.read.mockResolvedValue(page)
    mocks.chat.mockResolvedValue(JSON.stringify({
      reason: 'It cuts the morning rush.',
      durationSec: 8,
      productName: 'Rush soap',
      personName: 'Mina',
      whyFilming: 'She is late.',
      tone: 'Plain',
      personCard: '32, grey hoodie',
      room: 'A bathroom',
      slices: [
        { startSec: 0, endSec: 4, camera: 'Phone on the sink', action: 'She rushes', line: 'Mornings run long.', emotion: 'rushed', tone: 'flat', pace: 'quick' },
        { startSec: 4, endSec: 8, camera: 'Closer phone', action: 'She holds it', line: 'This soap ends it.', emotion: 'relieved', tone: 'warm', pace: 'easy' },
      ],
      character: {
        age: '32', skin: 'warm medium skin', hair: 'dark hair tied up', mark: 'a chipped nail', accessory: 'a hair tie',
        occupation: 'nurse', personality: 'direct', outfit: 'a grey hoodie',
        palette: ['grey', 'white', 'brown', 'steel', 'blue'],
        expressions: ['Neutral', 'Soft smile', 'rushed', 'relieved', 'talking'],
        note: 'Mornings run long.',
      },
    }))
    mocks.photo.mockResolvedValue('https://cdn.example/soap.jpg')
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x00])
    mocks.fetchImage.mockResolvedValue(new Response(jpeg, { status: 200 }))
    mocks.upload.mockResolvedValue({ error: null })
    mocks.createSignedUrls.mockImplementation(async (paths: string[]) => ({
      data: paths.map(path => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    }))

    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(mocks.upload).toHaveBeenCalledWith(
      expect.stringMatching(/^publisher-1\/uploads\/product-\d+\.jpg$/),
      jpeg,
      { contentType: 'image/jpeg', upsert: false },
    )
    expect((await response.json()).productPhotoUrl).toMatch(/^https:\/\/signed\.test\/publisher-1\/uploads\/product-\d+\.jpg$/)
  })

  it('reads a social link as a search, not an operator paste', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-social' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'social_host' })
    const response = await POST(request('https://x.com/someone/status/1'))
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({
      error: 'Paste the product page, not a social post. Nothing else was searched, and nothing was charged.',
    })
    expect(mocks.read).toHaveBeenCalledWith('https://x.com/someone/status/1', { trust: 'search' })
    expect(mocks.chat).not.toHaveBeenCalled()
  })

  it('blocks the ninth page read', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-limit' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'fetch_failed' })
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await POST(request())
      expect(response.status).toBe(422)
    }
    const blocked = await POST(request())
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
    expect(mocks.read).toHaveBeenCalledTimes(8)
    expect(mocks.read).toHaveBeenCalledWith('https://shop.example/soap', { trust: 'search' })
  })
})

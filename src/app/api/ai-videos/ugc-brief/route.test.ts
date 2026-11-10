import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  read: vi.fn(),
  chat: vi.fn(),
  page: vi.fn(),
  upload: vi.fn(),
  createSignedUrls: vi.fn(),
  fetchImage: vi.fn(),
  size: vi.fn(),
  pageReader: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => ({
    storage: { from: () => ({ upload: mocks.upload, createSignedUrls: mocks.createSignedUrls }) },
  })),
}))

vi.mock('@/lib/ai/read-operator-url', () => ({ readOperatorUrl: mocks.read }))
vi.mock('@/lib/ai/openrouter', () => ({ callOpenRouter: mocks.chat }))
// Keep validateExternalURL. parsePage uses it to drop a non-public photo URL (#2416).
vi.mock('@/lib/net/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: mocks.fetchImage,
}))
vi.mock('@/lib/studio/product-size-reader', () => ({
  readProductSize: mocks.size,
  fetchPageHtml: mocks.page,
  SIZE_PHOTO_WORDS: /size|ukuran/i,
}))
vi.mock('@/lib/ingest/proxied-page-read', () => ({ createPastedLinkPageReader: mocks.pageReader }))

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
    mocks.page.mockResolvedValue(null)
    mocks.size.mockResolvedValue(null)
    mocks.pageReader.mockReturnValue({ read: vi.fn().mockResolvedValue({ kind: 'refused', httpStatus: null }) })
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
    expect(body.productPhotoError).toBe('This page has no product photo we can save. Upload a product photo instead.')
    expect(mocks.chat).toHaveBeenCalledTimes(1)
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(body.productSize).toBeNull()
  })

  it('returns the product size read from the page, from the excerpt when the page refuses a second fetch', async () => {
    mocks.read.mockResolvedValue(page)
    mocks.chat.mockResolvedValue(briefJson)
    mocks.size.mockResolvedValue({ heightCm: 46.5, widthCm: 29, depthCm: 17.5, source: 'text' })
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect((await response.json()).productSize).toEqual({ heightCm: 46.5, widthCm: 29, depthCm: 17.5, source: 'text' })
    expect(mocks.size).toHaveBeenCalledWith('https://shop.example/soap', page.source.excerpt)
  })

  it('reads a walled-off shop through the backup reader, costed to the user under its own operation', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-wall' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'blocked_both_readers' })
    await POST(request())
    expect(mocks.pageReader).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: null, actorUserId: 'ugc-brief-wall' }),
      'ugc_link_page_read',
    )
    expect(mocks.read).toHaveBeenCalledWith('https://shop.example/soap', {
      trust: 'search',
      productPage: true,
      blockedPageReader: expect.objectContaining({ read: expect.any(Function) }),
      timeoutMs: 15_000,
      deadlineAt: expect.any(Number),
    })
  })

  it('gives the page read 10 s to answer and 55 s in all, so a backup read still leaves time for the script (ENG-1188)', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-budget' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'timeout' })
    const before = Date.now()
    await POST(request())
    const { deadlineAt, timeoutMs } = mocks.read.mock.calls[0][1] as { deadlineAt: number; timeoutMs: number }
    expect(timeoutMs).toBe(15_000)
    expect(deadlineAt - before).toBeGreaterThanOrEqual(60_000)
    expect(deadlineAt - Date.now()).toBeLessThanOrEqual(60_000)
  })

  it('says plainly when a walled-off shop could not be read by either reader', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-wall-2' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'blocked_both_readers', directReason: 'fetch_failed' })
    const response = await POST(request())
    expect(response.status).toBe(422)
    expect((await response.json()).error).toBe(
      'That shop blocks our reader, and the backup reader could not open it either. Upload a product photo instead. Nothing was charged.',
    )
  })

  it('says the backup reader was tried when a page that timed out could not be read by it either (ENG-1188)', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-timeout' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'blocked_both_readers', directReason: 'timeout' })
    const response = await POST(request())
    expect(response.status).toBe(422)
    const { error } = await response.json()
    expect(error).toBe(
      'That page took too long to open, and the backup reader could not open it either. Upload a product photo instead. Nothing was charged.',
    )
    expect(error).not.toMatch(/Nothing else was searched/)
    expect(mocks.chat).not.toHaveBeenCalled()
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

  it('skips the repair call when the page read used up the time, so the route ends inside maxDuration (ENG-1188)', async () => {
    const start = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(start)
    mocks.read.mockImplementation(async () => { now.mockReturnValue(start + 61_000); return page })
    mocks.chat.mockResolvedValue('not json')

    const response = await POST(request())
    now.mockRestore()
    expect(response.status).toBe(422)
    expect(mocks.chat).toHaveBeenCalledTimes(1)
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
    mocks.page.mockResolvedValue({ html: '<meta property="og:image" content="https://cdn.example/soap.jpg">', url: 'https://shop.example/soap' })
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

  describe('product photo route (ENG-1194)', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x00])
    const BOTTLE_GALLERY = '<img src="/b-800x1000.jpeg" data-large_image="https://botolhub.com/bottle.jpeg"><img data-large_image="https://botolhub.com/ukuran-2.jpeg">'
    const UA_APIFY_COPY = '<html><head><title>UA Triumph</title></head><body><img src="https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLF_SL" itemprop="image"></body></html>'

    let caller = 0
    beforeEach(() => {
      // Each test is its own person: the route allows eight reads a minute per person.
      mocks.getUser.mockResolvedValue({ data: { user: { id: `ugc-photo-${(caller += 1)}` } }, error: null })
      mocks.read.mockResolvedValue(page)
      mocks.chat.mockResolvedValue(briefJson)
      mocks.fetchImage.mockImplementation(async () => new Response(jpeg, { status: 200 }))
      mocks.upload.mockResolvedValue({ error: null })
      mocks.createSignedUrls.mockImplementation(async (paths: string[]) => ({
        data: paths.map(path => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
        error: null,
      }))
    })

    it('takes a shop gallery photo from the direct fetch, never the size chart, and pays for no Apify read (BotolHub)', async () => {
      mocks.page.mockResolvedValue({ html: BOTTLE_GALLERY, url: 'https://botolhub.com/product/gb176-30-black/' })
      const body = await (await POST(request())).json()
      expect(body.productPhotoUrl).toMatch(/^https:\/\/signed\.test\/ugc-photo-\d+\/uploads\/product-\d+\.jpg$/)
      expect(mocks.fetchImage).toHaveBeenCalledWith('https://botolhub.com/bottle.jpeg', expect.anything(), { connectTimeIpCheck: true })
      expect(mocks.pageReader.mock.results[0].value.read).not.toHaveBeenCalled()
    })

    it('reads the page through Apify once when the direct fetch gets no photo (Under Armour 418)', async () => {
      const apify = vi.fn().mockResolvedValue({ kind: 'page', html: UA_APIFY_COPY, finalUrl: 'https://www.underarmour.com.my/en-my/p/x/1384462.html' })
      mocks.pageReader.mockReturnValue({ read: apify })
      const body = await (await POST(request())).json()
      expect(apify).toHaveBeenCalledTimes(1)
      expect(mocks.fetchImage).toHaveBeenCalledWith('https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLF_SL', expect.anything(), { connectTimeIpCheck: true })
      expect(body.productPhotoUrl).toMatch(/^https:\/\/signed\.test\//)
    })

    it('reuses the Apify read the script already paid for, and never pays twice', async () => {
      const apify = vi.fn().mockResolvedValue({ kind: 'page', html: UA_APIFY_COPY, finalUrl: 'https://www.underarmour.com.my/en-my/p/x/1384462.html' })
      mocks.pageReader.mockReturnValue({ read: apify })
      mocks.read.mockImplementation(async (url: string, opts: { blockedPageReader: { read: (u: string) => Promise<unknown> } }) => {
        await opts.blockedPageReader.read(url)
        return page
      })
      const body = await (await POST(request())).json()
      expect(apify).toHaveBeenCalledTimes(1)
      expect(mocks.page).not.toHaveBeenCalled()
      expect(body.productPhotoUrl).toMatch(/^https:\/\/signed\.test\//)
    })

    it('does not start a second paid read when the script’s Apify read got nothing', async () => {
      const apify = vi.fn().mockResolvedValue({ kind: 'unfinished' })
      mocks.pageReader.mockReturnValue({ read: apify })
      mocks.read.mockImplementation(async (url: string, opts: { blockedPageReader: { read: (u: string) => Promise<unknown> } }) => {
        await opts.blockedPageReader.read(url)
        return page
      })
      const body = await (await POST(request())).json()
      expect(apify).toHaveBeenCalledTimes(1)
      expect(body.productPhotoUrl).toBeNull()
      expect(body.productPhotoError).toBe('This page has no product photo we can save. Upload a product photo instead.')
    })

    it('keeps the share image first, so a shop that already worked keeps its photo (Sports Direct)', async () => {
      mocks.page.mockResolvedValue({
        html: '<meta property="og:image" content="https://cdn.example/goal-share.jpg"><script type="application/ld+json">{"@type":"Product","name":"Goal","image":"https://cdn.example/goal-side.jpg"}</script>',
        url: 'https://www.sportsdirect.com/goal-840025',
      })
      await POST(request())
      expect(mocks.fetchImage).toHaveBeenCalledTimes(1)
      expect(mocks.fetchImage).toHaveBeenCalledWith('https://cdn.example/goal-share.jpg', expect.anything(), { connectTimeIpCheck: true })
    })

    it('does not buffer a photo the server says is over 10 MB', async () => {
      mocks.page.mockResolvedValue({
        html: '<meta property="og:image" content="https://cdn.example/big.jpg">',
        url: 'https://shop.example/soap',
      })
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([0xff, 0xd8, 0xff]))
          controller.close()
        },
      })
      mocks.fetchImage.mockResolvedValue(new Response(body, {
        status: 200,
        headers: { 'content-length': String(11 * 1024 * 1024) },
      }))
      const result = await (await POST(request())).json()
      expect(result.productPhotoUrl).toBeNull()
      expect(result.productPhotoError).toBe('The product photo is too large to save.')
      expect(mocks.upload).not.toHaveBeenCalled()
    })

    it('refuses a user id that could escape the storage prefix', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: '../victim' } }, error: null })
      mocks.page.mockResolvedValue({
        html: '<meta property="og:image" content="https://cdn.example/soap.jpg">',
        url: 'https://shop.example/soap',
      })
      const result = await (await POST(request())).json()
      expect(result.productPhotoUrl).toBeNull()
      expect(mocks.upload).not.toHaveBeenCalled()
    })

    it('tries the next photo when the first will not download', async () => {
      mocks.page.mockResolvedValue({ html: '<img itemprop="image" src="https://cdn.example/a.jpg"><img itemprop="image" src="https://cdn.example/b.jpg">', url: 'https://shop.example/soap' })
      mocks.fetchImage.mockReset()
      mocks.fetchImage
        .mockResolvedValueOnce(new Response('nope', { status: 403 }))
        .mockResolvedValueOnce(new Response(jpeg, { status: 200 }))
      const body = await (await POST(request())).json()
      expect(mocks.fetchImage).toHaveBeenNthCalledWith(2, 'https://cdn.example/b.jpg', expect.anything(), { connectTimeIpCheck: true })
      expect(body.productPhotoUrl).toMatch(/^https:\/\/signed\.test\//)
    })
  })

  it('strips credentials from the pasted link before it is read or sent to the backup reader', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-creds' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'fetch_failed' })
    await POST(request('https://user:secret@shop.example/soap'))
    expect(mocks.read).toHaveBeenCalledWith('https://shop.example/soap', expect.objectContaining({ trust: 'search' }))
  })

  it('reads a social link as a search, not an operator paste', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'ugc-brief-social' } }, error: null })
    mocks.read.mockResolvedValue({ ok: false, reason: 'social_host' })
    const response = await POST(request('https://x.com/someone/status/1'))
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({
      error: 'Paste the product page, not a social post. Nothing else was searched, and nothing was charged.',
    })
    expect(mocks.read).toHaveBeenCalledWith('https://x.com/someone/status/1', expect.objectContaining({ trust: 'search' }))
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
    expect(mocks.read).toHaveBeenCalledWith('https://shop.example/soap', expect.objectContaining({ trust: 'search' }))
  })
})

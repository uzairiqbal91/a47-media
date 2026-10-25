import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-588 step 3 — WordPress publishing reads our own Mission Control pictures (`A47`,
// `hero-images`) with the service client, never by their public link (which answers 400 once those
// buckets go private), and never lets one reach the client's site as a hotlink or a signed link.

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  download: vi.fn(),
  from: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/net/safe-fetch', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: mocks.safeFetch,
  assertUrlSafeToFetch: vi.fn(async () => {}),
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))

import sharp from 'sharp'
import { fetchFeaturedImage } from './featured-image'
import { InBodyPictureRehostError, publishToWordPress, rehostInBodyImages } from './wordpress-client'

const SUPABASE = 'https://proj.supabase.co'
const HERO = `${SUPABASE}/storage/v1/object/public/hero-images/run-1/hero.png`
const BODY_1 = `${SUPABASE}/storage/v1/object/public/hero-images/run-1/body-1.png`
const SLIDE = `${SUPABASE}/storage/v1/object/public/A47/Graphic/run-1/g.png`
const OTHER_BUCKET = `${SUPABASE}/storage/v1/object/public/ai-generated-images/u/pic.png`
const SIGNED_BODY_1 = `${SUPABASE}/storage/v1/object/sign/hero-images/run-1/body-1.png?token=aaa.bbb.ccc`
const DOMAIN = 'client.example'

let png: Buffer

function imageResponse(bytes: Buffer = Buffer.from([1, 2, 3, 4])) {
  return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/png' } })
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)
  vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '')
  png ??= await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer()
  mocks.from.mockImplementation(() => ({ download: mocks.download }))
  mocks.createServiceClient.mockResolvedValue({ storage: { from: mocks.from } })
  mocks.download.mockResolvedValue({ data: new Blob([new Uint8Array(png)], { type: 'image/png' }), error: null })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('fetchFeaturedImage', () => {
  it('reads a hero picture with the service client and never fetches its link', async () => {
    const result = await fetchFeaturedImage(HERO, 'A story')

    expect(mocks.from).toHaveBeenCalledWith('hero-images')
    expect(mocks.download).toHaveBeenCalledWith('run-1/hero.png', undefined, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(mocks.safeFetch).not.toHaveBeenCalled()
    expect(result.error).toBeUndefined()
    expect(result.image?.contentType).toBe('image/jpeg')
    expect(result.image?.filename).toBe('a-story.jpg')
    expect((await sharp(Buffer.from(result.image!.bytes)).metadata()).format).toBe('jpeg')
  })

  it('reads an A47 picture (first generated image) the same way', async () => {
    await fetchFeaturedImage(SLIDE, 'x')
    expect(mocks.from).toHaveBeenCalledWith('A47')
    expect(mocks.download).toHaveBeenCalledWith('Graphic/run-1/g.png', undefined, expect.anything())
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('returns the reason, not a silent null, when the stored picture cannot be read — and never falls back to the link', async () => {
    mocks.download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    const result = await fetchFeaturedImage(HERO, 'x')
    expect(result).toEqual({ image: null, error: 'the featured picture could not be read from storage' })
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('fetches any other link exactly as before (SSRF-safe fetch, no service read)', async () => {
    mocks.safeFetch.mockResolvedValue(imageResponse(png))
    const result = await fetchFeaturedImage(OTHER_BUCKET, 'x')
    expect(mocks.safeFetch).toHaveBeenCalledWith(OTHER_BUCKET, expect.anything())
    expect(mocks.download).not.toHaveBeenCalled()
    expect(result.image?.contentType).toBe('image/jpeg')
  })

  it('reports an HTTP failure of another link', async () => {
    mocks.safeFetch.mockResolvedValue(new Response(null, { status: 404 }))
    await expect(fetchFeaturedImage(OTHER_BUCKET, 'x')).resolves.toEqual({
      image: null,
      error: 'the featured picture download returned HTTP 404',
    })
  })

  it('refuses a stored object that is not a picture (a video, or bytes no picture reader can open)', async () => {
    mocks.download.mockResolvedValue({ data: new Blob([Buffer.from('mp4 bytes')], { type: 'video/mp4' }), error: null })
    await expect(fetchFeaturedImage(SLIDE, 'x')).resolves.toEqual({ image: null, error: 'the featured picture is not a picture' })

    mocks.download.mockResolvedValue({ data: new Blob([Buffer.from('mp4 bytes')], { type: 'application/octet-stream' }), error: null })
    await expect(fetchFeaturedImage(SLIDE, 'x')).resolves.toEqual({ image: null, error: 'the featured picture is not a picture' })
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('uses the plain fetch for a stored picture when ENG-588 is switched off', async () => {
    vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '0')
    mocks.safeFetch.mockResolvedValue(imageResponse(png))
    await fetchFeaturedImage(HERO, 'x')
    expect(mocks.safeFetch).toHaveBeenCalledWith(HERO, expect.anything())
    expect(mocks.download).not.toHaveBeenCalled()
  })
})

describe('rehostInBodyImages — Mission Control pictures', () => {
  it('reads an in-body hero picture with the service client, uploads its bytes and rewrites the src', async () => {
    const upload = vi.fn(async () => 'https://client.example/wp-content/uploads/body-1.jpg')
    const out = await rehostInBodyImages(`<figure><img src="${BODY_1}" /></figure>`, DOMAIN, upload)

    expect(mocks.download).toHaveBeenCalledWith('run-1/body-1.png', undefined, expect.anything())
    expect(mocks.safeFetch).not.toHaveBeenCalled()
    expect(upload).toHaveBeenCalledTimes(1)
    const [image] = upload.mock.calls[0] as unknown as [{ bytes: Uint8Array; contentType: string }]
    expect(image.contentType).toBe('image/jpeg')
    expect(image.bytes.byteLength).toBeGreaterThan(0)
    expect(out).toBe('<figure><img src="https://client.example/wp-content/uploads/body-1.jpg" /></figure>')
  })

  it('fails the publish (never leaves it hotlinked) when the picture cannot be read', async () => {
    mocks.download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    const upload = vi.fn(async () => 'https://client.example/up.jpg')

    const error = await rehostInBodyImages(`<img src="${BODY_1}" />`, DOMAIN, upload).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(InBodyPictureRehostError)
    expect((error as InBodyPictureRehostError).stage).toBe('read')
    expect((error as Error).message).toContain('article picture 1 of 1 could not be read')
    expect((error as Error).message).not.toContain('supabase')
    expect(upload).not.toHaveBeenCalled()
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('fails the publish when WordPress refuses the upload, or returns no link', async () => {
    const refused = await rehostInBodyImages(`<img src="${BODY_1}" />`, DOMAIN, async () => {
      throw new Error('media write blocked')
    }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(InBodyPictureRehostError)
    expect((refused as InBodyPictureRehostError).stage).toBe('upload')
    expect((refused as Error).message).toContain('media write blocked')

    const noLink = await rehostInBodyImages(`<img src="${BODY_1}" />`, DOMAIN, async () => null).catch((e: unknown) => e)
    expect(noLink).toBeInstanceOf(InBodyPictureRehostError)
    expect((noLink as InBodyPictureRehostError).stage).toBe('upload')
  })

  it('fails the publish when the rehost budget is spent before a Mission Control picture', async () => {
    const error = await rehostInBodyImages(`<img src="${BODY_1}" />`, DOMAIN, async () => 'https://x/y.jpg', Date.now() - 1)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(InBodyPictureRehostError)
    expect((error as InBodyPictureRehostError).stage).toBe('budget')
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it('still leaves any other own-storage image hotlinked on failure, as before', async () => {
    mocks.safeFetch.mockResolvedValue(new Response(null, { status: 404 }))
    const html = `<img src="${OTHER_BUCKET}" />`
    await expect(rehostInBodyImages(html, DOMAIN, vi.fn())).resolves.toBe(html)
    expect(mocks.download).not.toHaveBeenCalled()
  })
})

describe('publishToWordPress — what reaches the client site', () => {
  const BASE = {
    siteId: DOMAIN,
    username: 'editor',
    appPassword: 'app pass',
    title: 'Story',
    postStatus: 'draft' as const,
    idempotencyKey: 'co-1',
  }
  const BODY_2 = `${SUPABASE}/storage/v1/object/public/hero-images/run-1/body-2.png`
  const FEATURED = { bytes: new Uint8Array([9, 9, 9]), filename: 'story.jpg', contentType: 'image/jpeg', altText: 'Story' }

  type Call = { url: string; body: string; file: string | null }

  /**
   * A WordPress site. REST: no prior post; media uploads answer with a WordPress link unless
   * `refuseRest` says no for that file; the create succeeds unless `restCreateStatus` is set.
   * XML-RPC: off unless `xmlRpc`, then uploads and `wp.newPost` succeed.
   */
  function site(options: {
    refuseRest?: (file: string) => boolean
    restCreateStatus?: number
    xmlRpc?: boolean
    onSlugLookup?: () => void
    onRestUpload?: (file: string) => void
  } = {}) {
    const calls: Call[] = []
    let xmlRpcMediaId = 500
    mocks.safeFetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === 'string' ? init.body : ''
      const disposition = (init.headers as Record<string, string> | undefined)?.['Content-Disposition'] ?? ''
      const file = disposition.match(/filename="([^"]+)"/)?.[1] ?? body.match(/<name>name<\/name><value><string>([^<]+)</)?.[1] ?? null
      calls.push({ url, body, file })
      if (url.includes('/wp-json/wp/v2/posts?slug=')) {
        options.onSlugLookup?.()
        return json([])
      }
      if (url.endsWith('/wp-json/wp/v2/media')) {
        options.onRestUpload?.(file ?? '')
        if (options.refuseRest?.(file ?? '')) return json({ message: 'Sorry, you are not allowed to upload files.' }, 403)
        return json({ id: 70 + calls.length, source_url: `https://client.example/wp-content/uploads/rest-${file}` })
      }
      if (url.includes('/wp-json/wp/v2/media/')) return json({})
      if (url.endsWith('/wp-json/wp/v2/posts')) {
        return options.restCreateStatus
          ? new Response('<html>blocked</html>', { status: options.restCreateStatus })
          : json({ id: 9, link: 'https://client.example/story' })
      }
      if (url.endsWith('/xmlrpc.php')) {
        if (!options.xmlRpc) return new Response('<methodResponse><fault><value><string>XML-RPC services are disabled</string></value></fault></methodResponse>', { status: 200 })
        if (body.includes('wp.uploadFile')) {
          const id = xmlRpcMediaId++
          return new Response(`<methodResponse><params><param><value><struct><member><name>id</name><value><string>${id}</string></value></member><member><name>url</name><value><string>https://client.example/wp-content/uploads/xmlrpc-${file}</string></value></member></struct></value></param></params></methodResponse>`)
        }
        return new Response('<methodResponse><params><param><value><string>321</string></value></param></params></methodResponse>')
      }
      throw new Error(`unexpected fetch ${url}`)
    })
    return {
      calls,
      restUploads: () => calls.filter((c) => c.url.endsWith('/wp-json/wp/v2/media')).map((c) => c.file),
      xmlRpcUploads: () => calls.filter((c) => c.url.endsWith('/xmlrpc.php') && c.body.includes('wp.uploadFile')).map((c) => c.file),
      restPost: () => calls.find((c) => c.url.endsWith('/wp-json/wp/v2/posts')),
      xmlRpcPost: () => calls.find((c) => c.url.endsWith('/xmlrpc.php') && c.body.includes('wp.newPost')),
    }
  }

  it('sends a body with the WordPress copy of the picture: no stored link, no signed link', async () => {
    const wp = site()
    const result = await publishToWordPress({ ...BASE, contentMarkdown: `Intro.\n\n![](${SIGNED_BODY_1})\n\nMore.` })

    expect(result.wordpressPostId).toBe(9)
    const content = (JSON.parse(wp.restPost()!.body) as { content: string }).content
    expect(content).toContain('src="https://client.example/wp-content/uploads/rest-body-1.jpg"')
    expect(content).not.toContain('token=')
    expect(content).not.toContain('supabase.co')
    // The picture's bytes came from the service client, never from a fetch of its link.
    expect(mocks.download).toHaveBeenCalledWith('run-1/body-1.png', undefined, expect.anything())
    expect(wp.calls.some((c) => c.url.includes('supabase.co'))).toBe(false)
  })

  it('uploads NOTHING (not even the featured picture) when one of our in-body pictures cannot be read', async () => {
    mocks.download.mockImplementation(async (path: string) =>
      path.endsWith('body-2.png') ? { data: null, error: { message: 'Object not found' } } : { data: new Blob([new Uint8Array(png)], { type: 'image/png' }), error: null })
    const wp = site({ xmlRpc: true })

    await expect(publishToWordPress({ ...BASE, featuredImage: FEATURED, contentMarkdown: `![](${BODY_1})\n\n![](${BODY_2})` }))
      .rejects.toThrow('article picture 2 of 2 could not be read from our storage')

    // Read before anything reaches the site: no slug lookup, no media, no post, no XML-RPC.
    expect(wp.calls).toEqual([])
  })

  it('refuses a stored object that is not a picture, before anything uploads', async () => {
    mocks.download.mockResolvedValue({ data: new Blob([Buffer.from('not a picture')], { type: 'video/mp4' }), error: null })
    const wp = site()
    await expect(publishToWordPress({ ...BASE, featuredImage: FEATURED, contentMarkdown: `![](${BODY_1})` })).rejects.toThrow(/could not be read/)
    expect(wp.calls).toEqual([])
  })

  it('REST refuses in-body picture 2 after taking picture 1: XML-RPC reuses picture 1 and uploads each picture once', async () => {
    const wp = site({ refuseRest: (file) => file === 'body-2.jpg', xmlRpc: true })

    const result = await publishToWordPress({ ...BASE, featuredImage: FEATURED, contentMarkdown: `![](${BODY_1})\n\n![](${BODY_2})` })

    expect(result).toMatchObject({ mode: 'wordpress_xmlrpc', wordpressPostId: '321' })
    // REST: picture 1 taken, picture 2 refused, and it stopped there: the featured picture comes last.
    expect(wp.restUploads()).toEqual(['body-1.jpg', 'body-2.jpg'])
    // XML-RPC: only what REST did not take. Picture 1 is never uploaded twice.
    expect(wp.xmlRpcUploads()).toEqual(['body-2.jpg', 'story.jpg'])
    const post = wp.xmlRpcPost()!.body
    expect(post).toContain('rest-body-1.jpg')
    expect(post).toContain('xmlrpc-body-2.jpg')
    expect(post).not.toContain('supabase.co')
    // Our pictures were read once, before REST started; the fallback did not read them again.
    expect(mocks.download).toHaveBeenCalledTimes(2)
  })

  it('REST post create blocked after every upload: XML-RPC reuses all of them, featured picture included', async () => {
    const wp = site({ restCreateStatus: 403, xmlRpc: true })

    const result = await publishToWordPress({ ...BASE, featuredImage: FEATURED, contentMarkdown: `![](${BODY_1})` })

    expect(result.mode).toBe('wordpress_xmlrpc')
    expect(wp.restUploads()).toEqual(['body-1.jpg', 'story.jpg'])
    expect(wp.xmlRpcUploads()).toEqual([])
    const post = wp.xmlRpcPost()!.body
    expect(post).toContain('rest-body-1.jpg')
    expect(post).toMatch(/<name>post_thumbnail<\/name><value><int>\d+<\/int>/)
    expect(String(result.featuredMediaId)).toBe(post.match(/<name>post_thumbnail<\/name><value><int>(\d+)<\/int>/)![1])
  })

  it('falls back to XML-RPC when the site refuses the REST upload, and creates no post when that fails too', async () => {
    const wp = site({ refuseRest: () => true })

    await expect(publishToWordPress({ ...BASE, contentMarkdown: `![](${BODY_1})` })).rejects.toThrow(/did not accept article picture 1 of 1/)

    expect(wp.restPost()).toBeUndefined()
    expect(wp.xmlRpcPost()).toBeUndefined()
  })

  describe('upload budget', () => {
    const realNow = Date.now
    let clock = 0
    beforeEach(() => {
      clock = realNow()
      vi.spyOn(Date, 'now').mockImplementation(() => clock)
    })
    afterEach(() => {
      vi.mocked(Date.now).mockRestore()
    })

    it('starts after our reads and the slug lookup, so a slow site still gets the in-body pictures in', async () => {
      // The old budget started before the slug lookup: 115 s of lookup left the pictures 5 s.
      const wp = site({ onSlugLookup: () => { clock += 115_000 } })

      const result = await publishToWordPress({ ...BASE, featuredImage: FEATURED, contentMarkdown: `![](${BODY_1})` })

      expect(result.wordpressPostId).toBe(9)
      expect(wp.restUploads()).toEqual(['body-1.jpg', 'story.jpg'])
    })

    it('bounds the featured upload too: once the in-body pictures spend it, the post goes out without the featured picture and says so', async () => {
      const wp = site({ onRestUpload: (file) => { if (file === 'body-1.jpg') clock += 115_000 } })

      const result = await publishToWordPress({ ...BASE, featuredImage: FEATURED, contentMarkdown: `![](${BODY_1})` })

      expect(result.wordpressPostId).toBe(9)
      expect(wp.restUploads()).toEqual(['body-1.jpg'])
      expect(result.mediaUploadError).toBe('Ran out of time uploading the featured picture.')
      expect(result.featuredMediaId).toBeNull()
    })

    it('fails with no post, and no featured picture left behind, when the budget runs out before an in-body picture', async () => {
      const wp = site({ onRestUpload: (file) => { if (file === 'body-1.jpg') clock += 115_000 }, xmlRpc: true })

      await expect(publishToWordPress({ ...BASE, featuredImage: FEATURED, contentMarkdown: `![](${BODY_1})\n\n![](${BODY_2})` }))
        .rejects.toThrow(/ran out of time copying article picture 2 of 2/)

      expect(wp.restUploads()).toEqual(['body-1.jpg'])
      expect(wp.xmlRpcUploads()).toEqual([])
      expect(wp.restPost()).toBeUndefined()
      expect(wp.xmlRpcPost()).toBeUndefined()
    })
  })
})

/** ENG-588 (1a) — Mission Control pictures in `A47` / `hero-images` go out signed, and come back stored. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MC_IMAGE_SIGNING_FAILS_OPEN, SIGNING_TIMEOUT_MS, durableDisplayLinks, signDisplayLinks } from '../sign-display-links'

const ORIGIN = 'https://proj.supabase.co'
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJBNDcvYSJ9.sig_N-1'
const pub = (bucket: string, path: string) => `${ORIGIN}/storage/v1/object/public/${bucket}/${path}`
const sig = (bucket: string, path: string, token = TOKEN) => `${ORIGIN}/storage/v1/object/sign/${bucket}/${path}?token=${token}`

const RUN = 'run-1'
const OTHER = 'run-9'
const slide1 = `CarouselVariants/${RUN}/v-1/slide-1.png`
const slide2 = `Graphic/${RUN}/html-slide-2-17.png`
const hero = `${RUN}/hero-v1.png`
const scope = { runIds: [RUN, null, undefined] }

function fake(options: { error?: string; missing?: string[]; hang?: boolean } = {}) {
  const calls: Array<{ bucket: string; paths: string[]; ttl: number }> = []
  const from = vi.fn((bucket: string) => ({
    createSignedUrls: async (paths: string[], ttl: number) => {
      calls.push({ bucket, paths, ttl })
      if (options.hang) return new Promise(() => {})
      if (options.error) return { data: null, error: { message: options.error } }
      return {
        data: paths.map((path) => options.missing?.includes(path)
          ? { path, signedUrl: null, error: 'Object not found' }
          : { path, signedUrl: sig(bucket, path), error: null }),
        error: null,
      }
    },
  }))
  return { client: { storage: { from } } as never, from, calls }
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('signDisplayLinks', () => {
  it('signs picture fields and the article body, one storage call per bucket, for an hour', async () => {
    const f = fake()
    const body = `Intro.\n\n![Hero](${pub('hero-images', hero)})\n\nMore.`
    const input = {
      generatedImageUrls: [pub('A47', slide1), pub('A47', slide2)],
      heroImage: { status: 'completed', image_url: pub('hero-images', hero), source_url: 'https://news.example/a.jpg' },
      renderVariants: [{ imageUrls: [pub('A47', slide1), '', pub('A47', slide2)], renderMetadata: { layout_metrics: [{ backgroundUrl: pub('A47', slide2) }] } }],
      carouselCopy: { caption: 'Gold is up.', slides: [{ content: { headline: 'Gold', image_url: pub('A47', slide1) } }] },
      content: { content: { body } },
      count: 2,
      nothing: null,
    }
    const out = await signDisplayLinks(f.client, input, { ...scope, articleField: 'content' })

    expect(out.generatedImageUrls).toEqual([sig('A47', slide1), sig('A47', slide2)])
    expect(out.heroImage).toEqual({ status: 'completed', image_url: sig('hero-images', hero), source_url: 'https://news.example/a.jpg' })
    expect(out.renderVariants[0].imageUrls).toEqual([sig('A47', slide1), '', sig('A47', slide2)])
    expect(out.renderVariants[0].renderMetadata.layout_metrics[0].backgroundUrl).toBe(sig('A47', slide2))
    expect(out.carouselCopy.slides[0].content.image_url).toBe(sig('A47', slide1))
    expect(out.carouselCopy.caption).toBe('Gold is up.')
    expect(out.content.content.body).toBe(`Intro.\n\n![Hero](${sig('hero-images', hero)})\n\nMore.`)
    expect(out.count).toBe(2)
    expect(out.nothing).toBeNull()
    expect(JSON.stringify(out)).not.toMatch(/object\/public\/(A47|hero-images)\//)

    expect(f.calls.map((c) => c.bucket).sort()).toEqual(['A47', 'hero-images'])
    expect(f.calls.find((c) => c.bucket === 'A47')).toEqual({ bucket: 'A47', paths: [slide1, slide2], ttl: 3600 })
    // The stored value is never touched.
    expect(input.generatedImageUrls[0]).toBe(pub('A47', slide1))
    expect(input.content.content.body).toBe(body)
  })

  it('never reads free text: a link in a rejection reason, a caption, feedback or the composer text stays as stored', async () => {
    const f = fake()
    const link = pub('A47', slide1)
    const input = {
      rejectionReason: `see ${link}`,
      defaultText: `Post this ${link}`,
      carouselCopy: { caption: link, slides: [{ content: { body: `slide copy ${link}` } }] },
      versions: [{ changed: link, imageUrls: [link] }],
    }
    const out = await signDisplayLinks(f.client, input, { ...scope, articleField: 'content' })
    expect(out.rejectionReason).toBe(input.rejectionReason)
    expect(out.defaultText).toBe(input.defaultText)
    expect(out.carouselCopy).toEqual(input.carouselCopy)
    expect(out.versions[0].changed).toBe(link)
    expect(out.versions[0].imageUrls).toEqual([sig('A47', slide1)])
  })

  it("signs only this piece's own runs: another run's picture stays as stored, even in a picture field or the body", async () => {
    const f = fake()
    const foreign = pub('A47', `CarouselVariants/${OTHER}/v-1/slide-1.png`)
    const foreignHero = pub('hero-images', `${OTHER}/hero-v1.png`)
    const input = {
      thumbnailUrl: foreign,
      heroImage: { image_url: foreignHero },
      content: { body: `![](${foreignHero}) and ![](${pub('hero-images', hero)})` },
      loose: pub('A47', 'presenters/portrait.png'),
    }
    const out = await signDisplayLinks(f.client, input, { ...scope, articleField: 'content' })
    expect(out.thumbnailUrl).toBe(foreign)
    expect(out.heroImage.image_url).toBe(foreignHero)
    expect(out.content.body).toBe(`![](${foreignHero}) and ![](${sig('hero-images', hero)})`)
    expect(f.calls.flatMap((c) => c.paths)).toEqual([hero])
  })

  it('leaves other hosts, other buckets, signed, queried and odd-named links alone, with no storage call', async () => {
    const f = fake()
    const input = { imageUrls: [
      `https://other.supabase.co/storage/v1/object/public/A47/${slide1}`,
      pub('ai_videos', `${RUN}/reel.mp4`),
      pub('ai-generated-images', `${RUN}/pic.png`),
      sig('A47', slide1),
      `${pub('A47', slide1)}?width=200`,
      pub('A47', `CarouselVariants/${RUN}/binary-data%20(1).jpeg`),
      pub('A47', `CarouselVariants/${RUN}/../escape.png`),
      'https://cdn.example/slide.png',
    ] }
    expect(await signDisplayLinks(f.client, input, scope)).toEqual(input)
    expect(f.from).not.toHaveBeenCalled()
  })

  it('makes no call and changes nothing when switched off, with no runs, or with no project URL', async () => {
    const f = fake()
    const input = { url: pub('A47', slide1) }
    vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '0')
    expect(await signDisplayLinks(f.client, input, scope)).toBe(input)
    vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '')
    expect(await signDisplayLinks(f.client, input, { runIds: [null] })).toBe(input)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
    expect(await signDisplayLinks(f.client, input, scope)).toBe(input)
    expect(f.from).not.toHaveBeenCalled()
  })

  it('falls back to the stored link when signing fails (fail-open until step 5), logging counts only', async () => {
    expect(MC_IMAGE_SIGNING_FAILS_OPEN).toBe(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = `CarouselVariants/${RUN}/v-1/a.png`
    const b = `CarouselVariants/${RUN}/v-1/b.png`
    const input = { imageUrls: [pub('A47', a), pub('A47', b)] }

    expect(await signDisplayLinks(fake({ error: 'storage down' }).client, input, scope)).toEqual(input)
    expect((await signDisplayLinks(fake({ missing: [b] }).client, input, scope)).imageUrls).toEqual([sig('A47', a), pub('A47', b)])

    expect(warn).toHaveBeenCalledWith('[sign-display-links] links left unsigned', { unsigned: 1, failsOpen: true })
    const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls])
    expect(logged).not.toContain('a.png')
    expect(logged).not.toContain('token=')
  })

  it('gives up after 3 s and keeps the stored links, so a slow storage API cannot stall a poll', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const input = { thumbnailUrl: pub('A47', slide1) }
    const pending = signDisplayLinks(fake({ hang: true }).client, input, scope)
    await vi.advanceTimersByTimeAsync(SIGNING_TIMEOUT_MS)
    expect(await pending).toEqual(input)
  })
})

describe('durableDisplayLinks — what a save path, a copy or an export carries', () => {
  it('turns signed links back into the stored public pointer, byte for byte', async () => {
    const stored = `Lead.\n\n![](${pub('hero-images', hero)})\n\nTail with ${pub('A47', slide2)}.`
    const signed = await signDisplayLinks(fake().client, { content: { body: stored } }, { ...scope, articleField: 'content' })
    expect(signed.content.body).not.toBe(stored)
    expect(durableDisplayLinks(signed.content.body)).toBe(stored)
  })

  it('keeps whatever follows a link: , ; * & and a second link', () => {
    const a = pub('A47', slide1)
    const b = pub('hero-images', hero)
    for (const tail of [',', ';', '*', '&', '.', '\\', ')']) {
      expect(durableDisplayLinks(`${sig('A47', slide1)}${tail} next`)).toBe(`${a}${tail} next`)
    }
    expect(durableDisplayLinks(`${sig('A47', slide1)},${sig('hero-images', hero)}`)).toBe(`${a},${b}`)
    expect(durableDisplayLinks(`**${sig('A47', slide1)}**`)).toBe(`**${a}**`)
    expect(durableDisplayLinks(`${sig('A47', slide1)}&download=slide.png then`)).toBe(`${a} then`)
  })

  it('restores whole-string links in nested values, and leaves other buckets, hosts and public links', () => {
    const value = {
      urls: [sig('hero-images', 'r/hero-v1.png')],
      untouched: [
        sig('ai-generated-images', 'u/pic.png'),
        `https://other.supabase.co/storage/v1/object/sign/A47/x.png?token=${TOKEN}`,
        pub('A47', 'x.png'),
        'plain text',
      ],
    }
    expect(durableDisplayLinks(value)).toEqual({ urls: [pub('hero-images', 'r/hero-v1.png')], untouched: value.untouched })
  })

  it('keeps a parsed `__proto__` key as plain data: the copy keeps a normal prototype', async () => {
    const body = JSON.parse(`{"__proto__":{"polluted":"${sig('A47', slide1)}"},"note":"${sig('A47', slide1)}"}`) as Record<string, unknown>
    const out = durableDisplayLinks(body)
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect((out as { polluted?: unknown }).polluted).toBeUndefined()
    expect(Object.keys(out)).toEqual(['__proto__', 'note'])
    expect(JSON.parse(JSON.stringify(out))).toEqual(JSON.parse(`{"__proto__":{"polluted":"${pub('A47', slide1)}"},"note":"${pub('A47', slide1)}"}`))
    const signed = await signDisplayLinks(fake().client, JSON.parse(`{"__proto__":{"imageUrl":"${pub('A47', slide1)}"}}`), scope)
    expect(Object.getPrototypeOf(signed)).toBe(Object.prototype)
    expect(Object.keys(signed)).toEqual(['__proto__'])
  })
})

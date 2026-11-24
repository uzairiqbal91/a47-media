/**
 * ENG-588 step 4 — guard rails for Mission Control's stored pictures (the `A47` and `hero-images`
 * buckets), before and after they go private (step 5).
 *
 * Three static checks over `src/**`, in the style of `external-review-only-inventory.test.ts`.
 * They read source text only: no network, no clock, no database, so they cannot be flaky. A runtime
 * "no public link in any response" test would need every route mocked end to end and would only
 * cover the routes someone remembered to list; the behaviour of each signer and stripper is already
 * proven by its own tests (`sign-display-links.test.ts`, the feed / detail / image-status route
 * tests, `stored-picture-fetch.test.ts`, the route tests changed in this step). These checks make
 * a NEW or refactored path fail here until someone looks at it:
 *
 *  1. Server fetches: no raw fetch is handed a stored picture column directly, and every server file
 *     that both fetches and touches stored pictures is classified (reads through
 *     `stored-picture-fetch` / a signed vendor link, or fetches something else).
 *  2. Responses: every route or page that reads a stored picture column signs it
 *     (`signDisplayLinks`) or is classified as not returning it; the known signing surfaces keep
 *     their signer.
 *  3. Saves: every request boundary known to receive signed links keeps its stripper
 *     (`durableDisplayLinks` / `studioDurableValue` / `studioDurablePointer`).
 *
 * The runtime twin is the `[safe-fetch] Mission Control picture fetched by its public link` warning
 * in `src/lib/net/safe-fetch.ts`: grep the logs for it before the flip.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '../..')
const SRC = path.join(ROOT, 'src')

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue
      sourceFiles(full, out)
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name)) {
      out.push(full)
    }
  }
  return out
}

const FILES = sourceFiles(SRC).map((full) => ({
  file: path.relative(ROOT, full).split(path.sep).join('/'),
  text: readFileSync(full, 'utf8'),
}))
const isClient = (text: string) => /^\s*['"]use client['"]/.test(text)
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

/** A server-side fetch primitive: plain `fetch(`, the SSRF-safe `safeFetch(`, or the image downloader. */
const RAW_FETCH = /(?:\b(?:downloadImageAsBase64|safeFetch|fetchWithTimeout)|(?<![.\w])fetch)\(/
/** Names that only ever hold stored Mission Control picture links. */
const STORED_FIELD = '(?:generated_image_urls|generatedImageUrls|hero_image|heroImage|heroImageUrl|backgroundUrl|painted_url|paintedUrl)'
/** A file that touches stored pictures: one of those names, or the bucket named as a literal. */
const STORED_MARKER = new RegExp(`\\b${STORED_FIELD}\\b|['"\`](?:A47|hero-images)['"\`/]`)
/** A raw fetch whose URL argument is read straight off a stored picture field. */
const DIRECT_STORED_FETCH = new RegExp(`(?:\\b(?:downloadImageAsBase64|safeFetch|fetchWithTimeout)|(?<![.\\w])fetch)\\(\\s*[^,)]*\\b${STORED_FIELD}\\b`)

/**
 * Every server file that both fetches and touches stored pictures, and why its fetches are safe
 * once the buckets are private. Add a new file here only after checking each fetch in it.
 */
const SERVER_FETCH_INVENTORY: Record<string, string> = {
  // Read stored pictures through the service client (stored-picture-fetch) or a signed vendor link.
  'src/app/api/media/download/route.ts': 'authorizes the run, then 302s to a 2-minute signed link (createSignedUrl)',
  'src/lib/ai/generate-graphic-image.ts': 'stored references through stored-picture-fetch',
  'src/lib/ai/seedream-targeted-edit.ts': 'the source slide goes to Seedream as a signed link (studioUrlForVendorFetch)',
  'src/lib/clip-reel/video-carousel.ts': 'slides through stored-picture-fetch',
  'src/lib/content/export-editable-carousel-pptx.ts': 'slides and layers through fetchStoredPicture',
  'src/lib/content/render-ai-reference-carousel.ts': 'deck anchor and references through stored-picture-fetch; vendors get signed links',
  'src/lib/content/render-html-carousel.ts': 'stored backgrounds through stored-picture-fetch; candidate photos are web links',
  'src/lib/agent/read-image-url.ts': 'a pasted MC picture through downloadMcImage after viewerMayReadMcImage; safeFetch only for web images',
  'src/lib/social/image-utils.ts': 'downloadImageBuffer reads our objects with the service client first',
  'src/lib/social/wordpress/featured-image.ts': 'featured picture through downloadMcImage; safeFetch only for other hosts',
  'src/lib/social/wordpress/wordpress-client.ts': 'in-body pictures through downloadMcImage before WordPress is contacted',
  'src/lib/storage/stored-picture-fetch.ts': 'the helper itself: service read, plain fetch only for other hosts',
  'src/lib/net/safe-fetch.ts': 'the fetch primitive itself (warns on a public MC link)',
  // Fetch something else: the stored pictures in these files are read another way.
  'src/app/api/linkedin/post-image/route.ts': 'fetches only the LinkedIn API; picture bytes come from downloadImageBuffer',
  'src/app/api/linkedin/post-multi-image/route.ts': 'fetches only the LinkedIn API; picture bytes come from downloadImageBuffer',
  'src/app/api/x/post/route.ts': 'fetches only the X API; picture bytes come from a service-client storage download',
  'src/lib/agent/agent-tools.ts': 'fetches the video worker with ids only, never a picture link',
  'src/lib/content/edit-seedream-carousel-variant.ts': "fetches Seedream's result link (the vendor's host), not a stored picture",
  'src/lib/content/render-graphic.ts': 'fetches the brand mark (brand kit bucket), not a stored MC picture',
  'src/lib/mcp/post-it-policy.ts': 'the reachability probe uses safeFetch; heroImage is read off the row, and a stored picture is re-signed before that probe',
}

/** Route handlers and pages that read a stored picture column but do not return it to the browser. */
const RESPONSE_INVENTORY: Record<string, string> = {
  'src/app/api/content-feed/[id]/video-carousel/route.ts': 'returns reel thumbnails (ai_videos, signed by signAiVideoUrls), not the slides',
  'src/app/api/content-feed/[id]/publish/route.ts': 'publish gate: returns status only',
  'src/app/api/content-feed/[id]/review/route.ts': 'returns the review fields only',
  'src/app/api/x/post/route.ts': 'publishes to X; returns the post result',
  'src/app/api/linkedin/post-image/route.ts': 'publishes to LinkedIn; returns the post result',
  'src/app/api/linkedin/post-multi-image/route.ts': 'publishes to LinkedIn; returns the post result',
}

/** Where stored pictures are handed to the browser: each must keep its signer. */
const SIGNING_SURFACES = [
  'src/app/api/content-feed/route.ts',
  'src/app/api/content-feed/image-status/route.ts',
  'src/app/api/content-feed/[id]/detail/route.ts',
  'src/app/api/content-feed/[id]/regenerate-slide/route.ts',
  'src/app/api/content-feed/[id]/render-carousel/route.ts',
  'src/app/api/content-feed/[id]/render-variants/[variantId]/seedream-canva/route.ts',
  'src/app/dashboard/history/[id]/page.tsx',
  'src/lib/workspace/client-calendar.ts',
]

/** Lists that can show a video carousel, whose slides sit in its carousel's run: they sign that run too. */
const VIDEO_CAROUSEL_LISTS = [
  'src/app/api/content-feed/route.ts',
  'src/app/api/content-feed/image-status/route.ts',
  'src/lib/workspace/client-calendar.ts',
]

/**
 * Request boundaries that can receive a signed link from a screen that showed one, and their stripper.
 * (The article editor's selection-rewrite route is pinned by its own route test, which also forbids
 * any other file from naming its path.)
 */
const SAVE_BOUNDARIES: Record<string, RegExp> = {
  'src/app/api/content-feed/[id]/edit-text/route.ts': /durableDisplayLinks\(payload\.body/,
  'src/app/api/content-feed/[id]/caption/route.ts': /durableDisplayLinks\(await req\.json\(\)/,
  'src/app/api/content-feed/[id]/review/route.ts': /durableDisplayLinks\(await req\.json\(\)\)/,
  'src/app/api/social/caption/rewrite/route.ts': /durableDisplayLinks\(body\.caption\)/,
  'src/app/api/social/post/route.ts': /durableDisplayLinks\(payload\)/,
  'src/app/api/x/post/route.ts': /durableDisplayLinks\(await req\.json\(\)\)/,
  'src/app/api/agent/[workspaceId]/chat/route.ts': /durableDisplayLinks\(await request\.json\(\)/,
  'src/app/api/agent/[workspaceId]/tasks/[taskId]/input/route.ts': /durableDisplayLinks\(await request\.json\(\)/,
  'src/app/api/brand-kit/route.ts': /durableDisplayLinks\(await request\.json\(\)\)/,
  'src/app/api/w/[workspaceId]/brand-kit/route.ts': /durableDisplayLinks\(await request\.json\(\)\)/,
  'src/app/api/v1/ai-videos/route.ts': /studioDurableValue\(providerOpts\)/,
  'src/app/api/v1/ai-images/route.ts': /refUrls\.map\(studioDurablePointer\)/,
  'src/lib/power-studio/graph-state.ts': /state: studioDurableValue\(parsed\.data\)/,
  'src/lib/ai/persist-seedream-ai-image-edit.ts': /studioDurablePointer\(sourceImageUrl\)/,
  'src/lib/social/wordpress/wordpress-client.ts': /durableDisplayLinks\(sanitized\.contentMarkdown\)/,
}

describe('ENG-588 guard: server fetches of stored pictures', () => {
  it('the direct-fetch pattern catches what it is meant to (self-check)', () => {
    expect(DIRECT_STORED_FETCH.test('const r = await fetch(row.hero_image)')).toBe(true)
    expect(DIRECT_STORED_FETCH.test('await downloadImageAsBase64(output.generated_image_urls[0])')).toBe(true)
    expect(DIRECT_STORED_FETCH.test('await safeFetch(slide.backgroundUrl, { signal })')).toBe(true)
    expect(DIRECT_STORED_FETCH.test('await downloadStoredImageAsBase64(row.hero_image)')).toBe(false)
    expect(DIRECT_STORED_FETCH.test('await fetchStoredPicture(slide.backgroundUrl, init, fetch)')).toBe(false)
    expect(DIRECT_STORED_FETCH.test('await fetch(candidate.imageUrl)')).toBe(false)
  })

  it('no server file hands a stored picture field straight to a raw fetch', () => {
    const offenders = FILES
      .filter(({ text }) => !isClient(text))
      .flatMap(({ file, text }) => text.split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => DIRECT_STORED_FETCH.test(line))
        .map(({ index }) => `${file}:${index + 1}`))
    // Read it with downloadStoredImageAsBase64 / fetchStoredPicture / downloadMcImage
    // (src/lib/storage/stored-picture-fetch.ts), or hand a vendor studioUrlForVendorFetch(url).
    expect(offenders).toEqual([])
  })

  it('every server file that fetches and touches stored pictures is classified', () => {
    const found = FILES
      .filter(({ text }) => !isClient(text) && RAW_FETCH.test(text) && STORED_MARKER.test(text))
      .map(({ file }) => file)
      .sort()
    const unclassified = found.filter((file) => !(file in SERVER_FETCH_INVENTORY))
    // A new file here: check each fetch in it, then add it to SERVER_FETCH_INVENTORY with the reason.
    expect(unclassified).toEqual([])
    const stale = Object.keys(SERVER_FETCH_INVENTORY).filter((file) => !found.includes(file))
    // A classified file no longer matches (moved, renamed or cleaned up): drop its entry.
    expect(stale).toEqual([])
  })
})

describe('ENG-588 guard: a picture link pasted into chat', () => {
  it('read_image_url reads a Mission Control picture privately, for a person who may see it', () => {
    const reader = read('src/lib/agent/read-image-url.ts')
    expect(reader).toMatch(/viewerMayReadMcImage\(/)
    expect(reader).toMatch(/downloadMcImage\(/)
    expect(read('src/lib/agent/agent-tools.ts')).toMatch(/rehostExternalImage\(serviceClient, fetchUrl, scoped\.workspaceId, \{[^}]*actorUserId: scoped\.actorUserId/)
  })
})

describe('ENG-588 guard: responses carry signed links, never stored public ones', () => {
  it('the known signing surfaces still sign', () => {
    const unsigned = SIGNING_SURFACES.filter((file) => !/\bsignDisplayLinks\(/.test(read(file)))
    expect(unsigned).toEqual([])
  })

  it("lists that can show a video carousel also sign its carousel's run", () => {
    const missing = VIDEO_CAROUSEL_LISTS.filter((file) => !/\bvideoCarouselSourceRunIds\(/.test(read(file)))
    expect(missing).toEqual([])
  })

  it('the download route redirects to a signed link and never to the stored public one', () => {
    const text = read('src/app/api/media/download/route.ts')
    expect(text).toMatch(/viewerMayReadMcImage\(/)
    expect(text).toMatch(/\.createSignedUrl\(/)
    expect(text).not.toMatch(/\.getPublicUrl\(/)
  })

  it('every route or page that reads a stored picture column signs it or is classified', () => {
    const found = FILES
      .filter(({ file, text }) => /^src\/app\/.*\/(route\.ts|page\.tsx)$/.test(file) && !isClient(text)
        && /\b(?:generated_image_urls|hero_image)\b/.test(text))
      .map(({ file, text }) => ({ file, signs: /\bsignDisplayLinks\(/.test(text) }))
    const unclassified = found.filter(({ file, signs }) => !signs && !(file in RESPONSE_INVENTORY)).map(({ file }) => file)
    // A new route returning stored pictures: sign them with signDisplayLinks after the access check,
    // or add the route to RESPONSE_INVENTORY with why it never returns them.
    expect(unclassified).toEqual([])
    const stale = Object.keys(RESPONSE_INVENTORY).filter((file) => !found.some((entry) => entry.file === file && !entry.signs))
    expect(stale).toEqual([])
  })
})

describe('ENG-588 guard: saves strip signed links', () => {
  it('every known save boundary keeps its stripper', () => {
    const missing = Object.entries(SAVE_BOUNDARIES)
      .filter(([file, pattern]) => !pattern.test(read(file)))
      .map(([file]) => file)
    expect(missing).toEqual([])
  })
})

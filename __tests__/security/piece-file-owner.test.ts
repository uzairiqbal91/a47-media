/**
 * ENG-2375 — LinkedIn and X posting, the slideshow and the video stitch read a piece's stored pictures and clips
 * with the service key, and the rows that name them are the maker's to edit. Each reads only the piece's own.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foreignPieceFiles, pieceFileRunOf, scenesAreOwn } from '@/lib/storage/piece-file-owner'
import { articlePictureUrls } from '@/lib/social/wordpress/wordpress-client'
import { piecePictureDenial } from '@/lib/social/piece-picture-denial'

const ME = '55555555-5555-4555-8555-555555555555'
const OTHER = '44444444-4444-4444-8444-444444444444'
const STAFF = '33333333-3333-4333-8333-333333333333'
const WS = '11111111-1111-4111-8111-111111111111'
const PIECE = 'aaaaaaaa-0000-4000-8000-000000000001'
const RUN = 'bbbbbbbb-0000-4000-8000-000000000001'
const MY_OTHER_RUN = 'bbbbbbbb-0000-4000-8000-000000000002'
const WS_RUN = 'bbbbbbbb-0000-4000-8000-000000000003'
const THEIR_RUN = 'bbbbbbbb-0000-4000-8000-000000000004'
const GEN = 'cccccccc-0000-4000-8000-000000000001'
const THEIR_GEN = 'cccccccc-0000-4000-8000-000000000002'
const BASE = 'https://proj.supabase.co'
const pub = (bucket: string, object: string) => `${BASE}/storage/v1/object/public/${bucket}/${object}`

const TABLES: Record<string, Array<Record<string, unknown>>> = {
  runs: [
    { id: RUN, publisher_id: ME, client_workspace_id: null },
    { id: MY_OTHER_RUN, publisher_id: ME, client_workspace_id: null },
    { id: WS_RUN, publisher_id: STAFF, client_workspace_id: WS },
    { id: THEIR_RUN, publisher_id: OTHER, client_workspace_id: 'another' },
  ],
  ai_video_generations: [
    { id: GEN, publisher_id: STAFF, client_workspace_id: WS, source: 'agent-video' },
    { id: THEIR_GEN, publisher_id: OTHER, client_workspace_id: 'another', source: 'agent-video' },
  ],
}
let failTable = ''
const reads: string[] = []
const client = {
  from: (table: string) => {
    reads.push(table)
    const filters: Array<(row: Record<string, unknown>) => boolean> = []
    const result = () => (failTable === table
      ? { data: null, error: { message: 'connection reset' } }
      : { data: TABLES[table]!.filter((row) => filters.every((keep) => keep(row))), error: null })
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push((row) => row[k] === v); return q },
      in: (k: string, v: unknown[]) => { filters.push((row) => v.includes(row[k])); return q },
      maybeSingle: async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error } },
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    }
    return q
  },
} as never

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  failTable = ''
  reads.length = 0
})
afterEach(() => vi.unstubAllEnvs())

const piece = { outputId: PIECE, runId: RUN, makerId: ME, workspaceId: null as string | null }

describe('the run a picture was made for', () => {
  it.each([
    ['A47', `CarouselVariants/${RUN}/v/slide-1.png`, RUN],
    ['A47', `Graphic/${RUN}/html-slide-1-2.png`, RUN],
    ['A47', `Graphic/${RUN}/video-stills/still-720.jpg`, RUN],
    ['A47', `GraphicEdits/${RUN}/slide-1-2.png`, RUN],
    ['A47', `Graphic/${RUN}-news_carousel_1_a2_3_.png`, RUN],
    ['hero-images', `${RUN}/hero.png`, RUN],
    ['A47', `Graphic/${RUN}`, null],
    ['A47', `GraphicEdits/${RUN}-x.png`, null],
    ['A47', `Presenters/${RUN}/p.png`, null],
    ['A47', 'logo.png', null],
    ['hero-images', 'hero.png', null],
    ['oauth_tokens', `${RUN}/x/token.json`, null],
  ])('%s/%s', (bucket, object, run) => {
    expect(pieceFileRunOf(bucket, object)).toBe(run)
  })
})

/** [name, link, the piece may use it]. */
const LINKS: Array<[string, string, boolean]> = [
  ['its own slide', pub('A47', `CarouselVariants/${RUN}/v/1.png`), true],
  ['its own flat graphic', pub('A47', `Graphic/${RUN}-post_1.png`), true],
  ['its own edited graphic', pub('A47', `GraphicEdits/${RUN}/1.png`), true],
  ['its own hero, with a cache buster', `${pub('hero-images', `${RUN}/h.png`)}?v=2`, true],
  ['a picture of another run by its maker', pub('A47', `Graphic/${MY_OTHER_RUN}/1.png`), true],
  ['its maker\'s own Studio picture', pub('ai-generated-images', `${ME}/a.png`), true],
  ['a web photo', 'https://photos.example/a.jpg', true],
  ['somebody else\'s slide', pub('A47', `CarouselVariants/${THEIR_RUN}/v/1.png`), false],
  ['somebody else\'s flat graphic', pub('A47', `Graphic/${THEIR_RUN}-post_1.png`), false],
  ['somebody else\'s edited graphic', pub('A47', `GraphicEdits/${THEIR_RUN}/1.png`), false],
  ['somebody else\'s hero, signed', `${BASE}/storage/v1/object/sign/hero-images/${THEIR_RUN}/h.png?token=a.b.c`, false],
  ['a link saved without storage/v1', `${BASE}/object/public/A47/Graphic/${THEIR_RUN}/1.png`, false],
  ['a run that does not exist', pub('A47', 'Graphic/bbbbbbbb-0000-4000-8000-00000000dead/1.png'), false],
  ['a folder that is no run', pub('A47', 'Graphic/run-1/1.png'), false],
  ['a picture in no run\'s folder', pub('A47', 'Presenters/p.png'), false],
  ['a path that climbs to another run', pub('A47', `Graphic/${RUN}/../${THEIR_RUN}/1.png`), false],
  ['the same, encoded', pub('A47', `Graphic/${RUN}/%2e%2e/${THEIR_RUN}/1.png`), false],
  ['the same, encoded twice', pub('A47', `Graphic/${RUN}/%252e%252e/${THEIR_RUN}/1.png`), false],
  ['a climb in a scheme that keeps it', `foo://h/storage/v1/object/public/A47/Graphic/${RUN}/..\\..\\..\\oauth_tokens/${OTHER}/x.png`, false],
  ['somebody else\'s Studio picture', pub('ai-generated-images', `${OTHER}/a.png`), false],
]

describe('a piece\'s pictures', () => {
  it.each(LINKS)('%s', async (_name, url, own) => {
    expect(await foreignPieceFiles(client, piece, [url])).toEqual(own ? [] : [url])
  })
  it('a picture of the piece\'s workspace, and only of that workspace', async () => {
    const url = pub('A47', `CarouselVariants/${WS_RUN}/v/1.png`)
    expect(await foreignPieceFiles(client, { ...piece, workspaceId: WS }, [url])).toEqual([])
    expect(await foreignPieceFiles(client, piece, [url])).toEqual([url])
    expect(await foreignPieceFiles(client, { ...piece, workspaceId: 'someone' }, [url])).toEqual([url])
  })
  it('a piece with no maker and no workspace owns nothing but its own run', async () => {
    const nobody = { outputId: PIECE, runId: RUN, makerId: null, workspaceId: null }
    const orphan = pub('A47', `Graphic/${MY_OTHER_RUN}/1.png`)
    expect(await foreignPieceFiles(client, nobody, [pub('A47', `Graphic/${RUN}/1.png`), orphan])).toEqual([orphan])
  })
  it('names only the foreign ones, and asks the database only when a link is of another run', async () => {
    const own = pub('A47', `Graphic/${RUN}/1.png`)
    expect(await foreignPieceFiles(client, piece, [own, 'https://x.example/a.png'])).toEqual([])
    expect(reads).toEqual([])
    const theirs = pub('A47', `Graphic/${THEIR_RUN}/1.png`)
    expect(await foreignPieceFiles(client, piece, [own, theirs, own])).toEqual([theirs])
  })
  it('a lookup that failed is unknown, never clear', async () => {
    failTable = 'runs'
    expect(await foreignPieceFiles(client, piece, [pub('A47', `Graphic/${MY_OTHER_RUN}/1.png`)])).toBe('unknown')
  })
})

describe('posting (LinkedIn and X)', () => {
  const owned = { id: PIECE, run_id: RUN, client_workspace_id: null }
  it.each(LINKS)('%s', async (_name, url, own) => {
    const denial = await piecePictureDenial(client, owned, ME, [url])
    expect(denial?.status ?? null).toBe(own ? null : 422)
  })
  it('a failed check is a retryable 503', async () => {
    failTable = 'runs'
    const denial = await piecePictureDenial(client, owned, ME, [pub('A47', `Graphic/${THEIR_RUN}/1.png`)])
    expect(denial?.status).toBe(503)
    expect(denial?.headers.get('Retry-After')).toBe('5')
  })
})

describe('the video stitch', () => {
  const video = { outputId: PIECE, runId: RUN, workspaceId: WS, generationSource: 'agent-video' }
  const check = (scene: Record<string, unknown>) => scenesAreOwn(client, video, [{ clip_url: pub('ai_videos', `${ME}/own.mp4`), ...scene }])
  const clip = (object: string, generation_id?: string) => ({ clip_url: pub('ai_videos', object), generation_id })
  const narration = (object: string) => ({ narration_url: pub('ai_videos', object) })
  it.each<[string, Record<string, unknown>, string]>([
    ['the maker\'s own clip', {}, 'own'],
    ['the maker\'s own narration', narration(`${ME}/agent-scene-narration/${PIECE}-0.wav`), 'own'],
    ['a retry by another person of the workspace', clip(`${STAFF}/${GEN}.mp4`, GEN), 'own'],
    ['that retry\'s narration', narration(`${STAFF}/agent-scene-narration/${PIECE}-2.wav`), 'own'],
    ['a provider\'s link', { clip_url: 'https://cdn.example/v.mp4' }, 'foreign'],
    ['a provider\'s narration', { narration_url: 'https://cdn.example/v.wav' }, 'foreign'],
    ['our pictures bucket', { clip_url: pub('ai-generated-images', `${ME}/v.mp4`) }, 'foreign'],
    ['somebody else\'s clip', clip(`${OTHER}/v.mp4`), 'foreign'],
    ['somebody else\'s clip with a generation of the workspace', clip(`${OTHER}/v.mp4`, GEN), 'foreign'],
    ['another file of the person who retried', clip(`${STAFF}/private.mp4`, GEN), 'foreign'],
    ['a generation of another workspace', clip(`${OTHER}/${THEIR_GEN}.mp4`, THEIR_GEN), 'foreign'],
    ['a generation that does not exist', clip(`${OTHER}/${PIECE}.mp4`, PIECE), 'foreign'],
    ['somebody else\'s narration of another piece', narration(`${OTHER}/agent-scene-narration/${THEIR_GEN}-0.wav`), 'foreign'],
    ['a narration folder that is not one', narration(`${OTHER}/uploads/${PIECE}-0.wav`), 'foreign'],
    ['a clip that climbs out', clip(`${ME}/%2e%2e/${OTHER}/v.mp4`), 'foreign'],
    ['a clip that climbs out by a backslash', { clip_url: `foo://h/storage/v1/object/public/ai_videos/${ME}\\..\\${OTHER}/v.mp4` }, 'foreign'],
    ['another bucket', { clip_url: pub('oauth_tokens', `${ME}/x/token.json`) }, 'foreign'],
    ['a Mission Control picture', { narration_url: pub('A47', `Graphic/${RUN}/1.png`) }, 'foreign'],
    ['a local address', { clip_url: 'file:///etc/passwd' }, 'foreign'],
    ['a plain http address', { clip_url: 'http://169.254.169.254/latest' }, 'foreign'],
  ])('%s', async (_name, scene, expected) => {
    expect(await check(scene)).toBe(expected)
  })
  it('one foreign scene stops the whole job, and a failed lookup is unknown', async () => {
    const own = { clip_url: pub('ai_videos', `${ME}/a.mp4`) }
    expect(await scenesAreOwn(client, video, [own, { clip_url: pub('ai_videos', `${OTHER}/b.mp4`) }, own])).toBe('foreign')
    failTable = 'runs'
    expect(await scenesAreOwn(client, video, [own])).toBe('unknown')
    failTable = 'ai_video_generations'
    expect(await scenesAreOwn(client, video, [clip(`${STAFF}/${GEN}.mp4`, GEN)])).toBe('unknown')
  })
})

describe('the readers ask first', () => {
  const src = (file: string) => readFileSync(path.resolve(__dirname, '../../src', file), 'utf8')
  it.each([
    ['app/api/linkedin/post-image/route.ts', 'await piecePictureDenial(serviceClient, owned, user.id, [picture])'],
    ['app/api/linkedin/post-multi-image/route.ts', 'await piecePictureDenial(serviceClient, owned, user.id, imagesToPost(owned))'],
    ['app/api/x/post/route.ts', 'await piecePictureDenial(serviceClient, owned, user.id, imagesToPost(owned))'],
    ['app/api/social/wordpress/publish/route.ts', 'await piecePictureDenial('],
  ])('%s, before the compliance chokepoint and the claim', (file, call) => {
    const text = src(file)
    const at = text.indexOf(call)
    expect(at).toBeGreaterThan(-1)
    expect(at).toBeLessThan(text.indexOf('await assertPublishAllowed('))
    expect(at).toBeLessThan(text.indexOf('await beginPublishing('))
    expect(at).toBeLessThan(Math.max(text.indexOf('await tryClaimPostUpload('), text.indexOf("rpc('try_claim_post_upload'")))
  })
  it('WordPress checks every picture it would read: the article\'s and the featured one', () => {
    const text = src('app/api/social/wordpress/publish/route.ts')
    expect(text).toContain('[...articlePictureUrls(contentMarkdown), ...(imageUrl ? [imageUrl] : [])]')
    expect(text.indexOf('await piecePictureDenial(')).toBeLessThan(text.indexOf('await fetchFeaturedImage('))
    expect(text.indexOf('await piecePictureDenial(')).toBeLessThan(text.indexOf('await publishToWordPress('))
  })
  it('finds an article\'s pictures the way the publish does, and its foreign ones are refused', async () => {
    const mine = pub('hero-images', `${RUN}/hero.png`)
    const theirs = pub('A47', `Graphic/${THEIR_RUN}/1.png`)
    const urls = articlePictureUrls(`# Title\n\n![a](${mine})\n\ntext\n\n![b](${theirs})\n\n![c](https://cdn.example/x.png)`)
    expect(urls).toEqual([mine, theirs])
    const owned = { id: PIECE, run_id: RUN, client_workspace_id: WS }
    expect(await piecePictureDenial(client, owned, ME, [mine])).toBeNull()
    expect((await piecePictureDenial(client, owned, ME, urls))?.status).toBe(422)
  })
  it('the stitch checks before it signs, whichever caller posts the job', () => {
    const text = src('lib/agent/video/stitch.ts')
    const body = text.slice(text.indexOf('export async function postStitchJob('))
    expect(body.indexOf('await scenesAreOwn(')).toBeLessThan(body.indexOf('studioUrlForVendorFetch('))
    for (const file of ['lib/agent/video/stitch.ts', 'lib/agent/video/accept-partial.ts']) {
      expect(src(file)).toMatch(/postStitchJob\(\{ serviceClient, workspaceId, runId/)
    }
  })
  it('the slideshow drops them before any photo is fetched', () => {
    const text = src('lib/clip-reel/slideshow.ts')
    const body = text.slice(text.indexOf('export async function makeSlideshowFromCarousel('))
    expect(body.indexOf('await foreignPieceFiles(')).toBeLessThan(body.indexOf('fetchPhoto(slide.photoUrl'))
  })
})

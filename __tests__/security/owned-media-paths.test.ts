/**
 * ENG-2367 — the server reads, signs, copies and removes files with the service key, and a person can edit
 * their own picture, video, podcast and content rows. So every file a row names must be in the folder of the
 * row's owner, with the whole path checked. Each case here fails on the code before this ticket.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ME = '55555555-5555-4555-8555-555555555555'
const OTHER = '44444444-4444-4444-8444-444444444444'
const ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const RUN = 'bbbbbbbb-0000-4000-8000-000000000001'
const WS = 'cccccccc-0000-4000-8000-000000000001'
const STORAGE = 'https://proj.supabase.co'
const pub = (bucket: string, path: string) => `${STORAGE}/storage/v1/object/public/${bucket}/${path}`

type Row = Record<string, unknown>
const h = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  touched: [] as string[],
  writes: [] as Array<{ table: string; values: unknown }>,
  rpcs: [] as string[],
}))

function query(table: string) {
  const filters: Row = {}
  let values: unknown
  const rows = () => (h.tables[table] ?? []).filter((row) => Object.entries(filters).every(([k, v]) => !(k in row) || (row[k] ?? null) === v))
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'order', 'limit', 'neq', 'not', 'or', 'gte', 'lt', 'filter', 'like']) q[name] = () => q
  q.eq = (k: string, v: unknown) => { filters[k] = v; return q }
  q.is = q.eq
  q.in = () => q
  for (const kind of ['update', 'insert', 'upsert', 'delete']) q[kind] = (next: unknown) => { values = next ?? kind; h.writes.push({ table, values }); return q }
  q.single = async () => ({ data: rows()[0] ?? null, error: rows()[0] ? null : { code: 'PGRST116', message: 'none' } })
  q.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null })
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null, count: rows().length }).then(resolve)
  return q
}

/** The path as storage sees it: a single-object call puts it in a URL, which folds `..` and `%2e%2e`. */
const inUrl = (bucket: string, path: string) => new URL(`${STORAGE}/o/${bucket}/${path}`).pathname.slice(3)
function bucket(name: string) {
  const touch = (verb: string, object: string) => { h.touched.push(`${verb} ${object}`) }
  return {
    download: async (path: string) => { touch('download', inUrl(name, path)); return { data: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0])]), error: null } },
    info: async (path: string) => { touch('info', inUrl(name, path)); return { data: { size: 10 }, error: null } },
    createSignedUrl: async (path: string) => { touch('sign', inUrl(name, path)); return { data: { signedUrl: `${STORAGE}/signed/${path}` }, error: null } },
    createSignedUrls: async (paths: string[]) => {
      for (const path of paths) touch('sign', `${name}/${path}`)
      return { data: paths.map((path) => ({ path, signedUrl: `${STORAGE}/signed/${path}`, error: null })), error: null }
    },
    remove: async (paths: string[]) => { for (const path of paths) touch('remove', `${name}/${path}`); return { data: [], error: null } },
    copy: async (from: string) => { touch('copy', `${name}/${from}`); return { data: null, error: { message: 'not found' } } },
    exists: async () => ({ data: false, error: null }),
    upload: async () => ({ data: {}, error: null }),
  }
}
const service = {
  from: query,
  storage: { from: bucket },
  rpc: async (name: string) => { h.rpcs.push(name); return { data: name === 'is_staff' ? false : null, error: null } },
  auth: { admin: { getUserById: async () => ({ data: { user: { email: 'me@example.com', email_confirmed_at: '2026-01-01' } }, error: null }) } },
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ ...service, auth: { getUser: async () => ({ data: { user: { id: ME, email: 'me@example.com' } }, error: null }) } }),
  createServiceClient: async () => service,
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => service }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }))
const queued = vi.hoisted(() => vi.fn(async () => ({ id: 'job' })))
vi.mock('@/lib/ai/seedream-layer-jobs', async (original) => ({ ...(await original<Record<string, unknown>>()), queueSeedreamLayerJob: queued }))
vi.mock('@/lib/ai/seedream-layer-runtime', async (original) => ({ ...(await original<Record<string, unknown>>()), assertSeedreamLayerRuntimeSafe: () => undefined }))
vi.mock('@/lib/ai/seedream-targeted-edit', async (original) => ({ ...(await original<Record<string, unknown>>()), requireSeedreamTargetedEditApiKey: () => 'key' }))

import { foreignObjectIn, isForeignPieceLink, namesForeignObject, ownedMediaPath, piecePicturePath } from '@/lib/storage/owned-media-url'
import { isOwnAiImageReferenceUrl, isOwnStudioImageReferenceUrl, ownAiImageStoragePath, ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { ownedStudioPreview } from '@/lib/power-studio/prompt-chat-media'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { resolveWorkspaceReference } from '@/lib/workspace/workspace-references'
import { withPortraitReferencePreviews } from '@/lib/ai/byteplus-library'
import { bridgeImage } from '@/lib/story-studio/bucket-bridge'
import { showcaseStorageObjectPath } from '@/lib/dashboard/showcase-intake'
import { getGenerationLink } from '@/lib/mcp/b2c-media-links'
import { POST as resignPreviews } from '@/app/api/power-studio/resign-previews/route'
import { GET as pieceDetail } from '@/app/api/content-feed/[id]/detail/route'
import { imageObjectPathForSign, studioObjectPathFromPublicUrl, withStudioImagePlayback, withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'
import { pieceVideoSource, signContentVideoUrls } from '@/lib/storage/sign-ai-video-urls'
import { resolveOwnAiImageDeletePath } from '@/lib/ai/ai-image-delete-cleanup'
import { replayImageSubmit } from '@/lib/ai/ai-image-replay'
import { copyOwnVideoToUploads } from '@/lib/ai/copy-own-video-reference'
import { queueAiImageSeedreamEdit } from '@/lib/ai/seedream-image-edit-jobs'
import { ownedImagePath, resolveMcpImageReferences } from '@/lib/mcp/image-references'
import { resolveMcpVideoReferences } from '@/lib/mcp/video-references'
import { readOwnedLibraryPicture } from '@/lib/mcp/library-picture'
import { loadGenerationViewItem } from '@/lib/mcp/gallery/item'
import { captionStorageTarget } from '@/lib/ads/burn-ad-captions'
import { brandAdFilePath, brandImageFilePath } from '@/lib/workspace/brand-ads'
import { resolveRemovalSource } from '@/lib/background-removal/removal-service'
import { resolveReframeSource } from '@/lib/video-reframe/reframe-service'
import { resolveUpscaleSource } from '@/lib/video-upscale/upscale-service'
import { DELETE as deleteVideo } from '@/app/api/v1/ai-videos/[id]/route'
import { DELETE as deleteImage } from '@/app/api/v1/ai-images/[id]/route'
import { POST as splitImage } from '@/app/api/v1/ai-images/[id]/decompositions/route'
import { POST as uploadReference } from '@/app/api/v1/ai-images/upload-reference/route'
import { POST as uploadFrame } from '@/app/api/v1/ai-videos/upload-frame/route'
import { POST as extendSource } from '@/app/api/v1/ai-videos/[id]/extend-source/route'
import { DELETE as deletePodcast, GET as getPodcast } from '@/app/api/podcasts/[id]/route'
import { GET as listPodcasts } from '@/app/api/podcasts/route'

const ctx = <T extends Row>(params: T) => ({ params: Promise.resolve(params) }) as never
const req = (body: unknown = {}, method = 'POST') => new NextRequest('http://localhost/x', {
  method, headers: { 'content-type': 'application/json' }, body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body),
}) as never

/** Ways a row can name somebody else's file while starting in its owner's folder, or not. */
const PATHS = [
  `${OTHER}/secret.png`,
  `${ME}/../${OTHER}/secret.png`,
  `${ME}/%2e%2e/${OTHER}/secret.png`,
  `${ME}/%252e%252e/${OTHER}/secret.png`,
  `${ME}/..%2f${OTHER}/secret.png`,
  `${ME}/../../oauth_tokens/${OTHER}/x/token.png`,
  `${ME}/..\\${OTHER}\\secret.png`,
]
/** The same, as an address: one, two and three rounds of encoding, a query and a fragment. */
const CLIMBS = [`${ME}/..%2f${OTHER}/p.png`, `${ME}/%252e%252e/${OTHER}/p.png`, `${ME}/%25252e%25252e/${OTHER}/p.png`, `${ME}/%2e%2e%2f${OTHER}/p.png`,
  `${ME}/..%5c${OTHER}/p.png`, `${ME}/a%00.png`, `${ME}/a%0a.png`, `${ME}/a%253f.png`, `${ME}/a%2523.png`, `${OTHER}/p.png`]
const setImage = (row: Row) => { h.tables.ai_image_generations = [{ id: ID, publisher_id: ME, status: 'completed', deleted_at: null, storage_path: null, image_url: null, ...row }] }
const setVideo = (row: Row) => { h.tables.ai_video_generations = [{ id: ID, publisher_id: ME, status: 'completed', storage_provider: 'supabase', storage_path: null, video_url: null, options: {}, duration_sec: 5, client_workspace_id: null, ...row }] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STORAGE)
  h.tables = {}
  h.touched = []
  h.writes = []
  h.rpcs = []
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
})

function expectOnlyMine() {
  for (const touch of h.touched) {
    const object = touch.slice(touch.indexOf(' ') + 1)
    const [, owner] = object.replace(/^\//, '').split('/')
    expect(owner, touch).toBe(ME)
    expect(decodeURIComponent(decodeURIComponent(object)), touch).not.toMatch(/\.\.|\\/)
    expect(object, touch).not.toContain(OTHER)
  }
}

describe('whose file an address names', () => {
  it('an own file, a provider link, a public bucket and asset:// are not foreign', () => {
    for (const url of [pub('ai_videos', `${ME}/uploads/a.png`), pub('ai-generated-images', `${ME}/a.png`), pub('ai-generated-images', `reel-products/${ME}/a.jpg`),
      'https://cdn.vendor.example/a.mp4', pub('video_gen_A47', 'runs/x.mp4'), 'asset://abc', '', null]) expect(namesForeignObject(url, ME), String(url)).toBe(false)
  })
  it('anyone else\'s is, on any host, signed or public, climbing or encoded, at any depth', () => {
    for (const url of [pub('ai_videos', `${OTHER}/a.mp4`), pub('ai-generated-images', `reel-products/${OTHER}/a.jpg`),
      `${STORAGE}/storage/v1/object/sign/ai_videos/${OTHER}/a.mp4?token=t`, `https://evil.example/storage/v1/object/public/ai_videos/${OTHER}/a.mp4`,
      pub('ai_videos', `${ME}/../${OTHER}/a.mp4`), pub('ai_videos', `${ME}/..%2f${OTHER}/a.mp4`), pub('A47', `Graphic/${RUN}/1.png`)]) {
      expect(namesForeignObject(url, ME), url).toBe(true)
      expect(foreignObjectIn({ references: [{ url: pub('ai_videos', `${ME}/uploads/a.png`) }, { deep: [{ url }] }] }, ME)).toBe(url)
    }
    expect(foreignObjectIn({ references: [{ url: pub('ai_videos', `${ME}/uploads/a.png`) }], duration: 5 }, ME)).toBeNull()
  })
  it.each(PATHS)('a stored path %s is never this person\'s', (path) => {
    expect(ownedMediaPath(ME, 'ai_videos', path)).toBeNull()
    expect(ownedImagePath(ME, path)).toBeNull()
    expect(imageObjectPathForSign({ publisher_id: ME, storage_path: path, image_url: null })).toBeNull()
    expect(resolveOwnAiImageDeletePath({ userId: ME, storagePath: path, imageUrl: null })).toBeNull()
    expect(brandImageFilePath({ publisher_id: ME, storage_path: path })).toBeNull()
  })
  it('a normal path is unchanged', () => {
    const path = `${ME}/a b.png`
    expect(imageObjectPathForSign({ publisher_id: ME, storage_path: path, image_url: null })).toBe(path)
    expect(studioObjectPathFromPublicUrl(pub('ai_videos', `${ME}/uploads/v.mp4`), 'ai_videos', ME)).toBe(`${ME}/uploads/v.mp4`)
    expect(brandImageFilePath({ publisher_id: ME, storage_path: `${ME}/p.png` })).toBe(`${ME}/p.png`)
  })
})

describe('every guard that turns an address into a path', () => {
  it.each(CLIMBS)('refuses %s', (path) => {
    const image = pub('ai-generated-images', path)
    expect(ownAiImageStoragePath(image, ME)).toBeNull()
    expect(isOwnAiImageReferenceUrl(image, ME)).toBe(false)
    expect(isOwnStudioImageReferenceUrl(image, ME)).toBe(false)
    expect(ownAiVideoStoragePath(pub('ai_videos', path.replace(`${ME}/`, `${ME}/uploads/`)), ME)).toBeNull()
    expect(studioObjectPathFromPublicUrl(image, 'ai-generated-images', ME)).toBeNull()
    expect(ownedStudioPreview(image, ME)).toBeNull()
    expect(ownedStoragePath(ME, path)).toBeNull()
    const reference = resolveWorkspaceReference(pub('brand-kit-assets', path), ME)
    if (reference.ok) expect(reference.ref.path).toBe(ownedStoragePath(ME, reference.ref.path))
  })
  it.each(['', '/', `/${ME}/a.png`, `${ME}/`, `${ME}//a.png`, `${ME}/./a.png`, `${ME}/a?b.png`, `${ME}/a#b.png`, `${ME}/a\nb.png`, `${ME}/a%zz.png`, `${ME}/a\u0000.png`])('the path check refuses %j', (path) => {
    expect(ownedStoragePath(ME, path)).toBeNull()
  })
  it('takes an own address as before, plain or encoded once', () => {
    expect(ownAiImageStoragePath(pub('ai-generated-images', `${ME}/a%20b.png`), ME)).toBe(`${ME}/a b.png`)
    expect(ownAiVideoStoragePath(pub('ai_videos', `${ME}/uploads/v.mp4`), ME)).toBe(`${ME}/uploads/v.mp4`)
    expect(isOwnAiImageReferenceUrl(pub('ai-generated-images', `${ME}/a.png`), ME)).toBe(true)
  })
  it.each([`${ME}/%252e%252e/${OTHER}/p.png`, `${ME}/..%2f${OTHER}/p.png`])('a row whose address is %s is not reused, and an uploadUrl like it is not cut out', async (path) => {
    setImage({ image_url: pub('ai-generated-images', path) })
    await uploadReference(req({ sourceImageId: ID }))
    await uploadFrame(req({ sourceImageId: ID }))
    await expect(resolveRemovalSource(service as never, ME, { kind: 'image', uploadUrl: pub('ai-generated-images', path) })).rejects.toMatchObject({ status: 404 })
    expect(h.touched).toEqual([])
  })
})

describe.each(PATHS)('a picture or video row whose storage_path is %s', (path) => {
  it('reuse, extend and the chat tools touch nothing of anyone else', async () => {
    setImage({ storage_path: path })
    setVideo({ storage_path: path })
    await uploadReference(req({ sourceImageId: ID }))
    await uploadFrame(req({ sourceImageId: ID }))
    await copyOwnVideoToUploads({ supabase: service as never, service: service as never, userId: ME, generationId: ID })
    await extendSource(req({}), ctx({ id: ID }))
    await resolveMcpImageReferences(ME, [ID])
    await resolveMcpVideoReferences(ME, [{ id: ID, role: 'first_frame' }], 'seedance-2-5')
    await readOwnedLibraryPicture(service as never, ME, ID, 1_000_000)
    expectOnlyMine()
    expect(h.touched).toEqual([])
  })
  it('library pages, replays and paid edits sign nothing of anyone else', async () => {
    setImage({ storage_path: path })
    setVideo({ storage_path: path })
    await withStudioImagePlayback(service as never, { id: ME }, h.tables.ai_image_generations as never)
    await withStudioVideoPlayback(service as never, { id: ME }, h.tables.ai_video_generations as never)
    await replayImageSubmit(service as never, ME, [ID])
    await resolveRemovalSource(service as never, ME, { kind: 'image', generationId: ID }).catch(() => null)
    await resolveRemovalSource(service as never, ME, { kind: 'video', generationId: ID }).catch(() => null)
    await resolveReframeSource(service as never, ME, { generationId: ID }).catch(() => null)
    await resolveUpscaleSource(service as never, ME, { generationId: ID }).catch(() => null)
    expect(h.touched).toEqual([])
  })
  it('deleting removes only files in the owner\'s folder', async () => {
    setImage({ storage_path: path })
    setVideo({ storage_path: path, options: { firstFrameUrl: pub('ai_videos', path), referenceUrls: [pub('ai_videos', `${ME}/uploads/mine.png`)] } })
    await deleteImage(req({}, 'DELETE'), ctx({ id: ID }))
    expect((await deleteVideo(req({}, 'DELETE'), ctx({ id: ID }))).status).toBe(200)
    expect(h.touched).toContain(`remove ai_videos/${ME}/uploads/mine.png`)
    expectOnlyMine()
  })
  it('a caption record or brand page never plays it', () => {
    const options = { adCaptions: { status: 'ready', beats: [{ role: 'hook', text: 'x', startSec: 0, endSec: 1 }], captionedStoragePath: path } }
    expect(brandAdFilePath({ id: ID, publisher_id: ME, options, storage_path: null, storage_provider: 'supabase', video_url: null, created_at: '' } as never)).toBeNull()
    const target = captionStorageTarget(options)
    if (target.kind === 'file') expect(decodeURIComponent(target.path)).not.toMatch(/\.\.|\\/)
  })
  it('a podcast row neither plays nor removes it', async () => {
    h.tables.podcast_episodes = [{ id: ID, publisher_id: ME, status: 'completed', storage_path: path, podcast_episode_articles: [] }]
    await getPodcast(req({}, 'GET'), ctx({ id: ID }))
    await listPodcasts(req({}, 'GET'))
    await deletePodcast(req({}, 'DELETE'), ctx({ id: ID }))
    expect(h.touched).toEqual([])
  })
})

describe('a row whose address names somebody else\'s private file', () => {
  const FOREIGN = pub('ai-generated-images', `${OTHER}/secret.png`)
  it('is never edited or split', async () => {
    setImage({ image_url: FOREIGN })
    expect((await splitImage(req({ requestKey: ID }), ctx({ id: ID }))).status).toBe(404)
    expect(queued).not.toHaveBeenCalled()
    await expect(queueAiImageSeedreamEdit({
      client: service as never, publisherId: ME, sourceImageGenerationId: ID, instruction: 'blue', requestKey: ID,
      selection: { type: 'point', x: 1, y: 1 }, protectedAreas: [],
    })).rejects.toThrow('you own')
    expect(h.rpcs).not.toContain('queue_seedream_image_edit')
  })
  it('a normal picture is still split', async () => {
    setImage({ image_url: pub('ai-generated-images', `${ME}/a.png`) })
    expect((await splitImage(req({ requestKey: ID }), ctx({ id: ID }))).status).toBe(202)
  })
  it('a chat item is not signed, for a picture, a clip or its poster', async () => {
    setImage({ image_url: FOREIGN, prompt: 'x', created_at: '2026-01-01' })
    setVideo({ video_url: pub('ai_videos', `${OTHER}/v.mp4`), options: { firstFrameUrl: FOREIGN }, prompt: 'x', created_at: '2026-01-01' })
    await loadGenerationViewItem(service as never, ME, { type: 'image', id: ID })
    await loadGenerationViewItem(service as never, ME, { type: 'video', id: ID })
    expect(h.touched).toEqual([])
  })
  it('a library video\'s options are signed only for the owner\'s own files', async () => {
    const mine = pub('ai_videos', `${ME}/uploads/f.png`)
    const legacy = pub('ai-generated-images', `reel-products/${ME}/p.jpg`)
    const [row] = await withStudioVideoPlayback(service as never, { id: ME }, [{
      publisher_id: ME, storage_path: `${ME}/v.mp4`, storage_provider: 'supabase', video_url: null,
      options: { firstFrameUrl: mine, imageUrl: FOREIGN, references: [{ url: legacy }, { url: pub('ai_videos', `${OTHER}/v.mp4`) }] },
    }])
    expect((row!.options as Row).firstFrameUrl).toContain('/signed/')
    expect((row!.options as Row).imageUrl).toBe(FOREIGN)
    expect(((row!.options as Row).references as Row[])[0]!.url).toContain('/signed/')
    expect(h.touched.join()).not.toContain(OTHER)
  })
})

describe('content pieces', () => {
  beforeEach(() => { h.tables.runs = [{ id: RUN, publisher_id: ME }] })
  const url = pub('ai_videos', `${OTHER}/v.mp4`)
  it('a link is signed for its maker\'s own file and the piece\'s own stitched video only', async () => {
    const mine = pub('ai_videos', `${ME}/v.mp4`)
    const stitched = pub('ai_videos', `agent-stitched/${ID}.mp4`)
    const other = pub('ai_videos', `agent-stitched/${WS}.mp4`)
    const signed = await signContentVideoUrls(service as never, [mine, stitched, other, url].map((link) => ({ url: link, outputId: ID, runId: RUN })))
    expect([...signed.keys()].sort()).toEqual([mine, stitched].sort())
    expect((await signContentVideoUrls(service as never, [{ url, makerId: ME }])).size).toBe(0)
  })
  it('a picture posted to X is read only from a picture bucket, and the by-person one only for its owner', () => {
    expect(piecePicturePath(ME, 'A47', `Graphic/${RUN}/1.png`)).toBe(`Graphic/${RUN}/1.png`)
    expect(piecePicturePath(ME, 'ai-generated-images', `${ME}/a.png`)).toBe(`${ME}/a.png`)
    for (const [name, object] of [['ai-generated-images', `${OTHER}/a.png`], ['oauth_tokens', `${OTHER}/x/token.json`], ['ai_videos', `${ME}/a.png`],
      ['A47', `..\\oauth_tokens/${OTHER}/x/token.json`], ['A47', `../oauth_tokens/${OTHER}/x/token.json`], ['hero-images', `%252e%252e/oauth_tokens/t`], ['videos', `../ai_videos/${OTHER}/x.mp4`]]) {
      expect(piecePicturePath(ME, name!, object!), `${name}/${object}`).toBeNull()
    }
    const route = readFileSync(path.resolve(__dirname, '../../src/app/api/x/post/route.ts'), 'utf8')
    expect(route).toContain('const path = piecePicturePath(userId, bucket, named.path)')
    expect(route).toContain('await pieceVideoSource(serviceClient, { url: videoUrl, outputId: contentOutputId, makerId: userId })')
    expect(route).toContain('if (source?.kind !== "storage") throw')
    expect(route).toContain('.from(source.bucket)')
  })
  it('a piece\'s video is read with the service key only from its own place', async () => {
    const read = (link: string) => pieceVideoSource(service as never, { url: link, outputId: ID, runId: RUN })
    expect(await read(pub('ai_videos', `${ME}/v.mp4`))).toEqual({ kind: 'storage', bucket: 'ai_videos', path: `${ME}/v.mp4` })
    expect(await read(pub('ai_videos', `agent-stitched/${ID}.mp4`))).toMatchObject({ kind: 'storage' })
    expect(await read(pub('video_gen_A47', 'runs/1.mp4'))).toEqual({ kind: 'storage', bucket: 'video_gen_A47', path: 'runs/1.mp4' })
    expect(await read('https://cdn.example/v.mp4')).toEqual({ kind: 'web', url: 'https://cdn.example/v.mp4' })
    for (const bad of [url, pub('oauth_tokens', `${OTHER}/x/token.json`), pub('brand-kit-assets', `${WS}/logo.png`), pub('ai_videos', `${ME}/..%2f${OTHER}/v.mp4`),
      `../ai_videos/${OTHER}/x.mp4`, `foo://h/storage/v1/object/public/video_gen_A47/..\\ai_videos/${OTHER}/x.mp4`, `foo://h/storage/v1/object/public/ai_videos/${ME}/..\\${OTHER}/x.mp4`,
      `foo://h/storage/v1/object/public/A47/..\\oauth_tokens/${OTHER}/x/token.json`, 'http://cdn.example/v.mp4', 'file:///etc/passwd', `ai_videos/${OTHER}/x.mp4`, pub('video_gen_A47', '..%252foauth_tokens/t')]) {
      expect(await read(bad), bad).toBeNull()
    }
    // An https address that only mentions a storage path is a web address: never read with the key.
    expect(await read(`https://h/?/storage/v1/object/../../ai_videos/${OTHER}/x.mp4`)).toMatchObject({ kind: 'web' })
  })
})

describe('showcase and post_it', () => {
  it('a showcase path is one of this project\'s own objects only', () => {
    expect(showcaseStorageObjectPath(pub('ai_videos', `${ME}/v.mp4`), 'ai_videos')).toBe(`${ME}/v.mp4`)
    expect(showcaseStorageObjectPath(`${STORAGE}/storage/v1/object/sign/ai_videos/${ME}/v.mp4?token=t`, 'ai_videos')).toBe(`${ME}/v.mp4`)
    for (const bad of [`https://evil.example/ai_videos/${OTHER}/v.mp4`, `https://evil.example/storage/v1/object/public/ai_videos/${OTHER}/v.mp4`, `https://other.supabase.co/storage/v1/object/public/ai_videos/${OTHER}/v.mp4`,
      `/ai_videos/${OTHER}/v.mp4`, `foo://h/storage/v1/object/public/ai_videos/..\\oauth_tokens/t`, pub('ai_videos', '%252e%252e/oauth_tokens/t'), pub('A47', 'ai_videos/x.png')]) {
      expect(showcaseStorageObjectPath(bad, 'ai_videos'), bad).toBeNull()
    }
  })
  it('a piece\'s link is refused when it names a Studio file that is not its maker\'s', () => {
    expect(isForeignPieceLink(pub('ai-generated-images', `${ME}/a.png`), ME, ID)).toBe(false)
    expect(isForeignPieceLink(pub('ai_videos', `agent-stitched/${ID}.mp4`), null, ID)).toBe(false)
    expect(isForeignPieceLink(pub('A47', `Graphic/${RUN}/1.png`), ME, ID)).toBe(false)
    for (const link of [pub('ai-generated-images', `${OTHER}/a.png`), pub('ai_videos', `agent-stitched/${WS}.mp4`)]) expect(isForeignPieceLink(link, ME, ID)).toBe(true)
    expect(isForeignPieceLink(pub('ai_videos', `${ME}/v.mp4`), null, ID)).toBe(true)
  })
})

describe('other readers of these rows', () => {
  const FOREIGN = pub('ai-generated-images', `${OTHER}/secret.png`)
  it('get_generation_link signs neither a picture, a clip nor a poster of anyone else', async () => {
    setImage({ image_url: FOREIGN, prompt: 'x', created_at: '2026-01-01' })
    setVideo({ video_url: 'https://cdn.example/v.mp4', options: { firstFrameUrl: FOREIGN }, prompt: 'x', created_at: '2026-01-01', reupload_status: 'completed' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
    await getGenerationLink(ME, { kind: 'image', id: ID })
    await getGenerationLink(ME, { kind: 'video', id: ID })
    vi.unstubAllGlobals()
    expect(h.touched.join()).not.toContain(OTHER)
  })
  it.each(CLIMBS)('Power Studio never re-signs %s', async (climb) => {
    await resignPreviews(req({ urls: [pub('ai_videos', climb)] }))
    expect(h.touched).toEqual([])
  })
  it.each(PATHS)('a portrait preview is never signed for %s', async (climb) => {
    await withPortraitReferencePreviews(service as never, [{ publisher_id: ME, options: { references: [{ url: 'asset://a', previewPath: climb }] } }])
    expect(h.touched).toEqual([])
  })
  it.each(PATHS)('the story bridge refuses %s before reading it', async (climb) => {
    await expect(bridgeImage(service as never, ME, climb, 'a.png', ID)).rejects.toThrow('Invalid source path')
    expect(h.touched).toEqual([])
  })
  const piece = (extra: Row) => {
    h.tables.content_outputs = [{
      id: ID, run_id: RUN, client_workspace_id: null, content: {}, review_status: 'draft', created_at: '2026-01-01', generated_image_urls: [],
      runs: { publisher_id: ME, metadata: {}, status: 'completed', format_specs: { spec_name: 'video', format: 'video' }, news: null }, ...extra,
    }]
  }
  it.each(PATHS)('an opened piece signs neither its audio nor its video for %s', async (climb) => {
    piece({ audio_file: { storage_path: climb }, video_url: pub('ai_videos', climb), content: { thumbnail_url: pub('ai_videos', climb) } })
    expect((await pieceDetail(req({}, 'GET'), ctx({ id: ID }))).status).toBe(200)
    expect(h.touched).toEqual([])
  })
  it('an opened piece still signs its maker\'s own audio and video', async () => {
    piece({ audio_file: { storage_path: `${ME}/${RUN}/v1/audio.wav` }, video_url: pub('ai_videos', `${ME}/v.mp4`) })
    expect((await pieceDetail(req({}, 'GET'), ctx({ id: ID }))).status).toBe(200)
    expect(h.touched.map((touch) => touch.replace('sign /', 'sign '))).toEqual([`sign audio-files/${ME}/${RUN}/v1/audio.wav`, `sign ai_videos/${ME}/v.mp4`])
  })

  // The rest are one line each in a long flow; the check itself is tested above.
  it.each<[string, string]>([
    ['app/dashboard/history/[id]/page.tsx', 'if (ownedStoragePath(user.id, audioFile?.storage_path) && hasAudioFiles)'],
    ['app/api/content-feed/route.ts', 'makerId: publisherIdOf(feedItems[index])'],
    ['app/api/content-feed/image-status/route.ts', 'await signContentVideoUrls('],
    ['app/api/content-feed/[id]/video-carousel/route.ts', 'await signContentVideoUrls('],
    ['lib/workspace/client-calendar.ts', 'await signContentVideoUrls('],
    ['lib/clip-reel/video-carousel.ts', 'if (!from || !await readReelVideo(service, from, source))'],
    ['lib/clip-reel/video-carousel.ts', 'await safeFetch(source.url'],
    ['lib/mcp/post-it-media.ts', 'if (await namesAnotherPersonsFile(service, post, slides.urls)) return'],
    ['lib/ai/submit-google-fallback.ts', 'if (await refuseForeignFileRow(serviceClient, row))'],
    ['lib/ai/power-studio-seedance-higgsfield.ts', 'const own = ownedStoragePath(publisherId, path)'],
    ['lib/mcp/gallery/page.ts', 'if (namesForeignObject(url, ownerId)) return url'],
    ['lib/mcp/post-it-db.ts', 'const mediaUrls = source && !foreign ? [source] : []'],
    ['lib/dashboard/showcase-promote-publish.ts', 'if (namesForeignObject(gen.video_url, gen.publisher_id) || foreignObjectIn(gen.options, gen.publisher_id)) throw'],
    ['lib/dashboard/showcase-manual-promote.ts', 'if (namesForeignObject(gen.video_url, gen.publisher_id) || foreignObjectIn(gen.options, gen.publisher_id)) throw'],
    ['lib/content/export-editable-carousel-pptx.ts', 'return ownedStoragePath(workspaceId, path) !== null'],
  ])('%s keeps its check', (file, check) => {
    expect(readFileSync(path.resolve(__dirname, '../../src', file), 'utf8')).toContain(check)
  })
})

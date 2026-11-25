/**
 * ENG-2365 — a review-only guest creating in their OWN account (`GUEST_OWN_ACCOUNT_ENABLED`).
 *
 * The real routes, the real ENG-925 gates and the real capability model run against one fake database that
 * applies every filter. It holds the guest's own rows, another account's rows, and a brand the guest reviews.
 * The table of every route is in `guest-own-account-inventory.test.ts`.
 */
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ME = '55555555-5555-4555-8555-555555555555'
const OTHER = '44444444-4444-4444-8444-444444444444'
/** The brand the guest reviews. Created and paid by OTHER. */
const REVIEWED = '11111111-1111-4111-8111-111111111111'
/** A brand the guest made in chat: theirs, paid by them, not reviewed. */
const OWN_BRAND = '22222222-2222-4222-8222-222222222222'
/** Created by the guest, but somebody else is picked to pay. */
const OTHER_PAYS = '33333333-3333-4333-8333-333333333333'
/** Created by the guest, agency kind: A47 pays. */
const A47_PAYS = '66666666-6666-4666-8666-666666666666'
/** Created by the guest AND on their review list. */
const OWN_AND_REVIEWED = '77777777-7777-4777-8777-777777777777'
/** Somebody else's chat brand, which the guest has nothing to do with. */
const STRANGER = '99999999-9999-4999-8999-999999999999'
/** Created by the guest AND on their review list, with letters in the id. */
const REVIEWED_MIXED = 'abcdabcd-1111-4111-8111-abcdabcdabcd'
/** Their own chat brand, with letters in the id. */
const OWN_MIXED = 'fedcfedc-1111-4111-8111-fedcfedcfedc'
const PERSONAL = '88888888-8888-4888-8888-888888888888'
const STORAGE = 'https://proj.supabase.co'
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
const MINE = id(1)
const THEIRS = id(2)
const MINE_FILED_REVIEWED = id(3)
const MINE_FILED_OWN = id(4)
const MINE_FORGED = id(5)

type Row = Record<string, unknown>
type Person = { staff?: boolean; allowlisted?: boolean; lookupFails?: boolean; email?: string }

const h = vi.hoisted(() => ({
  person: {} as Record<string, unknown>,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  writes: [] as Array<{ table: string; kind: string; values: unknown; filters: Record<string, unknown> }>,
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  removed: [] as string[],
  copied: [] as string[],
  downloaded: [] as string[],
  failTable: '',
}))

/** `asUser`: the person's own Supabase session, where row security keeps a `publisher_id` table to their rows. */
function query(table: string, asUser = false) {
  const filters: Row = {}
  const sets: Row = {}
  let write: { kind: string; values: unknown } | null = null
  const matches = (row: Row) =>
    // As Postgres: an id matches whatever its letter case.
    Object.entries(filters).every(([k, v]) => (row[k] ?? null) === (k === 'id' && typeof v === 'string' ? v.toLowerCase() : v))
    && Object.entries(sets).every(([k, v]) => (v as unknown[]).includes(row[k]))
  const read = () => {
    if (table === 'external_workspace_allowlist_block') return []
    if (table === 'external_workspace_allowlist') return []
    return (h.tables[table] ?? []).filter((row) => matches(row) && (!asUser || !('publisher_id' in row) || row.publisher_id === ME))
  }
  const settle = () => {
    if (h.failTable === table) return { data: null, error: { message: 'connection reset' } }
    if (write) {
      h.writes.push({ table, kind: write.kind, values: write.values, filters: { ...filters } })
      if (write.kind === 'insert') return { data: [{ id: id(99), ...(write.values as Row) }], error: null }
    }
    return { data: read(), error: null, count: read().length }
  }
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'like', 'ilike', 'gt', 'gte', 'lt', 'lte', 'order', 'limit', 'range', 'not', 'neq', 'or', 'filter', 'match']) q[name] = () => q
  q.eq = (k: string, v: unknown) => { filters[k] = v; return q }
  q.is = q.eq
  q.in = (k: string, v: unknown) => { sets[k] = v; return q }
  for (const kind of ['insert', 'update', 'upsert', 'delete']) q[kind] = (values: unknown) => { write = { kind, values }; return q }
  q.maybeSingle = async () => { const r = settle(); return { data: r.data?.[0] ?? null, error: r.error } }
  q.single = async () => {
    const r = settle()
    return r.data?.[0] ? { data: r.data[0], error: null } : { data: null, error: r.error ?? { code: 'PGRST116', message: 'no rows' } }
  }
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(settle()).then(resolve)
  return q
}

const bucket = (name: string) => ({
  remove: async (paths: string[]) => { h.removed.push(...paths.map((p) => `${name}/${p}`)); return { data: [], error: null } },
  copy: async (from: string, to: string) => { h.copied.push(`${name}/${from}`); return { data: { path: to }, error: null } },
  exists: async () => ({ data: false, error: null }),
  info: async () => ({ data: null, error: { message: 'none' } }),
  download: async (path: string) => { h.downloaded.push(`${name}/${path}`); return { data: null, error: { message: 'none' } } },
  upload: async () => ({ data: { path: 'x' }, error: null }),
  createSignedUrl: async (path: string) => ({ data: { signedUrl: `${STORAGE}/signed/${path}` }, error: null }),
  createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `${STORAGE}/signed/${path}`, error: null })), error: null }),
  createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `${STORAGE}/up/${path}`, path, token: 't' }, error: null }),
})

function authUser() {
  const person = h.person as Person
  return { id: ME, email: person.email ?? 'guest@client.co', email_confirmed_at: '2026-09-01T00:00:00Z' }
}

const service = {
  from: (table: string) => query(table),
  storage: { from: bucket },
  rpc: async (name: string, args: Row) => {
    h.rpcs.push({ name, args })
    const person = h.person as Person
    if (name === 'is_staff') return person.lookupFails ? { data: null, error: { message: 'connection reset' } } : { data: person.staff === true, error: null }
    if (name === 'get_allowlisted_workspaces') {
      return { data: person.allowlisted ? [REVIEWED, OWN_AND_REVIEWED, REVIEWED_MIXED].map((workspace_id) => ({ workspace_id })) : [], error: null }
    }
    if (name === 'is_workspace_allowlisted') {
      return { data: person.allowlisted === true && [REVIEWED, OWN_AND_REVIEWED, REVIEWED_MIXED].includes(String(args.p_workspace_id).toLowerCase()), error: null }
    }
    return { data: null, error: null }
  },
  auth: { admin: { getUserById: async () => ({ data: { user: authUser() }, error: null }) } },
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: authUser() }, error: null }) },
    from: (table: string) => query(table, true),
    rpc: async () => ({ data: (h.person as Person).staff === true, error: null }),
  }),
  createServiceClient: async () => service,
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => service }))
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined }) }))
// No vendor and no model is ever reached.
vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), callOpenRouter: vi.fn(async () => { throw new Error('no model in tests') }) }))
const layerQueued = vi.hoisted(() => vi.fn(async () => ({ id: 'job' })))
vi.mock('@/lib/ai/seedream-layer-jobs', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), queueSeedreamLayerJob: layerQueued }))
vi.mock('@/lib/ai/seedream-layer-runtime', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), assertSeedreamLayerRuntimeSafe: () => undefined }))
vi.mock('@/lib/ai/seedream-targeted-edit', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), requireSeedreamTargetedEditApiKey: () => 'key' }))
vi.mock('@/lib/ai/seedream-image-edit-dispatch', () => ({ dispatchSeedreamImageEditSafely: vi.fn(async () => undefined) }))

// No social vendor is ever reached.
const getAccount = vi.hoisted(() => vi.fn(async () => { throw new Error('no vendor in tests') }))
const readContext = vi.hoisted(() => vi.fn())
vi.mock('@/lib/social/postforme-client', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), getAccount, getAuthUrl: vi.fn(async () => ({ url: 'https://vendor.example/auth', platform: 'instagram' })) }))
vi.mock('@/lib/social/social-vendor', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), isPostizConfigured: () => true, activeSocialVendor: () => 'postforme' }))
vi.mock('@/lib/social/postiz-connect', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), completePostizConnection: vi.fn(async () => ({ ok: false, error: 'none' })) }))
vi.mock('@/lib/social/disconnect-provider-account', () => ({ disconnectProviderAccount: vi.fn() }))
vi.mock('@/lib/social/workspace-connect-context', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), readWorkspaceConnectContext: readContext }))
vi.mock('@/lib/social/wordpress/wordpress-connection-store', () => ({ getWordPressConnection: vi.fn(async () => null), saveWordPressConnection: vi.fn(), updateWordPressConnectionConfig: vi.fn(), deleteWordPressConnection: vi.fn() }))
vi.mock('@/lib/social/wordpress/wordpress-client', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), testWordPressConnection: vi.fn(async () => ({ success: false, message: 'no' })) }))

import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, EXTERNAL_REVIEW_ONLY_MESSAGE, GUEST_OWN_ACCOUNT_MESSAGE, forbidExternalUser, forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { checkGuestGeneration, checkGuestPictureLink, checkGuestPictureSource, checkGuestVoice, checkGuestWorkspace, guestOwnAccountEnabled } from '@/lib/workspace/guest-own-account'
import { chooseAdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import { resolveReframeSource } from '@/lib/video-reframe/reframe-service'
import { resolveUpscaleSource } from '@/lib/video-upscale/upscale-service'
import { resolveRemovalSource } from '@/lib/background-removal/removal-service'
import { resolveMcpImageReferences } from '@/lib/mcp/image-references'
import { resolveMcpVideoReferences } from '@/lib/mcp/video-references'
import { resolveAndSnapshotAudioSceneInputs } from '@/lib/ai/audio-scene-references'
import { cancelOwnedGeneration } from '@/lib/media/cancel-generation'
import { startVideoForBrand, PLAN_FOR_REVIEWED_BRAND } from '@/lib/mcp/start-brand-video'
import { addBrand, BRAND_LIMIT, BRAND_LIMIT_TEXT, CUSTOMER_ADD_NOT_YET, REVIEW_ONLY_CANNOT_ADD } from '@/lib/mcp/add-brand'
import { archiveBrand } from '@/lib/mcp/archive-brand'
import { runBrandVoice } from '@/lib/mcp/brand-voice'
import { runMyBrand } from '@/lib/mcp/my-brand'
import { runWorkspaceBrand } from '@/lib/mcp/workspace-brand'
import { readReferencePicture } from '@/lib/mcp/workspace-reference-images'
import { openShowcaseCanvas } from '@/app/dashboard/showcase-review/actions'
import { copyOwnVideoToUploads } from '@/lib/ai/copy-own-video-reference'
import { GUEST_WORKSPACE_REFUSAL, GUEST_WORKSPACE_RETRY, workspaceIdsIn } from '@/lib/mcp/guest-workspace-gate'
import { POST as makeImage } from '@/app/api/v1/ai-images/route'
import { DELETE as deleteImage } from '@/app/api/v1/ai-images/[id]/route'
import { POST as editImage } from '@/app/api/v1/ai-images/[id]/edits/route'
import { POST as splitImage } from '@/app/api/v1/ai-images/[id]/decompositions/route'
import { POST as configureImage } from '@/app/api/v1/ai-images/configure/route'
import { POST as enhanceImage } from '@/app/api/v1/ai-images/enhance-prompt/route'
import { POST as uploadReference } from '@/app/api/v1/ai-images/upload-reference/route'
import { POST as makeVideo, runPublisherVideoPost } from '@/app/api/v1/ai-videos/route'
import { DELETE as deleteVideo } from '@/app/api/v1/ai-videos/[id]/route'
import { POST as extendSource } from '@/app/api/v1/ai-videos/[id]/extend-source/route'
import { POST as promote } from '@/app/api/v1/ai-videos/[id]/promote/route'
import { POST as configureVideo } from '@/app/api/v1/ai-videos/configure/route'
import { POST as enhanceVideo } from '@/app/api/v1/ai-videos/enhance-prompt/route'
import { POST as uploadAudio } from '@/app/api/v1/ai-videos/upload-audio/route'
import { POST as uploadFrame } from '@/app/api/v1/ai-videos/upload-frame/route'
import { POST as uploadVideo } from '@/app/api/v1/ai-videos/upload-video/route'
import { POST as normalizeReference } from '@/app/api/v1/ai-videos/normalize-reference/route'
import { POST as ugcBrief } from '@/app/api/ai-videos/ugc-brief/route'
import { POST as heroBrief } from '@/app/api/ai-videos/product-hero-brief/route'
import { POST as speak } from '@/app/api/v1/ai-voice/route'
import { DELETE as deleteSpeech } from '@/app/api/v1/ai-voice/[id]/route'
import { POST as cloneVoice } from '@/app/api/voices/route'
import { DELETE as deleteVoice, PATCH as renameVoice } from '@/app/api/voices/[id]/route'
import { POST as refreshVoice } from '@/app/api/voices/[id]/refresh/route'
import { PATCH as linkVoice } from '@/app/api/voices/[id]/link/route'
import { POST as makeMusic } from '@/app/api/music/route'
import { DELETE as deleteMusic } from '@/app/api/v1/music/[id]/route'
import { POST as makeScene } from '@/app/api/audio-scenes/route'
import { DELETE as deleteScene } from '@/app/api/audio-scenes/[id]/route'
import { POST as uploadSceneAsset } from '@/app/api/audio-scenes/assets/route'
import { DELETE as deleteSceneAsset } from '@/app/api/audio-scenes/assets/[id]/route'
import { POST as createProject } from '@/app/api/power-studio/projects/route'
import { DELETE as deleteProject, PATCH as patchProject } from '@/app/api/power-studio/projects/[id]/route'
import { POST as extendCanvas } from '@/app/api/power-studio/extend-canvas/route'
import { PATCH as saveMetadata } from '@/app/api/media-library/[type]/[id]/metadata/route'
import { POST as createApiKey } from '@/app/api/api-keys/route'
import { POST as revokeApiKey } from '@/app/api/api-keys/[id]/revoke/route'
import { POST as postToX } from '@/app/api/x/post/route'
import { POST as postToLinkedIn } from '@/app/api/linkedin/post-text/route'
import { POST as socialPost } from '@/app/api/social/post/route'
import { POST as socialConnect } from '@/app/api/social/connect/route'
import { DELETE as disconnectSocial } from '@/app/api/social/disconnect/route'
import { PATCH as draftVideoPost, POST as postVideo } from '@/app/api/ai-videos/[id]/social/route'
import { POST as connectSocial } from '@/app/api/w/[workspaceId]/connectors/social/connect/route'
import { DELETE as disconnectWorkspaceSocial } from '@/app/api/w/[workspaceId]/connectors/social/route'
import { DELETE as removeWordPress, POST as saveWordPress } from '@/app/api/w/[workspaceId]/connectors/wordpress/route'
import { POST as testWordPress } from '@/app/api/w/[workspaceId]/connectors/wordpress/test/route'
import { GET as socialCallback } from '@/app/api/social/callback/route'
import { POST as finishPostiz } from '@/app/api/social/postiz/complete/route'
import { disconnectProviderAccount } from '@/lib/social/disconnect-provider-account'
import { POST as createPresenter } from '@/app/api/presenters/route'
import { POST as researchTopic } from '@/app/api/search/topic/route'
import { POST as agentChat } from '@/app/api/agent/[workspaceId]/chat/route'
import { POST as renderCarousel } from '@/app/api/content-feed/[id]/render-carousel/route'
import { POST as createAutomation } from '@/app/api/automations/route'
import { POST as mcp } from '@/app/api/mcp/route'

const API_KEY = `a47_live_${'k'.repeat(40)}`
const ctx = <T extends Row>(params: T) => ({ params: Promise.resolve(params) }) as never

/** Every way a caller could name another account. */
const FORGED = {
  userId: OTHER, user_id: OTHER, publisherId: OTHER, publisher_id: OTHER, workspaceId: REVIEWED,
  workspace_id: REVIEWED, client_workspace_id: REVIEWED, billing_publisher_id: OTHER, p_publisher_id: OTHER,
}
const send = (body: unknown = {}, method = 'POST') =>
  new NextRequest(`http://localhost/x?publisher_id=${OTHER}&workspaceId=${REVIEWED}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-actor-id': OTHER, 'x-publisher-id': OTHER },
    body: method === 'DELETE' ? undefined : JSON.stringify({ ...FORGED, ...(body as Row) }),
  }) as never
const sendExact = (body: unknown) =>
  new NextRequest('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never
const form = (fields: Record<string, string | File>) => {
  const data = new FormData()
  for (const [k, v] of Object.entries(fields)) data.append(k, v)
  return new Request('http://localhost/x', { method: 'POST', body: data }) as never
}
const wav = () => new File([new Uint8Array(64)], 'a.wav', { type: 'audio/wav' })
const cloneForm = (extra: Record<string, string> = {}) => form({ audio: wav(), clone_id: id(50), name: 'Me', ref_text: 'hi', languageHint: 'en', ...extra })
const EDIT = { instruction: 'make it blue', selection: { type: 'point', x: 100, y: 100 }, requestKey: id(60) }
const VIDEO = { prompt: 'a cat', model: 'kling-3-0', options: { duration: 5, resolution: '720p', ratio: '16:9' } }

/** [name, call]. Class a: nothing but the caller's own account. */
const CLASS_A: Array<[string, () => Promise<Response>]> = [
  ['make an image', () => makeImage(send({ prompt: 'x', model: 'nope' }))],
  ['configure an image', () => configureImage(sendExact({}))],
  ['enhance an image prompt', () => enhanceImage(send({}))],
  ['configure a video', () => configureVideo(send({}))],
  ['enhance a video prompt', () => enhanceVideo(send({}))],
  ['upload audio', () => uploadAudio(form({}))],
  ['upload a frame', () => uploadFrame(form({}))],
  ['upload a video', () => uploadVideo(send({}))],
  ['upload a reference', () => uploadReference(form({}))],
  ['normalize a reference', () => normalizeReference(send({}))],
  ['write a UGC brief', () => ugcBrief(send({}))],
  ['write a product hero brief', () => heroBrief(send({}))],
  ['clone a voice', () => cloneVoice(form({}))],
  ['make a voiceover', () => speak(send({}))],
  ['make music', () => makeMusic(send({}))],
  ['make a sound scene', () => makeScene(send({}))],
  ['upload a sound reference', () => uploadSceneAsset(form({}))],
  ['save a Power Studio project', () => createProject(send({}))],
  ['create an API key', () => createApiKey(send({ name: 'x' }))],
]

/** Class b: takes an id. Called with ANOTHER account's id, and the query and body naming that account. */
const CLASS_B: Array<[string, (objectId: string) => Promise<Response>]> = [
  ['delete an image', (x) => deleteImage(send({}, 'DELETE'), ctx({ id: x }))],
  ['edit an image', (x) => editImage(sendExact(EDIT), ctx({ id: x }))],
  ['split an image', (x) => splitImage(send({ requestKey: id(61) }), ctx({ id: x }))],
  ['reuse an image as a reference', (x) => uploadReference(send({ sourceImageId: x }))],
  ['reuse an image as a frame', (x) => uploadFrame(send({ sourceImageId: x }))],
  ['reuse a video as a clip', (x) => uploadVideo(send({ sourceVideoId: x }))],
  ['delete a video', (x) => deleteVideo(send({}, 'DELETE'), ctx({ id: x }))],
  ['extend a video', (x) => extendSource(send({}), ctx({ id: x }))],
  ['promote a video', (x) => promote(send({}), ctx({ id: x }))],
  ['open a video in Power Studio', (x) => extendCanvas(send({ generationId: x, addedSeconds: 5 }))],
  ['delete a voiceover', (x) => deleteSpeech(send({}, 'DELETE'), ctx({ id: x }))],
  ['rename a voice', (x) => renameVoice(send({ name: 'Hi' }, 'PATCH'), ctx({ id: x }))],
  ['delete a voice', (x) => deleteVoice(send({}, 'DELETE'), ctx({ id: x }))],
  ['refresh a voice', (x) => refreshVoice(send({}), ctx({ id: x }))],
  ['delete music', (x) => deleteMusic(send({}, 'DELETE'), ctx({ id: x }))],
  ['delete a sound scene', (x) => deleteScene(send({}, 'DELETE'), ctx({ id: x }))],
  ['delete a sound reference', (x) => deleteSceneAsset(send({}, 'DELETE'), ctx({ id: x }))],
  ['change a project', (x) => patchProject(send({ name: 'x' }, 'PATCH'), ctx({ id: x }))],
  ['delete a project', (x) => deleteProject(send({}, 'DELETE'), ctx({ id: x }))],
  ['name a library item', (x) => saveMetadata(send({ displayName: 'x' }, 'PATCH'), ctx({ type: 'video', id: x }))],
  ['revoke an API key', (x) => revokeApiKey(send({}), ctx({ id: x }))],
]

/** Class c: stays blocked, switch on or off. */
const CLASS_C: Array<[string, () => Promise<Response>]> = [
  ['chat with a reviewed brand\'s agent', () => agentChat(send({ message: 'hi' }), ctx({ workspaceId: REVIEWED }))],
  ['chat with the agent in their own brand', () => agentChat(send({ message: 'hi' }), ctx({ workspaceId: OWN_BRAND }))],
  ['post to X', () => postToX(send({ content_output_id: id(70), tweet_text: 'x' }))],
  ['post to LinkedIn', () => postToLinkedIn(send({ content_output_id: id(70) }))],
  ['post to a social account', () => socialPost(send({}))],
  ['connect a social account', () => socialConnect(send({}))],
  ['disconnect a social account', () => disconnectSocial(send({}, 'DELETE'))],
  ['link a voice to a brand kit', () => linkVoice(send({ linked: true }, 'PATCH'), ctx({ id: MINE }))],
  ['make a presenter', () => createPresenter(form({}))],
  ['run topic research', () => researchTopic(send({ topic: 'x' }))],
  ['render a carousel', () => renderCarousel(send({}), ctx({ id: id(71) }))],
  ['make an automation', () => createAutomation(sendExact({ name: 'x', instruction: 'x', schedule_type: 'daily', schedule_time: '09:00', client_workspace_id: OWN_BRAND }))],
]
const VIDEO_POSTS: Array<[string, () => Promise<Response>]> = [
  ['save a post draft of an own video', () => draftVideoPost(send({ draft: {} }, 'PATCH'), ctx({ id: MINE }))],
  ['post an own video', () => postVideo(send({}), ctx({ id: MINE }))],
]

const GUESTS: Array<[string, Person]> = [
  ['an invited guest', { allowlisted: true }],
  ['a coworker by email domain', { allowlisted: true, email: 'colleague@client.co' }],
]

function become(person: Person) {
  h.person = person as Row
}
const on = () => vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', 'true')

const image = (rowId: string, owner: string, extra: Row = {}): Row => ({
  id: rowId, publisher_id: owner, status: 'completed', deleted_at: null, client_workspace_id: null,
  storage_path: `${owner}/${rowId}.png`, image_url: `${STORAGE}/storage/v1/object/public/ai-generated-images/${owner}/${rowId}.png`, ...extra,
})
const video = (rowId: string, owner: string, extra: Row = {}): Row => ({
  id: rowId, publisher_id: owner, status: 'completed', client_workspace_id: null, duration_sec: 5, storage_provider: 'supabase',
  storage_path: `${owner}/${rowId}.mp4`, video_url: null, options: {}, model: 'kling-v3', ...extra,
})
const voice = (rowId: string, owner: string, extra: Row = {}): Row => ({
  id: rowId, publisher_id: owner, client_workspace_id: null, name: 'V', status: 'ready', provider_adapter: 'qwen_tts_legacy',
  provider_status: 'ok', dashscope_voice_id: `v-${rowId}`, dashscope_model: 'qwen3-tts-vc-2026-01-22', voice_clone_billing_id: null,
  ref_audio_path: null, ref_audio_bucket: null, ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STORAGE)
  for (const name of ['NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'AUDIO_STUDIO_MUSIC_ENABLED', 'AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'AUDIO_STUDIO_IMAGE_MODE_ENABLED', 'AI_VIDEO_AUTO_ROUTER_ENABLED']) vi.stubEnv(name, 'true')
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ALLOWLIST', '*')
  h.writes = []
  h.rpcs = []
  h.removed = []
  h.copied = []
  h.downloaded = []
  h.failTable = ''
  const ws = (wid: string, createdBy: string, extra: Row = {}): Row => ({
    id: wid, created_by: createdBy, workspace_kind: 'standard', archived_at: null, is_personal: false, origin: 'mission_control',
    billing_publisher_id: null, onboarding_status: 'onboarded', name: 'B', ...extra,
  })
  h.tables = {
    client_workspaces: [
      ws(REVIEWED, OTHER, { origin: 'chat', billing_publisher_id: OTHER }),
      ws(OWN_BRAND, ME, { origin: 'chat' }),
      ws(STRANGER, OTHER, { origin: 'chat' }),
      ws(OTHER_PAYS, ME, { origin: 'chat', billing_publisher_id: OTHER }),
      ws(A47_PAYS, ME),
      ws(OWN_AND_REVIEWED, ME, { origin: 'chat' }),
      ws(PERSONAL, ME, { is_personal: true }),
      ws(REVIEWED_MIXED, ME, { origin: 'chat' }),
      ws(OWN_MIXED, ME, { origin: 'chat' }),
    ],
    publishers: [{ id: ME, is_staff: false }, { id: OTHER, is_staff: false }],
    ai_image_generations: [
      image(MINE, ME), image(THEIRS, OTHER),
      image(MINE_FILED_REVIEWED, ME, { client_workspace_id: REVIEWED }),
      image(MINE_FILED_OWN, ME, { client_workspace_id: OWN_BRAND }),
      // The row is mine; the file it names is the reviewed brand's private picture.
      image(MINE_FORGED, ME, {
        image_url: `${STORAGE}/storage/v1/object/public/brand-kit-assets/${REVIEWED}/logo.png`,
        storage_path: `${ME}/../${OTHER}/secret.png`,
      }),
    ],
    ai_video_generations: [
      video(MINE, ME), video(THEIRS, OTHER),
      video(MINE_FILED_REVIEWED, ME, { client_workspace_id: REVIEWED }),
      video(MINE_FILED_OWN, ME, { client_workspace_id: OWN_BRAND }),
      video(MINE_FORGED, ME, {
        storage_path: `${OTHER}/ad.mp4`,
        options: { firstFrameUrl: `${STORAGE}/storage/v1/object/public/ai_videos/${OTHER}/uploads/f.png`, referenceUrls: [`${STORAGE}/storage/v1/object/public/ai_videos/${ME}/uploads/mine.png`] },
      }),
    ],
    cloned_voices: [
      voice(MINE, ME), voice(THEIRS, OTHER),
      voice(MINE_FILED_REVIEWED, ME, { client_workspace_id: REVIEWED }),
      voice(id(6), OTHER, { client_workspace_id: REVIEWED }),
      voice(id(7), OTHER, { client_workspace_id: OWN_BRAND }),
    ],
    content_outputs: [{
      id: id(71), run_id: 'run-1', review_status: 'pending', client_workspace_id: REVIEWED, content: {}, carousel_copy: null, hero_image: null,
      runs: { publisher_id: OTHER, metadata: {}, format_specs: { spec_name: 'carousel' } },
    }],
    ai_voice_generations: [{ id: THEIRS, publisher_id: OTHER, status: 'completed', storage_path: `${OTHER}/v.mp3` }],
    music_generations: [{ id: THEIRS, publisher_id: OTHER, status: 'completed' }],
    audio_scene_generations: [{ id: THEIRS, publisher_id: OTHER, status: 'completed' }],
    audio_scene_assets: [{ id: THEIRS, publisher_id: OTHER }],
    power_studio_projects: [{ id: THEIRS, publisher_id: OTHER }],
    api_keys: [
      { id: THEIRS, publisher_id: OTHER, revoked_at: null },
      { id: MINE, publisher_id: ME, revoked_at: null, key_hash: createHash('sha256').update(API_KEY).digest('hex'), scopes: ['media:read', 'media:write'] },
    ],
  }
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
})
afterEach(() => vi.unstubAllEnvs())

const bodyOf = async (res: Response) => (await res.json().catch(() => ({}))) as { error?: string; message?: string }

/** Nothing this request wrote, charged, copied, read or removed may belong to anyone else. */
function expectOnlyMine() {
  const acted = JSON.stringify([h.writes, h.rpcs, h.removed, h.copied, h.downloaded])
  expect(acted).not.toContain(OTHER)
  expect(JSON.stringify(h.writes)).not.toContain(REVIEWED)
  for (const write of h.writes) {
    if ('publisher_id' in write.filters) expect(write.filters.publisher_id).toBe(ME)
  }
  for (const rpc of h.rpcs) {
    if ('p_publisher_id' in rpc.args) expect(rpc.args.p_publisher_id).toBe(ME)
  }
}
const spent = () => h.rpcs.filter(({ name }) => /deduct|reserve|queue|create_|claim/.test(name))

describe('the switch', () => {
  it.each(['', 'false', '1', 'TRUE', ' true', 'true\n', undefined])('%j is off', (value) => {
    vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', value as string)
    expect(guestOwnAccountEnabled()).toBe(false)
  })
  it('only exactly "true" is on', () => {
    on()
    expect(guestOwnAccountEnabled()).toBe(true)
  })
  it('opens only a gate that asked for the own-account scope', async () => {
    become({ allowlisted: true })
    on()
    expect(await forbidExternalUser(ME, 'own_account')).toBeNull()
    expect(await forbidIfLimited(service as never, ME, 'own_account')).toBeNull()
    expect((await forbidExternalUser(ME))?.status).toBe(403)
    expect((await forbidIfLimited(service as never, ME))?.status).toBe(403)
  })
})

describe.each(GUESTS)('%s, switch off', (_who, person) => {
  beforeEach(() => become(person))

  it.each(CLASS_A)('may not %s', async (_name, call) => {
    const res = await call()
    expect(res.status).toBe(403)
    const body = await bodyOf(res)
    expect([EXTERNAL_REVIEW_ONLY_MESSAGE, 'Content generation is not available for limited access users']).toContain(body.message)
    expect(h.writes).toEqual([])
    expect(spent()).toEqual([])
  })

  it.each(CLASS_B)('may not %s, even their own', async (_name, call) => {
    const res = await call(MINE)
    // A row they do not have answers 404 where the route looks it up before the gate.
    expect([403, 404]).toContain(res.status)
    expect(h.writes).toEqual([])
    expect(h.removed).toEqual([])
    expect(spent()).toEqual([])
  })
})

describe.each(GUESTS)('%s, switch on', (_who, person) => {
  beforeEach(() => {
    become(person)
    on()
  })

  it.each(CLASS_A)('may %s, on their own account only', async (_name, call) => {
    const res = await call()
    expect((await bodyOf(res)).error).not.toBe('Forbidden')
    expect(res.status).not.toBe(403)
    expect(res.status).not.toBe(503)
    expectOnlyMine()
  })

  it.each(CLASS_B)('may not %s of another account with its id', async (_name, call) => {
    const res = await call(THEIRS)
    expect([400, 403, 404]).toContain(res.status)
    expect(h.writes.filter(({ filters }) => filters.id === THEIRS && filters.publisher_id !== ME)).toEqual([])
    expect(spent()).toEqual([])
    expectOnlyMine()
  })

  it.each(CLASS_C)('may still not %s', async (_name, call) => {
    const res = await call()
    expect(res.status).toBe(403)
    expect(h.writes).toEqual([])
    expect(spent()).toEqual([])
  })

  it.each(VIDEO_POSTS)('may still not %s', async (_name, call) => {
    const res = await call()
    expect(res.status).toBe(403)
    expect((await bodyOf(res)).message).toBe(GUEST_OWN_ACCOUNT_MESSAGE)
    expect(h.writes).toEqual([])
  })
})

describe('a failed access lookup', () => {
  it.each(['', 'true'])('refuses with a retryable 503, switch %j', async (value) => {
    vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', value)
    become({ lookupFails: true })
    for (const [name, call] of CLASS_A) {
      const res = await call()
      expect(res.status, name).toBe(503)
      expect((await bodyOf(res)).message, name).toBe(ACCESS_CHECK_UNAVAILABLE_MESSAGE)
    }
    expect(h.writes).toEqual([])
    expect(spent()).toEqual([])
  })
})

describe.each(['', 'true'])('everyone else, switch %j', (value) => {
  beforeEach(() => vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', value))
  it.each(CLASS_A)('a customer may %s', async (_name, call) => {
    become({})
    expect((await call()).status).not.toBe(403)
  })
  it.each(CLASS_A)('staff may %s', async (_name, call) => {
    become({ staff: true, allowlisted: true })
    expect((await call()).status).not.toBe(403)
  })
})

describe('what counts as a guest\'s own workspace', () => {
  const check = (workspaceId: string) => checkGuestWorkspace(service as never, ME, workspaceId)
  it.each([
    ['a brand they made in chat', OWN_BRAND, 'clear'],
    ['their personal workspace', PERSONAL, 'clear'],
    ['a brand they review', REVIEWED, 'refused'],
    ['somebody else\'s brand', STRANGER, 'refused'],
    ['a workspace another account pays for', OTHER_PAYS, 'refused'],
    ['a workspace A47 pays for', A47_PAYS, 'refused'],
    ['a workspace they made and also review', OWN_AND_REVIEWED, 'refused'],
    ['a workspace that does not exist', id(80), 'refused'],
  ])('%s', async (_name, workspaceId, expected) => {
    become({ allowlisted: true })
    on()
    expect(await check(workspaceId)).toBe(expected)
  })
  it.each([
    ['upper case', REVIEWED_MIXED.toUpperCase(), 'refused'],
    ['mixed case', REVIEWED_MIXED.replace('abcd', 'aBcD'), 'refused'],
    ['as stored', REVIEWED_MIXED, 'refused'],
    ['their own, upper case', OWN_MIXED.toUpperCase(), 'clear'],
  ])('letter case does not hide a brand they also review: %s', async (_name, workspaceId, expected) => {
    become({ allowlisted: true })
    on()
    expect(await check(workspaceId)).toBe(expected)
  })
  it('an archived brand is not theirs to use', async () => {
    become({ allowlisted: true })
    on()
    h.tables.client_workspaces!.find((row) => row.id === OWN_BRAND)!.archived_at = '2026-11-01'
    expect(await check(OWN_BRAND)).toBe('refused')
  })
  it('a failed read is unknown, never clear', async () => {
    become({ allowlisted: true })
    on()
    h.failTable = 'client_workspaces'
    expect(await check(OWN_BRAND)).toBe('unknown')
    become({ lookupFails: true })
    expect(await check(OWN_BRAND)).toBe('unknown')
  })
  it('adds no limit for anyone else, or with the switch off', async () => {
    become({})
    on()
    expect(await check(A47_PAYS)).toBe('clear')
    become({ staff: true })
    expect(await check(REVIEWED)).toBe('clear')
    become({ allowlisted: true })
    vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', '')
    h.rpcs = []
    expect(await check(REVIEWED)).toBe('clear')
    expect(h.rpcs).toEqual([]) // no lookup at all: today's behaviour, untouched
  })
})

describe('a reviewed brand\'s files never reach a guest\'s own work', () => {
  beforeEach(() => {
    become({ allowlisted: true })
    on()
  })

  it('a picture or video of theirs filed under the reviewed brand is refused; one under their own brand is not', async () => {
    for (const table of ['ai_image_generations', 'ai_video_generations', 'cloned_voices'] as const) {
      expect(await checkGuestGeneration(service as never, ME, table, MINE)).toBe('clear')
      expect(await checkGuestGeneration(service as never, ME, table, MINE_FILED_REVIEWED)).toBe('refused')
      expect(await checkGuestGeneration(service as never, ME, table, [MINE, MINE_FILED_REVIEWED])).toBe('refused')
    }
    expect(await checkGuestGeneration(service as never, ME, 'ai_video_generations', MINE_FILED_OWN)).toBe('clear')
    h.failTable = 'ai_video_generations'
    expect(await checkGuestGeneration(service as never, ME, 'ai_video_generations', MINE)).toBe('unknown')
  })

  const FILED: Array<[string, () => Promise<Response>]> = [
    ['delete an image', () => deleteImage(send({}, 'DELETE'), ctx({ id: MINE_FILED_REVIEWED }))],
    ['edit an image', () => editImage(sendExact(EDIT), ctx({ id: MINE_FILED_REVIEWED }))],
    ['split an image', () => splitImage(send({ requestKey: id(61) }), ctx({ id: MINE_FILED_REVIEWED }))],
    ['reuse an image as a reference', () => uploadReference(send({ sourceImageId: MINE_FILED_REVIEWED }))],
    ['reuse an image as a frame', () => uploadFrame(send({ sourceImageId: MINE_FILED_REVIEWED }))],
    ['delete a video', () => deleteVideo(send({}, 'DELETE'), ctx({ id: MINE_FILED_REVIEWED }))],
    ['extend a video', () => extendSource(send({}), ctx({ id: MINE_FILED_REVIEWED }))],
    ['promote a video', () => promote(send({}), ctx({ id: MINE_FILED_REVIEWED }))],
    ['open a video in Power Studio', () => extendCanvas(send({ generationId: MINE_FILED_REVIEWED, addedSeconds: 5 }))],
    ['name a video', () => saveMetadata(send({ displayName: 'x' }, 'PATCH'), ctx({ type: 'video', id: MINE_FILED_REVIEWED }))],
    ['favourite a picture', () => saveMetadata(send({ isFavorite: true }, 'PATCH'), ctx({ type: 'image', id: MINE_FILED_REVIEWED }))],
  ]
  it.each(FILED)('refuses to %s filed under the reviewed brand', async (_name, call) => {
    const res = await call()
    expect(res.status).toBe(403)
    expect((await bodyOf(res)).message).toBe(GUEST_OWN_ACCOUNT_MESSAGE)
    expect(h.writes).toEqual([])
    expect(h.removed).toEqual([])
    expect(h.copied).toEqual([])
    expect(spent()).toEqual([])
    expect(layerQueued).not.toHaveBeenCalled()
  })

  it.each([
    ['reframe', () => resolveReframeSource(service as never, ME, { generationId: MINE_FILED_REVIEWED })],
    ['upscale', () => resolveUpscaleSource(service as never, ME, { generationId: MINE_FILED_REVIEWED })],
    ['cut out a video', () => resolveRemovalSource(service as never, ME, { kind: 'video', generationId: MINE_FILED_REVIEWED })],
    ['cut out a picture', () => resolveRemovalSource(service as never, ME, { kind: 'image', generationId: MINE_FILED_REVIEWED })],
  ])('cannot %s one, and can do it to their own', async (name, call) => {
    await expect(call()).rejects.toMatchObject({ status: 404 })
    if (name === 'reframe') expect(await resolveReframeSource(service as never, ME, { generationId: MINE })).toMatchObject({ generationId: MINE })
  })

  it('cannot cancel one, and can cancel their own', async () => {
    for (const row of h.tables.ai_video_generations!) row.status = 'pending'
    const refundVideo = vi.fn(async () => true)
    const cancel = (videoId?: string) => cancelOwnedGeneration(service as never, ME, { id: videoId }, { refundVideo, drain: async () => undefined })
    expect(await cancel(MINE_FILED_REVIEWED)).toMatchObject({ kind: 'missing' })
    // The only unfinished job, with no id named.
    h.tables.ai_video_generations = h.tables.ai_video_generations!.filter((row) => row.id === MINE_FILED_REVIEWED)
    expect(await cancel()).toMatchObject({ kind: 'missing' })
    h.tables.ai_video_generations = [video(MINE, ME, { status: 'pending', client_workspace_id: OWN_BRAND, options: {}, storage_path: null })]
    h.failTable = 'client_workspaces'
    expect(await cancel(MINE)).toMatchObject({ kind: 'unavailable' })
    expect(h.writes).toEqual([])
    expect(refundVideo).not.toHaveBeenCalled()
    h.failTable = ''
    expect(await cancel(MINE)).toMatchObject({ kind: 'refunded' })
  })

  // Known limit, not a promise: the tag is on the guest's own row and they can clear it (ENG-2374).
  it('a guest who cleared the tag on their own row is not stopped by this check', async () => {
    h.tables.ai_video_generations!.find((row) => row.id === MINE_FILED_REVIEWED)!.client_workspace_id = null
    expect(await checkGuestGeneration(service as never, ME, 'ai_video_generations', MINE_FILED_REVIEWED)).toBe('clear')
  })

  it.each([
    ['reframe', () => resolveReframeSource(service as never, ME, { generationId: MINE_FILED_OWN })],
    ['upscale', () => resolveUpscaleSource(service as never, ME, { generationId: MINE_FILED_OWN })],
    ['cut out a video', () => resolveRemovalSource(service as never, ME, { kind: 'video', generationId: MINE_FILED_OWN })],
    ['cut out a picture', () => resolveRemovalSource(service as never, ME, { kind: 'image', generationId: MINE_FILED_OWN })],
  ])('a failed lookup is a retryable 503, not "not found": %s', async (_name, call) => {
    h.failTable = 'client_workspaces'
    await expect(call()).rejects.toMatchObject({ status: 503, message: ACCESS_CHECK_UNAVAILABLE_MESSAGE })
    // A customer has no such check, so the same broken table does not reach them.
    become({})
    if (_name === 'reframe') expect(await call()).toMatchObject({ generationId: MINE_FILED_OWN })
  })
  it('a failed lookup is a 503 for a board clip, a cloned voice and a library name too', async () => {
    h.failTable = 'client_workspaces'
    expect(await copyOwnVideoToUploads({ supabase: service as never, service: service as never, userId: ME, generationId: MINE_FILED_OWN })).toMatchObject({ ok: false, status: 503 })
    expect((await saveMetadata(send({ displayName: 'x' }, 'PATCH'), ctx({ type: 'video', id: MINE_FILED_OWN }))).status).toBe(503)
    h.tables.cloned_voices!.push(voice(id(8), ME, { client_workspace_id: OWN_BRAND }))
    expect((await speak(sendExact({ text: 'Hello there', voice: { type: 'clone', cloneId: id(8) }, generationId: id(91) }))).status).toBe(503)
    Object.assign(h.tables.cloned_voices!.find((row) => row.id === id(8))!, { ref_audio_path: `${ME}/a.wav`, ref_audio_bucket: 'voice-clone-samples' })
    await expect(resolveAndSnapshotAudioSceneInputs({ userId: ME, generationId: id(92), sourceMode: 'text', references: [{ referenceKey: `cloned-voice:${id(8)}`, clipStartSeconds: 0, clipDurationSeconds: 5 }], imageAssetId: null } as never))
      .rejects.toMatchObject({ status: 503 })
    expect(h.writes).toEqual([])
    expect(spent()).toEqual([])
  })

  it('cannot use one as a chat-tool reference or a board clip', async () => {
    expect(await resolveMcpImageReferences(ME, [MINE_FILED_REVIEWED])).toMatchObject({ ok: false })
    expect(await resolveMcpVideoReferences(ME, [{ id: MINE_FILED_REVIEWED, role: 'first_frame' }], 'seedance-2-5')).toEqual({ ok: false, message: 'That file is not in this library.' })
    expect(await copyOwnVideoToUploads({ supabase: service as never, service: service as never, userId: ME, generationId: MINE_FILED_REVIEWED })).toMatchObject({ ok: false, status: 404 })
    expect(h.copied).toEqual([])
  })

  // `image_url` and `storage_path` are writable on the guest's own row through Supabase.
  it('cannot edit or split a picture whose stored address was rewritten to the brand\'s private file', async () => {
    const forged = String(h.tables.ai_image_generations!.find((row) => row.id === MINE_FORGED)!.image_url)
    expect(await checkGuestPictureSource(service as never, ME, forged)).toBe('refused')
    expect((await splitImage(send({ requestKey: id(61) }), ctx({ id: MINE_FORGED }))).status).toBe(403)
    expect(layerQueued).not.toHaveBeenCalled()
    expect((await editImage(sendExact(EDIT), ctx({ id: MINE_FORGED }))).status).toBe(422)
    expect(spent()).toEqual([])
  })
  it('may split a picture in their own folder', async () => {
    expect((await splitImage(send({ requestKey: id(61) }), ctx({ id: MINE }))).status).toBe(202)
    expect(layerQueued).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ publisherId: ME, sourceImageGenerationId: MINE }))
  })

  it.each([['a frame', uploadFrame], ['a reference', uploadReference]] as const)('cannot climb out of their folder with a rewritten path when reusing %s', async (_name, route) => {
    h.tables.ai_image_generations!.find((row) => row.id === MINE_FORGED)!.image_url = null
    const res = await route(send({ sourceImageId: MINE_FORGED }))
    expect(res.status).toBe(404)
    expect(h.downloaded).toEqual([])
  })

  it('deleting a video removes only files in their own folder', async () => {
    const res = await deleteVideo(send({}, 'DELETE'), ctx({ id: MINE_FORGED }))
    expect(res.status).toBe(200)
    expect(h.removed.length).toBeGreaterThan(0)
    for (const file of h.removed) expect(file.startsWith(`ai_videos/${ME}/`), file).toBe(true)
  })
})

describe('voices', () => {
  beforeEach(() => {
    become({ allowlisted: true })
    on()
  })
  it.each([
    ['their own', voice(MINE, ME), 'clear'],
    ['their own, filed under a brand they own', voice(MINE, ME, { client_workspace_id: OWN_BRAND }), 'clear'],
    ['their own, filed under a brand they review', voice(MINE, ME, { client_workspace_id: REVIEWED }), 'refused'],
    ['the reviewed brand\'s (the resolver admits them to that brand)', voice(id(6), OTHER, { client_workspace_id: REVIEWED }), 'refused'],
    ['somebody else\'s in their own brand', voice(id(7), OTHER, { client_workspace_id: OWN_BRAND }), 'refused'],
  ])('%s: %s', async (_name, row, expected) => {
    expect(await checkGuestVoice(service as never, ME, row as Row)).toBe(expected)
  })

  it('cannot file a new voice under a brand they review, and nothing is uploaded or reserved', async () => {
    const res = await cloneVoice(cloneForm({ client_workspace_id: REVIEWED }))
    expect(res.status).toBe(403)
    expect(h.writes).toEqual([])
    expect(spent()).toEqual([])
  })
  it('may start one for themselves', async () => {
    const res = await cloneVoice(cloneForm())
    expect(res.status).not.toBe(403)
    expect(h.writes[0]).toMatchObject({ table: 'cloned_voices', kind: 'insert', values: { publisher_id: ME, client_workspace_id: null } })
  })

  it.each([id(6), THEIRS, MINE_FILED_REVIEWED])('cannot make a voiceover with voice %s', async (cloneId) => {
    const res = await speak(sendExact({ text: 'Hello there', voice: { type: 'clone', cloneId }, generationId: id(90) }))
    expect([400, 404]).toContain(res.status)
    expect(spent()).toEqual([])
    expect(h.writes).toEqual([])
  })
  it.each([id(6), MINE_FILED_REVIEWED])('cannot rename, delete or refresh voice %s', async (voiceId) => {
    expect((await renameVoice(send({ name: 'Hi' }, 'PATCH'), ctx({ id: voiceId }))).status).toBe(404)
    expect((await deleteVoice(send({}, 'DELETE'), ctx({ id: voiceId }))).status).toBe(404)
    expect((await refreshVoice(send({}), ctx({ id: voiceId }))).status).toBe(404)
    expect(h.writes).toEqual([])
  })
  it('may rename their own', async () => {
    expect((await renameVoice(send({ name: 'Hi' }, 'PATCH'), ctx({ id: MINE }))).status).toBe(200)
    expectOnlyMine()
  })
})

describe('videos', () => {
  it('the cookie route opens the shared gate; a background start (automation, remake, Bearer) never does', async () => {
    become({ allowlisted: true })
    on()
    const background = await runPublisherVideoPost(sendExact(VIDEO), ME)
    const own = await makeVideo(sendExact(VIDEO))
    expect(background.status).toBe(403)
    expect(await bodyOf(background)).toMatchObject({ error: 'Forbidden' })
    expect(own.status).not.toBe(403)
    expectOnlyMine()
  })
  it('switch off: refused in both', async () => {
    become({ allowlisted: true })
    expect((await makeVideo(sendExact(VIDEO))).status).toBe(403)
    expect((await runPublisherVideoPost(sendExact(VIDEO), ME, { guestOwnAccount: true })).status).toBe(403)
    expect(h.writes).toEqual([])
  })
  it('a reference must be an own upload, whatever the body says', async () => {
    become({ allowlisted: true })
    on()
    const theirs = `${STORAGE}/storage/v1/object/public/ai_videos/${OTHER}/uploads/secret.png`
    const brand = `${STORAGE}/storage/v1/object/public/brand-kit-assets/${REVIEWED}/logo.png`
    for (const url of [theirs, brand]) {
      expect((await makeImage(sendExact({ prompt: 'x', model: 'gpt-image-2.5-flare', reference_image_urls: [url] }))).status).toBe(400)
      expect((await makeVideo(sendExact({ prompt: 'x', model: 'seedance-2-0', options: { duration: 5, firstFrameUrl: url } }))).status).toBe(400)
    }
    expect(h.writes).toEqual([])
    expect(spent()).toEqual([])
  })
})

describe('chat tools with a guest\'s own key', () => {
  const tool = async (name: string, args: Row) => {
    const res = await mcp(new Request('http://localhost/api/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }))
    return res.text()
  }
  const SPEND: Array<[string, Row]> = [
    ['start_image', { prompt: 'a cat', library: true }],
    ['start_video', { prompt: 'a cat', library: true }],
    ['start_speech', { text: 'hello' }],
    ['start_sound_scene', { prompt: 'rain' }],
    ['check_ad', { mediaId: MINE }],
  ]

  it.each(SPEND)('switch off: %s still cannot spend with an old key', async (name, args) => {
    become({ allowlisted: true })
    expect(await tool(name, args)).toContain('cannot spend usage')
    expect(spent()).toEqual([])
  })
  it.each(SPEND)('switch on: %s is no longer refused for being a guest', async (name, args) => {
    become({ allowlisted: true })
    on()
    expect(await tool(name, args)).not.toContain('cannot spend usage')
    expectOnlyMine()
  })
  it.each([...SPEND.map(([name]) => name), 'make_ad', 'plan_ad', 'my_brand', 'estimate_video_cost', 'set_up_brand_voice', 'archive_brand'])(
    'switch on: %s naming a brand they review is refused before the tool runs',
    async (name) => {
      become({ allowlisted: true })
      on()
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
      for (const key of ['workspaceId', 'workspace_id']) {
        expect(await tool(name, { prompt: 'x', productUrl: 'https://a.co', [key]: REVIEWED })).toContain(GUEST_WORKSPACE_REFUSAL)
      }
      expect(h.writes.filter(({ table }) => table !== 'api_keys')).toEqual([])
      expect(spent()).toEqual([])
    },
  )
  it.each([STRANGER, OTHER_PAYS, A47_PAYS, OWN_AND_REVIEWED, id(81)])('nor somebody else\'s, nor one they own but do not pay for, also review, or that does not exist (%s)', async (workspaceId) => {
    become({ allowlisted: true })
    on()
    expect(await tool('make_ad', { productUrl: 'https://a.co', workspaceId })).toContain(GUEST_WORKSPACE_REFUSAL)
  })
  it('their own brand passes the gate', async () => {
    become({ allowlisted: true })
    on()
    expect(await tool('my_brand', { workspaceId: OWN_BRAND })).not.toContain(GUEST_WORKSPACE_REFUSAL)
  })
  it('a failed lookup is refused, try again', async () => {
    become({ lookupFails: true })
    on()
    expect(await tool('make_ad', { productUrl: 'https://a.co', workspaceId: OWN_BRAND })).toContain(GUEST_WORKSPACE_RETRY)
  })
  it.each([['a customer', {}], ['staff', { staff: true }]] as const)('%s is not limited by it', async (_who, person) => {
    become(person)
    on()
    expect(await tool('my_brand', { workspaceId: REVIEWED })).not.toContain(GUEST_WORKSPACE_REFUSAL)
  })
  it('staff tools stay refused', async () => {
    become({ allowlisted: true })
    on()
    for (const name of ['post_it', 'create_automation', 'run_automation', 'scan_trending', 'research_topic']) {
      expect(await tool(name, {}), name).toContain('only available to A47 staff')
    }
  })
  it('finds a workspace id wherever it is named', () => {
    expect(workspaceIdsIn({ workspaceId: 'a', brief: { workspace_id: 'b', list: [{ clientWorkspaceId: 'c' }] }, workspaceIds: ['d', 'e'], client_workspace_id: 'f', note: 'g' }))
      .toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })
  const PLAN = { template: 'reveal', style: 'bold-motion', product: 'Cold bottle', goal: 'sales' }
  const ENHANCE: Row = { ...PLAN, confirmedUsageCents: 27, quoteId: id(95) }
  const onlyBrand = (workspaceId: string) => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    h.tables.client_workspaces = h.tables.client_workspaces!.filter((row) => row.id === workspaceId)
  }
  const keptPlan = () => h.writes.find(({ values }) => (values as Row | undefined)?.plan)?.values as Row | undefined

  it.each([
    ['one they also review', OWN_AND_REVIEWED, null],
    ['one they do not pay for', OTHER_PAYS, null],
    ['their own', OWN_BRAND, OWN_BRAND],
  ])('plan_ad with no brand named: their only brand is %s', async (_name, only, filed) => {
    become({ allowlisted: true })
    on()
    onlyBrand(only)
    const text = await tool('plan_ad', { ...PLAN, enhance: false })
    expect(text).toContain('prompt')
    expect(keptPlan()).toMatchObject({ publisher_id: ME, client_workspace_id: filed })
    expect(text.includes('For B.')).toBe(filed !== null)
  })
  it('plan_ad with no brand named and a failed lookup: try again, nothing kept', async () => {
    become({ lookupFails: true })
    on()
    onlyBrand(OWN_BRAND)
    const text = await tool('plan_ad', { ...PLAN, enhance: false })
    expect(text).toMatch(/could not be (checked|read) just now/)
    expect(keptPlan()).toBeUndefined()
  })
  it('a customer\'s only brand is picked as before, whoever pays', async () => {
    become({})
    on()
    onlyBrand(OTHER_PAYS)
    await tool('plan_ad', { ...PLAN, enhance: false })
    expect(keptPlan()).toMatchObject({ client_workspace_id: OTHER_PAYS })
  })

  it.each([['', true], ['true', false]])('plan_ad Enhance is a charge: switch %j', async (value, refused) => {
    become({ allowlisted: true })
    vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', value)
    expect((await tool('plan_ad', ENHANCE)).includes('cannot spend usage')).toBe(refused)
    expectOnlyMine()
    // The plan and the quote stay free.
    expect(await tool('plan_ad', { ...PLAN, enhance: false })).not.toContain('cannot spend usage')
  })
  it('a read-only key cannot say yes to Enhance, alone or inside a batch', async () => {
    become({})
    h.tables.api_keys!.find((row) => row.id === MINE)!.scopes = ['media:read']
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_ad', arguments: ENHANCE } }
    for (const body of [call, [call], [{ jsonrpc: '2.0', id: 2, method: 'tools/list' }, call]]) {
      const res = await mcp(new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify(body),
      }))
      expect(res.status).toBe(403)
      expect(await res.text()).toContain('insufficient_scope')
    }
    expect(spent()).toEqual([])
  })

  it.each([
    ['a brand they now only review', REVIEWED, PLAN_FOR_REVIEWED_BRAND],
    ['a brand they made and now review', OWN_AND_REVIEWED, PLAN_FOR_REVIEWED_BRAND],
    ['their own brand', OWN_BRAND, null],
  ])('start_video with a plan saved for %s', async (_name, workspaceId, refusal) => {
    become({ allowlisted: true })
    on()
    const start = vi.fn(async () => ({ text: 'quote' }))
    const run = (who: Person = { allowlisted: true }) => {
      become(who)
      return startVideoForBrand(service as never, ME, { prompt: 'x', library: true, planId: id(96) } as never, {
        start: start as never,
        loadPlan: (async () => ({ id: id(96), workspaceId, brief: {}, plan: { medium: 'video', beats: [] }, prompts: { plan: 'x', enhanced: null } })) as never,
      })
    }
    const result = await run()
    if (refusal) {
      expect(result).toEqual({ text: refusal, error: true })
      expect(start).not.toHaveBeenCalled()
    } else {
      expect(start).toHaveBeenCalledOnce()
    }
    h.failTable = 'client_workspaces'
    start.mockClear()
    expect(await run()).toEqual({ text: GUEST_WORKSPACE_RETRY, error: true })
    expect(start).not.toHaveBeenCalled()
    // Not a guest: no such check, so the broken table is not read.
    await run({})
    expect(start).toHaveBeenCalledOnce()
  })
  it('naming a brand they also review in capitals is refused, as in small letters', async () => {
    become({ allowlisted: true })
    on()
    for (const workspaceId of [REVIEWED_MIXED, REVIEWED_MIXED.toUpperCase()]) {
      expect(await tool('make_ad', { productUrl: 'https://a.co', workspaceId })).toContain(GUEST_WORKSPACE_REFUSAL)
      expect(await chooseAdBrandWorkspace(service as never, ME, workspaceId)).toMatchObject({ ok: false, reason: 'refused' })
    }
  })
  it('cancel_generation does not touch a job filed under a brand they review', async () => {
    become({ allowlisted: true })
    on()
    h.tables.ai_video_generations!.find((row) => row.id === MINE_FILED_REVIEWED)!.status = 'pending'
    expect(await tool('cancel_generation', { id: MINE_FILED_REVIEWED })).toContain('That job was not found.')
    expect(h.writes.filter(({ table }) => table === 'ai_video_generations')).toEqual([])
  })
  it('make_ad and start_video refuse a brand that is not their own even when the tool picked it', async () => {
    become({ allowlisted: true })
    on()
    expect(await chooseAdBrandWorkspace(service as never, ME, OTHER_PAYS)).toMatchObject({ ok: false, reason: 'refused' })
    expect(await chooseAdBrandWorkspace(service as never, ME, REVIEWED)).toMatchObject({ ok: false, reason: 'refused' })
    expect(await chooseAdBrandWorkspace(service as never, ME, OWN_BRAND)).toMatchObject({ ok: true, workspaceId: OWN_BRAND })
    vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', '')
    expect(await chooseAdBrandWorkspace(service as never, ME, OTHER_PAYS)).toMatchObject({ ok: true })
  })
})

describe('a guest\'s own brand (add_brand, set_up_brand_voice, archive_brand, my_brand)', () => {
  const NEW_BRAND = 'abababab-2222-4222-8222-abababababab'
  const created: Row[] = []
  let createError: string | null = null
  const rpc = service.rpc
  beforeEach(() => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    created.length = 0
    createError = null
    service.rpc = async (name: string, args: Row) => {
      if (name === 'claim_personal_workspace_as_brand' || name === 'create_brand_workspace') {
        h.rpcs.push({ name, args })
        created.push({ name, ...args })
        if (createError) return { data: null, error: { message: createError } }
        return { data: name === 'create_brand_workspace' ? NEW_BRAND : null, error: null } as never
      }
      return rpc(name, args)
    }
  })
  afterEach(() => { service.rpc = rpc })
  const add = (over: Row = {}) => addBrand(service as never, ME, { name: 'Kettle', ...over } as never, 'https://x')
  const made = () => created.filter(({ name }) => name === 'create_brand_workspace')
  const setRow = (workspaceId: string, over: Row) => Object.assign(h.tables.client_workspaces!.find((row) => row.id === workspaceId)!, over)

  describe('add_brand', () => {
    it.each(GUESTS)('switch off: refused as before for %s', async (_who, person) => {
      become(person)
      expect(await add()).toMatchObject({ ok: false, text: REVIEW_ONLY_CANNOT_ADD })
      expect(created).toEqual([])
    })
    it.each(GUESTS)('switch on: %s makes a customer\'s brand, theirs only', async (_who, person) => {
      become(person)
      on()
      expect(await add({ kind: 'test', p_owner: OTHER, publisherId: OTHER })).toMatchObject({ ok: true, workspaceId: NEW_BRAND })
      for (const call of created) expect(call).toMatchObject({ p_owner: ME, p_is_test: false, p_limit: BRAND_LIMIT })
      expectOnlyMine()
    })
    it('waits for the customer launch like a customer', async () => {
      become({ allowlisted: true })
      on()
      vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
      expect(await add()).toMatchObject({ ok: false, text: CUSTOMER_ADD_NOT_YET })
      expect(created).toEqual([])
    })
    it('has a customer\'s limit', async () => {
      become({ allowlisted: true })
      on()
      createError = 'brand_limit'
      expect(await add()).toMatchObject({ ok: false, text: BRAND_LIMIT_TEXT })
    })
    it('a failed access check makes nothing', async () => {
      become({ lookupFails: true })
      on()
      expect(await add()).toMatchObject({ ok: false, isError: true })
      become({ allowlisted: true })
      h.failTable = 'client_workspaces'
      expect(await add()).toMatchObject({ ok: false, isError: true })
      expect(created).toEqual([])
    })
    it('a personal workspace they were also invited to review is not turned into a brand', async () => {
      become({ allowlisted: true })
      on()
      await add()
      expect(created.map(({ name }) => name)).toEqual(['claim_personal_workspace_as_brand', 'create_brand_workspace'])
      created.length = 0
      setRow(OWN_AND_REVIEWED, { is_personal: true })
      expect(await add()).toMatchObject({ ok: true })
      expect(created.map(({ name }) => name)).toEqual(['create_brand_workspace'])
    })
    it('a name, website and handle like a reviewed client\'s give no access to that client', async () => {
      become({ allowlisted: true })
      on()
      setRow(REVIEWED, { name: 'Client Co', slug: 'client-co', website_url: 'https://client.co' })
      expect(await add({ name: 'Client Co', website: 'client.co' })).toMatchObject({ ok: true, workspaceId: NEW_BRAND })
      expect(made()).toHaveLength(1)
      h.tables.client_workspaces!.push({ ...h.tables.client_workspaces!.find((row) => row.id === OWN_BRAND)!, id: NEW_BRAND, name: 'Client Co', slug: 'client-co-1', website_url: 'https://client.co' })
      expect(await checkGuestWorkspace(service as never, ME, NEW_BRAND)).toBe('clear')
      expect(await checkGuestWorkspace(service as never, ME, REVIEWED)).toBe('refused')
      expect(await archiveBrand(service as never, ME, { workspaceId: REVIEWED, confirm: true })).toMatchObject({ ok: false })
      expect(await runWorkspaceBrand(service as never, ME, { workspaceId: REVIEWED, colors: { primary: '#000000' } })).toMatchObject({ ok: false })
      expect(h.writes).toEqual([])
    })
    it('a customer and staff are unchanged', async () => {
      on()
      become({})
      expect(await add()).toMatchObject({ ok: true })
      expect(created[0]).toMatchObject({ name: 'claim_personal_workspace_as_brand', p_limit: BRAND_LIMIT })
      created.length = 0
      become({ staff: true, allowlisted: true })
      expect(await add({ kind: 'client' })).toMatchObject({ ok: true })
      expect(created).toEqual([expect.objectContaining({ name: 'create_brand_workspace', p_limit: null })])
    })
  })

  /** Every own-brand change, run on a workspace: [name, run, the write it must (not) make]. */
  const archive = vi.fn(async () => ({ status: 'ok', workspaceId: OWN_BRAND, archivedAt: 'now' }))
  const approve = vi.fn(async () => ({ status: 'ok', unlock: 'already_unlocked' }))
  const saveLens = vi.fn(async () => ({ versionId: id(40) }))
  const saveColors = vi.fn(async () => undefined)
  const fileVideos = vi.fn(async () => ({ ok: true, text: 'moved' }))
  const VOICE = { audience: 'a', sound: 'b', avoid: 'c' }
  const VOICE_DRAFT = JSON.stringify({ tone: 'Plain', audience: 'All', topics: ['Tea'], summary: 'S', guide_md: '# Guide' })
  const voiceDeps = (over: Row = {}) => ({
    missionControl: async () => false, claimDraft: async () => true, currentAnswers: async () => ({}), voiceVersions: async () => null,
    readSite: async () => null, saveLens, approve, regen: async () => ({ started: false }), limitsAgain: async () => false, draft: async () => VOICE_DRAFT, ...over,
  }) as never
  const brandDeps = (over: Row = {}) => ({
    ensureKit: async () => id(41), saveColors, fileVideos, readLook: async () => null, readLogo: async () => null, readReferences: async () => null, readAccent: async () => null, ...over,
  }) as never
  const CHANGES: Array<[string, (workspaceId: string) => Promise<{ ok: boolean }>, ReturnType<typeof vi.fn>]> = [
    ['archive_brand', (w) => archiveBrand(service as never, ME, { workspaceId: w, confirm: true }, { archive: archive as never }), archive],
    ['my_brand colours', (w) => runWorkspaceBrand(service as never, ME, { workspaceId: w, colors: { primary: '#112233' } }, brandDeps()), saveColors],
    ['my_brand fileVideos', (w) => runWorkspaceBrand(service as never, ME, { workspaceId: w, fileVideos: [MINE] }, brandDeps()), fileVideos],
  ]

  it.each(CHANGES)('%s works on their own brand, in any letter case, and only there', async (_name, run, write) => {
    become({ allowlisted: true })
    on()
    for (const own of [OWN_BRAND, OWN_MIXED, OWN_MIXED.toUpperCase()]) expect(await run(own), own).toMatchObject({ ok: true })
    expect(write).toHaveBeenCalledTimes(3)
    write.mockClear()
    for (const bad of [REVIEWED, REVIEWED.toUpperCase(), STRANGER, OTHER_PAYS, A47_PAYS, OWN_AND_REVIEWED, REVIEWED_MIXED, REVIEWED_MIXED.toUpperCase(), id(82)]) {
      expect(await run(bad), bad).toMatchObject({ ok: false })
    }
    expect(write).not.toHaveBeenCalled()
    expect(h.writes).toEqual([])
  })
  it.each(CHANGES)('%s: a failed read changes nothing', async (_name, run, write) => {
    become({ allowlisted: true })
    on()
    h.failTable = 'client_workspaces'
    expect(await run(OWN_BRAND)).toMatchObject({ ok: false, isError: true })
    expect(write).not.toHaveBeenCalled()
  })
  it.each(CHANGES)('%s: a guest invited to review their own former brand, or whose brand gets another payer, loses it at the next call', async (_name, run, write) => {
    become({ allowlisted: true })
    on()
    expect(await run(OWN_BRAND)).toMatchObject({ ok: true })
    write.mockClear()
    setRow(OWN_BRAND, { billing_publisher_id: OTHER })
    expect(await run(OWN_BRAND)).toMatchObject({ ok: false })
    setRow(OWN_BRAND, { billing_publisher_id: null, created_by: OTHER })
    expect(await run(OWN_BRAND)).toMatchObject({ ok: false })
    // Still the creator and payer on the row, and now on the review list.
    expect(await run(OWN_AND_REVIEWED)).toMatchObject({ ok: false })
    expect(write).not.toHaveBeenCalled()
  })
  it('switch off: my_brand edits are refused, and archive_brand and the voice are as before', async () => {
    become({ allowlisted: true })
    expect(await runWorkspaceBrand(service as never, ME, { workspaceId: OWN_BRAND, colors: { primary: '#112233' } }, brandDeps())).toMatchObject({ ok: false })
    expect(saveColors).not.toHaveBeenCalled()
    expect(await archiveBrand(service as never, ME, { workspaceId: OTHER_PAYS, confirm: true }, { archive: archive as never })).toMatchObject({ ok: true })
  })

  it('my_brand: the brand changing hands while the logo is read writes nothing', async () => {
    become({ allowlisted: true })
    on()
    const storePicture = vi.fn()
    const result = await runWorkspaceBrand(service as never, ME, { workspaceId: OWN_BRAND, logoUrl: 'https://kettle.co/l.png', colors: { primary: '#112233' } }, brandDeps({
      storePicture,
      readPicture: async () => { setRow(OWN_BRAND, { billing_publisher_id: OTHER }); return { buffer: Buffer.from('x'), mime: 'image/png', ext: 'png' } },
    }))
    expect(result).toMatchObject({ ok: false })
    expect(storePicture).not.toHaveBeenCalled()
    expect(saveColors).not.toHaveBeenCalled()
  })
  it('set_up_brand_voice: own brand only, and not once it changes hands while the voice is drafted', async () => {
    become({ allowlisted: true })
    on()
    const draft = vi.fn(async () => VOICE_DRAFT)
    for (const bad of [REVIEWED, STRANGER, OTHER_PAYS, A47_PAYS, OWN_AND_REVIEWED, REVIEWED_MIXED.toUpperCase()]) {
      expect(await runBrandVoice(service as never, ME, { workspaceId: bad, answers: VOICE }, voiceDeps({ draft })), bad).toMatchObject({ ok: false })
      expect(await runBrandVoice(service as never, ME, { workspaceId: bad, approveVersionId: id(42) }, voiceDeps({ draft })), bad).toMatchObject({ ok: false })
    }
    expect(draft).not.toHaveBeenCalled()
    expect(await runBrandVoice(service as never, ME, { workspaceId: OWN_BRAND, answers: VOICE }, voiceDeps({
      draft: async () => { setRow(OWN_BRAND, { billing_publisher_id: OTHER }); return VOICE_DRAFT },
    }))).toMatchObject({ ok: false, text: expect.stringContaining('not a brand you can set up') })
    expect(saveLens).not.toHaveBeenCalled()
    expect(approve).not.toHaveBeenCalled()
    setRow(OWN_BRAND, { billing_publisher_id: null })
    expect(await runBrandVoice(service as never, ME, { workspaceId: OWN_BRAND, answers: VOICE }, voiceDeps({ draft: async () => VOICE_DRAFT }))).toMatchObject({ ok: true })
    expect(saveLens).toHaveBeenCalledOnce()
  })
  it('set_up_brand_voice: a reviewed client\'s draft version cannot be approved under their own brand', async () => {
    become({ allowlisted: true })
    on()
    h.tables.lenses = [{ id: id(43), client_workspace_id: REVIEWED, lens_type: 'master' }]
    h.tables.lens_versions = [{ id: id(42), lens_id: id(43) }]
    expect(await runBrandVoice(service as never, ME, { workspaceId: OWN_BRAND, approveVersionId: id(42) }, voiceDeps())).toMatchObject({ ok: false })
    expect(approve).not.toHaveBeenCalled()
  })

  const STORED = (name: string, object: string) => `${STORAGE}/storage/v1/object/public/${name}/${object}`
  const LINKS: Array<[string, string, string]> = [
    ['a web link', 'https://kettle.co/logo.png', 'clear'],
    ['their own upload', STORED('ai-generated-images', `${ME}/a.png`), 'clear'],
    ['their brand\'s own asset', STORED('brand-kit-assets', `${OWN_BRAND}/a.png`), 'clear'],
    ['a reviewed client\'s piece', STORED('A47', `Graphic/${id(44)}/1.png`), 'refused'],
    ['a reviewed client\'s logo', STORED('brand-kit-assets', `${REVIEWED}/logo.png`), 'refused'],
    ['somebody else\'s upload', STORED('ai-generated-images', `${OTHER}/a.png`), 'refused'],
    ['a path that climbs out', STORED('ai-generated-images', `${ME}/%2e%2e/${OTHER}/a.png`), 'refused'],
    ['another private bucket', STORED('oauth_tokens', `${ME}/x.json`), 'refused'],
  ]
  it.each(LINKS)('a picture link to %s', async (_name, url, expected) => {
    become({ allowlisted: true })
    on()
    expect(await checkGuestPictureLink(service as never, ME, OWN_BRAND, url)).toBe(expected)
    const readPicture = vi.fn(async () => { throw new Error('stop') })
    for (const input of [{ logoUrl: url }, { addReferenceImage: { url } }]) {
      await runWorkspaceBrand(service as never, ME, { workspaceId: OWN_BRAND, ...input }, brandDeps({ readPicture, referencePicture: { readPicture } }))
    }
    expect(readPicture).toHaveBeenCalledTimes(expected === 'clear' ? 2 : 0)
    become({})
    expect(await checkGuestPictureLink(service as never, ME, OWN_BRAND, url)).toBe('clear')
  })
  it('a library picture filed under a reviewed brand is not a photo for their own', async () => {
    become({ allowlisted: true })
    on()
    const readLibrary = vi.fn(async () => ({ ok: false, message: 'x' }))
    const read = (picked: string) => readReferencePicture(service as never, ME, { kind: 'choice', choice: 1 }, { pickLibrary: (async () => ({ ok: true, id: picked })) as never, readLibrary: readLibrary as never })
    expect(await read(MINE_FILED_REVIEWED)).toMatchObject({ ok: false, text: expect.stringContaining('not in this library') })
    expect(readLibrary).not.toHaveBeenCalled()
    await read(MINE)
    expect(readLibrary).toHaveBeenCalledOnce()
  })
  it('before the customer launch, my_brand changes their personal brand, unless they review it', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    h.tables.brand_kits = [{ id: id(45), client_workspace_id: PERSONAL }]
    const edit = (logoUrl?: string) => runMyBrand(service as never, ME, logoUrl ? { logoUrl } : { voice: 'Plain.' })
    become({ allowlisted: true })
    expect(await edit()).toMatchObject({ ok: false })
    on()
    expect(await edit()).toMatchObject({ ok: true })
    expect(await edit(STORED('A47', `Graphic/${id(44)}/1.png`))).toMatchObject({ ok: false })
    const updates = h.writes.filter(({ table }) => table === 'brand_kits')
    expect(updates).toHaveLength(1)
    expect(updates[0]!.filters).toEqual({ id: id(45) })
    h.tables.client_workspaces = h.tables.client_workspaces!.filter((row) => row.id === OWN_AND_REVIEWED)
    setRow(OWN_AND_REVIEWED, { is_personal: true })
    h.writes = []
    expect(await edit()).toMatchObject({ ok: false })
    expect(h.writes).toEqual([])
  })
  it('a personal workspace that could not be read is never taken for "none"', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    h.tables.brand_kits = [{ id: id(45), client_workspace_id: PERSONAL }]
    become({ allowlisted: true })
    on()
    h.failTable = 'client_workspaces'
    expect(await runMyBrand(service as never, ME, { voice: 'Plain.' })).toMatchObject({ ok: false, text: expect.stringContaining('could not be checked') })
    expect(h.writes).toEqual([])
  })
})

describe('a published showcase card', () => {
  const CARD = id(97)
  const poster = `${STORAGE}/storage/v1/object/public/ai-generated-images/${OTHER}/poster.png`
  const shown = `${STORAGE}/storage/v1/object/public/ai_videos/${OTHER}/shown.png`
  const hidden = `${STORAGE}/storage/v1/object/public/ai_videos/${OTHER}/hidden.png`
  const card = (over: Row = {}): Row => ({
    id: CARD, status: 'published', runnable: true, title: 'Bottle', prompt: 'A bottle', owned_prompt: 'secret rewrite', owned_poster_path: poster,
    reference_image_url: shown, owned_video_url: `${STORAGE}/storage/v1/object/public/ai_videos/${OTHER}/v.mp4`,
    review_video_url: 'https://source.example/v.mp4', settings: { referenceImageUrls: [shown, hidden], sourceVideoUrl: `${STORAGE}/x.mp4` }, ...over,
  })
  const open = async (over: Row = {}, cardId = CARD) => {
    h.tables.showcase_intake = [card(over)]
    const data = new FormData()
    data.set('id', cardId)
    for (const [key, value] of Object.entries(FORGED)) data.set(key, value)
    await openShowcaseCanvas(data)
  }
  const project = () => h.writes.find(({ table }) => table === 'power_studio_projects')?.values as Row | undefined

  it('switch off: refused as before', async () => {
    become({ allowlisted: true })
    await expect(open()).rejects.toThrow('Power Studio is not available for this account')
    expect(h.writes).toEqual([])
  })
  it('switch on: opens as their own project, with only what the card shows', async () => {
    become({ allowlisted: true })
    on()
    await open().catch(() => undefined) // redirect() throws
    expect(project()).toMatchObject({ publisher_id: ME, name: 'Showcase Bottle' })
    const graph = JSON.stringify(project()!.graph_state)
    expect(graph).toContain(poster)
    expect(graph).toContain(shown)
    expect(graph).not.toContain(hidden)
    expect(graph).not.toContain('source.example')
    expect(graph).not.toContain('v.mp4')
    expect(h.downloaded).toEqual([])
    expect(h.copied).toEqual([])
    expect(h.writes.map(({ table }) => table)).toEqual(['power_studio_projects'])
  })
  it('never uses the rewritten prompt, which is not on the card', async () => {
    become({ allowlisted: true })
    on()
    await open({ prompt: '' }).catch(() => undefined)
    expect(JSON.stringify(project()!.graph_state)).not.toContain('secret rewrite')
  })
  it.each([
    ['a card in review', { status: 'preview' }],
    ['a held card', { status: 'held' }],
    ['a pending card', { status: 'pending' }],
    ['a rejected card', { status: 'rejected' }],
    ['a card with no video on Home', { owned_video_url: null }],
    ['a published card that is not on Home', { runnable: false }],
  ])('refuses %s', async (_name, over) => {
    become({ allowlisted: true })
    on()
    await expect(open(over)).rejects.toThrow(/not on Home yet|was rejected/)
    expect(h.writes).toEqual([])
  })
  it('a forged id, or a failed check, opens nothing', async () => {
    become({ allowlisted: true })
    on()
    for (const bad of [id(98), 'x', `${CARD}' or 1=1`]) await expect(open({}, bad)).rejects.toThrow(/not found|Invalid/)
    become({ lookupFails: true })
    await expect(open()).rejects.toThrow()
    expect(h.writes).toEqual([])
  })
  it('a named reviewer still opens an unpublished card; a customer is unchanged', async () => {
    on()
    become({ allowlisted: true, email: 'ken@a47.ae' })
    await open({ status: 'preview' }).catch(() => undefined)
    expect(JSON.stringify(project()!.graph_state)).toContain(hidden)
    h.writes = []
    become({})
    await open({ runnable: false }).catch(() => undefined)
    expect(JSON.stringify(project()!.graph_state)).toContain(hidden)
  })
})

describe('a voice whose check could not be read is a retryable 503', () => {
  it.each([
    ['rename', () => renameVoice(send({ name: 'Hi' }, 'PATCH'), ctx({ id: MINE }))],
    ['delete', () => deleteVoice(send({}, 'DELETE'), ctx({ id: MINE }))],
    ['refresh', () => refreshVoice(send({}), ctx({ id: MINE }))],
  ])('%s', async (_name, call) => {
    become({ allowlisted: true })
    on()
    h.tables.cloned_voices!.find((row) => row.id === MINE)!.client_workspace_id = OWN_BRAND
    h.failTable = 'client_workspaces'
    const res = await call()
    expect(res.status).toBe(503)
    expect((await bodyOf(res)).message).toBe(ACCESS_CHECK_UNAVAILABLE_MESSAGE)
    expect(h.writes).toEqual([])
  })
})

describe('connecting accounts: a guest\'s own brand stays closed (posting and social)', () => {
  const at = (workspaceId: string) => ctx({ workspaceId })
  const CONNECT: Array<[string, (workspaceId: string) => Promise<Response>]> = [
    ['connect a social account', (w) => connectSocial(send({ platform: 'instagram' }), at(w))],
    ['disconnect a social account', (w) => disconnectWorkspaceSocial(send({ platform: 'nope' }, 'PATCH'), at(w)) as Promise<Response>],
    ['connect WordPress', (w) => saveWordPress(send({}), at(w))],
    ['disconnect WordPress', (w) => removeWordPress(send({}), at(w))],
    ['test WordPress', (w) => testWordPress(send({}), at(w))],
    ['finish a Postiz connection', (w) => finishPostiz(withContext(w, 'POST'))],
  ]
  const withContext = (workspaceId: string, method = 'GET') => {
    const context = { workspaceId, platform: 'instagram', returnTo: '/x', createdAt: Date.now(), seenIntegrationIds: [] }
    return new NextRequest('http://localhost/api/social/callback?provider=instagram&isSuccess=true&accountIds=acc_1', {
      method,
      headers: { cookie: `pfm_workspace_connect=${Buffer.from(JSON.stringify(context)).toString('base64url')}` },
    })
  }
  beforeEach(() => {
    getAccount.mockClear()
    vi.mocked(disconnectProviderAccount).mockClear()
    readContext.mockImplementation((req: NextRequest) => {
      const raw = req.cookies.get('pfm_workspace_connect')?.value
      return raw ? JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) : null
    })
  })

  describe('switch off', () => {
    /** The access lookups a request makes beyond `resolveWorkspaceActor`, which needs none for an owner. */
    const lookups = () => h.rpcs.filter(({ name }) => name === 'is_staff' || name === 'get_allowlisted_workspaces')
    it.each(CONNECT)('an owner who also reviews another client may still %s, with no extra lookup and no new 503', async (_name, call) => {
      for (const person of [{ allowlisted: true }, { lookupFails: true }, {}]) {
        become(person)
        h.rpcs = []
        for (const workspaceId of [OWN_BRAND, OWN_MIXED, OTHER_PAYS, A47_PAYS]) {
          expect([403, 503], workspaceId).not.toContain((await call(workspaceId)).status)
        }
        expect(lookups()).toEqual([])
      }
    })
    it('nor is the OAuth callback refused', async () => {
      become({ allowlisted: true })
      const res = await socialCallback(withContext(OWN_BRAND))
      expect(res.headers.get('location') ?? '').not.toContain('limited_access')
      expect(getAccount).toHaveBeenCalled()
      expect(lookups()).toEqual([])
    })
  })

  describe('switch on', () => {
    beforeEach(on)
    it.each(CONNECT)('a guest may not %s on a brand they own', async (_name, call) => {
      become({ allowlisted: true })
      for (const workspaceId of [OWN_BRAND, OWN_MIXED, OWN_MIXED.toUpperCase(), OTHER_PAYS, A47_PAYS]) {
        const res = await call(workspaceId)
        expect(res.status, workspaceId).toBe(403)
        expect((await bodyOf(res)).error).toBe('Forbidden')
      }
      expect(h.writes).toEqual([])
    })
    it('nor bind one in the OAuth callback', async () => {
      become({ allowlisted: true })
      const res = await socialCallback(withContext(OWN_BRAND))
      expect(res.headers.get('location')).toContain('error=limited_access')
      expect(getAccount).not.toHaveBeenCalled()
      expect(h.writes).toEqual([])
    })
    it.each(CONNECT)('a failed check is refused, try again: %s', async (_name, call) => {
      become({ lookupFails: true })
      expect((await call(OWN_BRAND)).status).toBe(503)
      expect(h.writes).toEqual([])
    })
    it.each(CONNECT)('on a client they review they may still %s (ENG-1017), and so may an owner who is no guest', async (_name, call) => {
      become({ allowlisted: true })
      for (const workspaceId of [REVIEWED, OWN_AND_REVIEWED]) expect((await call(workspaceId)).status, workspaceId).not.toBe(403)
      become({})
      expect((await call(OWN_BRAND)).status).not.toBe(403)
    })
  })
})

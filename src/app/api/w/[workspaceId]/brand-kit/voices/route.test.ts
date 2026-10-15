import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-481 PR 2 — the Sound screen's read.
 *
 * The guarantees worth pinning are the two a screenshot cannot show: that the caller is
 * authorized against THIS workspace before anything is read, and that no provider voice
 * identifier leaves the server. The rest is about reporting one voice as in force.
 */

import {
  LEGACY_VOICE_CLONE_BUCKET,
  PRIVATE_VOICE_CLONE_BUCKET,
} from '@/lib/ai/voice-clone-storage'

const mockGetUser = vi.fn()
const mockResolveActor = vi.fn()

/** Every filter the route applied, as [table, column, value] — asserted, not assumed. */
let filters: Array<[string, string, unknown]> = []
let workspaceClones: Array<Record<string, unknown>> = []
let ownClones: Array<Record<string, unknown>> = []
let stockVoices: Array<Record<string, unknown>> = []
let kitRow: Record<string, unknown> | null = null
let linkedClone: Record<string, unknown> | null = null
let signedPaths: Record<string, string[]> = {}

const READY_CLONE = {
  id: 'clone-1',
  publisher_id: 'user-1',
  client_workspace_id: 'workspace-1',
  name: 'Amna',
  status: 'ready',
  ref_audio_path: 'workspace-1/amna.wav',
  ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET,
  sample_duration_seconds: 20,
  credits_charged: 5,
  credits_refunded: false,
  error_code: null,
  created_at: '2026-09-03T00:00:00.000Z',
  provider_adapter: 'dashscope',
  // Never allowed out: the provider handles the mapper must drop.
  dashscope_voice_id: 'ds-secret-1',
  model: 'cosyvoice-v2',
}

function makeQuery(table: string) {
  const applied: Array<[string, unknown]> = []
  const q: Record<string, unknown> = {}
  const record = (column: string, value: unknown) => {
    applied.push([column, value])
    filters.push([table, column, value])
    return q
  }
  q.select = () => q
  q.eq = record
  q.is = record
  q.neq = record
  q.order = () => q
  q.limit = () => q
  q.maybeSingle = async () => ({ data: resolveSingle(table), error: null })
  // The list reads are awaited directly, so the builder itself must be thenable.
  q.then = (onFulfilled: (v: unknown) => unknown) =>
    Promise.resolve({ data: resolveList(table, applied), error: null }).then(onFulfilled)
  return q
}

function resolveSingle(table: string) {
  if (table === 'client_workspaces') return { brand_kit_id: 'kit-1' }
  if (table === 'brand_kits') return kitRow
  if (table === 'cloned_voices') return linkedClone
  return null
}

function resolveList(table: string, applied: Array<[string, unknown]>) {
  if (table === 'voice_samples') return stockVoices
  if (table !== 'cloned_voices') return []
  // The two clone reads are told apart by how each fences `client_workspace_id`: the workspace's
  // own clones match a value, the actor's unclaimed ones match null.
  const scoped = applied.find(([column]) => column === 'client_workspace_id')
  return scoped && scoped[1] !== null ? workspaceClones : ownClones
}

const serviceClient = {
  from: (table: string) => makeQuery(table),
  storage: {
    from: (bucket: string) => ({
      createSignedUrls: async (paths: string[], _ttl: number) => {
        signedPaths[bucket] = paths
        return { data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })), error: null }
      },
    }),
  },
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (original) => ({
  ...(await original<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: (...args: unknown[]) => mockResolveActor(...args),
}))

import { GET } from './route'

const context = { params: Promise.resolve({ workspaceId: 'workspace-1' }) }
const call = () => GET(new Request('http://localhost/api/w/workspace-1/brand-kit/voices'), context)

beforeEach(() => {
  vi.clearAllMocks()
  filters = []
  workspaceClones = []
  ownClones = []
  stockVoices = [{
    slug: 'elevenlabs-liam', voice_label: 'Liam', description: 'A warm news read.',
    gender: 'male', provider: 'elevenlabs', public_url: 'https://cdn/liam.mp3',
  }]
  kitRow = { cloned_voice_id: null, video_config: {} }
  linkedClone = null
  signedPaths = {}
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockResolveActor.mockResolvedValue({ ok: true, actorUserId: 'user-1', workspaceId: 'workspace-1', via: 'owner' })
})

describe('who may read a client’s voices', () => {
  it('refuses a signed-out caller', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await call()).status).toBe(401)
  })

  it('refuses a caller who cannot reach this workspace, and reads nothing', async () => {
    mockResolveActor.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    const response = await call()
    expect(response.status).toBe(403)
    expect(filters).toEqual([])
  })

  it('authorizes against the workspace in the URL', async () => {
    await call()
    expect(mockResolveActor).toHaveBeenCalledWith('workspace-1', 'user-1')
  })
})

describe('what comes back', () => {
  it('never returns a provider voice identifier', async () => {
    workspaceClones = [READY_CLONE]
    const body = await (await call()).json()
    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('ds-secret-1')
    expect(serialized).not.toContain('dashscope_voice_id')
    expect(serialized).not.toContain('elevenlabs_voice_id')
    expect(body.clones[0].name).toBe('Amna')
  })

  it('offers the studio catalogue the audio pipeline can render', async () => {
    // DashScope is the live catalogue. ILMU and ElevenLabs are not offered: the pipeline cannot
    // render them, and the retired `video_voices` table is not read.
    await call()
    expect(filters).toContainEqual(['voice_samples', 'provider', 'dashscope'])
    expect(filters).not.toContainEqual(['voice_samples', 'provider', 'ilmu'])
    expect(filters).not.toContainEqual(['voice_samples', 'provider', 'elevenlabs'])
    expect(filters.map(([table]) => table)).not.toContain('video_voices')
  })

  it('lists the workspace’s clones alongside the actor’s unclaimed ones', async () => {
    // The two reads are disjoint by construction — one matches THIS workspace, the other matches
    // no workspace at all — so no row can appear in both and the list is a plain concat. The
    // earlier version of this test seeded the same row into both, which the queries cannot do.
    workspaceClones = [READY_CLONE]
    ownClones = [{ ...READY_CLONE, id: 'clone-2', name: 'Ken', client_workspace_id: null }]
    const body = await (await call()).json()
    expect(body.clones.map((c: { id: string }) => c.id)).toEqual(['clone-1', 'clone-2'])
  })

  it('ENG-1332 — says whose each voice is, so a staffer\'s own clone is never shown as the client\'s', async () => {
    workspaceClones = [READY_CLONE]
    ownClones = [{ ...READY_CLONE, id: 'clone-2', name: 'Ken', client_workspace_id: null }]
    const body = await (await call()).json()
    expect(body.clones.map((c: { id: string; belongsTo: string }) => [c.id, c.belongsTo])).toEqual([['clone-1', 'client'], ['clone-2', 'you']])
  })

  it('ENG-1332 — lists the voice in use even when it is another staffer\'s own clone', async () => {
    kitRow = { cloned_voice_id: 'clone-9', video_config: {} }
    linkedClone = { ...READY_CLONE, id: 'clone-9', name: 'Haris', publisher_id: 'user-2', client_workspace_id: null }
    const body = await (await call()).json()
    expect(body.clones.map((c: { id: string; belongsTo: string }) => [c.id, c.belongsTo])).toEqual([['clone-9', 'teammate']])
    expect(JSON.stringify(body)).not.toContain('ds-secret-1')
  })

  it('fences the two clone reads so they cannot overlap', async () => {
    await call()
    // The guarantee the concat depends on: one read is scoped to the workspace, the other to rows
    // with no workspace. If either filter were dropped, a clone could be listed twice.
    expect(filters).toContainEqual(['cloned_voices', 'client_workspace_id', 'workspace-1'])
    expect(filters).toContainEqual(['cloned_voices', 'client_workspace_id', null])
  })

  it('signs each recorded sample once, batched by bucket', async () => {
    workspaceClones = [READY_CLONE, { ...READY_CLONE, id: 'clone-2', ref_audio_path: 'workspace-1/ken.wav' }]
    const body = await (await call()).json()
    expect(signedPaths[PRIVATE_VOICE_CLONE_BUCKET]).toEqual(['workspace-1/amna.wav', 'workspace-1/ken.wav'])
    expect(body.clones[0].sampleUrl).toBe('https://signed/workspace-1/amna.wav')
  })

  it('signs the legacy bucket separately, and skips a bucket it does not recognise', async () => {
    workspaceClones = [
      { ...READY_CLONE, ref_audio_bucket: LEGACY_VOICE_CLONE_BUCKET, ref_audio_path: 'old/amna.wav' },
      { ...READY_CLONE, id: 'clone-3', ref_audio_bucket: 'somewhere-else', ref_audio_path: 'x.wav' },
    ]
    const body = await (await call()).json()
    expect(signedPaths[LEGACY_VOICE_CLONE_BUCKET]).toEqual(['old/amna.wav'])
    expect(signedPaths['somewhere-else']).toBeUndefined()
    // The unrecognised one still LISTS — a voice the client is using must not vanish because its
    // sample cannot be played.
    expect(body.clones.map((c: { id: string }) => c.id)).toEqual(['clone-1', 'clone-3'])
    expect(body.clones[1].sampleUrl).toBeNull()
  })
})

describe('which voice is in force', () => {
  it('reports the clone when one is linked', async () => {
    kitRow = { cloned_voice_id: 'clone-1', video_config: { voiceSlug: 'liam' } }
    const body = await (await call()).json()
    // Both columns are set here only because a legacy row could carry both; the clone is the
    // answer, and the brand-kit write stops new rows reaching this state.
    expect(body.brandVoice).toEqual({ kind: 'clone', id: 'clone-1' })
  })

  it('reports nothing for a slug stored before the catalogue recorded a source', async () => {
    // A bare `voiceSlug` with no `voiceSource` is not a live voice. The retired `video_voices`
    // catalogue is not reconstructed from it.
    kitRow = { cloned_voice_id: null, video_config: { voiceSlug: 'liam' } }
    expect((await (await call()).json()).brandVoice).toBeNull()
  })

  it('reports nothing chosen when neither is set', async () => {
    expect((await (await call()).json()).brandVoice).toBeNull()
  })

  it('returns the WHOLE video config, so choosing a voice cannot reset the other settings', async () => {
    kitRow = { cloned_voice_id: null, video_config: { aspectRatio: '16:9', visualStyle: 'cinematic' } }
    const body = await (await call()).json()
    expect(body.videoConfig).toMatchObject({ aspectRatio: '16:9', visualStyle: 'cinematic' })
    expect(Object.keys(body.videoConfig)).toEqual(expect.arrayContaining(['voiceSlug', 'preferredModel', 'qualityTier']))
  })

  it('carries the catalogue back with the slug, so the screen can match the right row', async () => {
    kitRow = { cloned_voice_id: null, video_config: { voiceSlug: 'cherry', voiceSource: 'voice_samples' } }
    expect((await (await call()).json()).brandVoice)
      .toEqual({ kind: 'stock', slug: 'cherry', source: 'voice_samples' })
  })

  it('answers with an unset voice rather than failing when the workspace has no kit', async () => {
    kitRow = null
    const body = await (await call()).json()
    expect(body.brandVoice).toBeNull()
    expect(body.videoConfig).toBeTruthy()
  })
})

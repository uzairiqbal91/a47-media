import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockResolveActor = vi.fn()
const cloneFilters: Array<[string, unknown]> = []
let ownedClone: Record<string, unknown> | null = { id: 'clone-1', publisher_id: 'user-1', client_workspace_id: null }
/** What the route wrote, so "one brand voice" can be asserted on the ROW, not on intent. */
let lastUpdate: Record<string, unknown> | null = null
/** The kit's stored video config before the write — the stock voice a clone must displace. */
let storedVideoConfig: Record<string, unknown> = {}

function makeQuery(table: string) {
  const q: Record<string, unknown> = {}
  q.select = () => q
  q.eq = (column: string, value: unknown) => {
    if (table === 'cloned_voices') cloneFilters.push([column, value])
    return q
  }
  q.or = () => q
  q.in = () => q
  q.neq = () => q
  q.maybeSingle = async () => {
    if (table === 'cloned_voices') return { data: ownedClone, error: null }
    // A system stock voice: `created_by IS NULL`, so any actor may configure it.
    if (table === 'video_voices') return { data: { slug: 'liam' }, error: null }
    if (table === 'voice_samples') return { data: { slug: 'liam' }, error: null }
    if (table === 'brand_kits') return { data: { video_config: storedVideoConfig }, error: null }
    return { data: null, error: null }
  }
  q.single = async () => {
    if (table === 'client_workspaces') return { data: { brand_kit_id: 'kit-1' }, error: null }
    if (table === 'brand_kits') return { data: { id: 'kit-1', colors: {}, templates: [], cloned_voice_id: 'clone-1' }, error: null }
    return { data: null, error: null }
  }
  q.update = (payload: Record<string, unknown>) => {
    lastUpdate = payload
    return q
  }
  q.insert = () => q
  return q
}

const actorClient = {
  from: (table: string) => {
    if (table === 'cloned_voices') throw new Error('workspace actor client must not read raw cloned voices')
    return makeQuery(table)
  },
}
const serviceClient = { from: (table: string) => makeQuery(table) }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (original) => ({
  ...(await original<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: (...args: unknown[]) => mockResolveActor(...args),
}))

import { POST } from './route'

const context = { params: Promise.resolve({ workspaceId: 'workspace-1' }) }
const request = (cloneId: string) => ({ json: async () => ({ cloned_voice_id: cloneId }) }) as never

beforeEach(() => {
  vi.clearAllMocks()
  cloneFilters.length = 0
  ownedClone = { id: 'clone-1', publisher_id: 'user-1', client_workspace_id: null }
  lastUpdate = null
  storedVideoConfig = {}
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockResolveActor.mockResolvedValue({ ok: true, client: actorClient, actorUserId: 'user-1', workspaceId: 'workspace-1', via: 'owner' })
})

describe('workspace cloned voice link', () => {
  it('accepts only a ready clone, fenced by id and lifecycle in the QUERY', async () => {
    // ENG-481 PR 2 moved the OWNERSHIP arm out of the query and into TypeScript, so a clone can
    // also be linked when it belongs to this workspace — folding a URL-supplied workspace id into
    // a PostgREST `.or()` string is the one shape this file avoids. What must stay in the query is
    // the parameterised fence: this id, and a ready clone. Ownership has its own tests below.
    const response = await POST(request('clone-1'), context)
    expect(response.status).toBe(200)
    expect(cloneFilters).toEqual(expect.arrayContaining([
      ['id', 'clone-1'], ['status', 'ready'],
    ]))
    expect(cloneFilters.map(([column]) => column)).not.toContain('publisher_id')
  })

  it('rejects a non-ready clone without writing the brand kit', async () => {
    ownedClone = null
    const response = await POST(request('clone-1'), context)
    expect(response.status).toBe(400)
    expect(cloneFilters).toContainEqual(['status', 'ready'])
  })
})

/**
 * ENG-481 PR 2 — the two columns are storage for two provider shapes, not two settings. Andre
 * asked for one brand voice with no precedence rule, so the WRITE is what makes "one" true: a
 * screen rule the API does not hold is a rule the next screen breaks.
 */
describe('one brand voice', () => {
  const send = (body: unknown) => ({ json: async () => body }) as never

  it('linking a clone clears the stock voice it replaces, keeping the other video defaults', async () => {
    storedVideoConfig = { voiceSlug: 'liam', aspectRatio: '16:9', visualStyle: 'cinematic' }

    const res = await POST(send({ cloned_voice_id: 'clone-1' }), context)

    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ cloned_voice_id: 'clone-1' })
    const written = (lastUpdate as { video_config?: Record<string, unknown> }).video_config
    expect(written).toBeDefined()
    expect(written).not.toHaveProperty('voiceSlug')
    // The voice is the only thing displaced.
    expect(written).toMatchObject({ aspectRatio: '16:9', visualStyle: 'cinematic' })
  })

  it('choosing a stock voice unlinks the clone it replaces', async () => {
    const res = await POST(send({ video_config: { voiceSlug: 'liam' } }), context)

    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ cloned_voice_id: null })
  })

  it('refuses a single save that tries to set both', async () => {
    const res = await POST(
      send({ cloned_voice_id: 'clone-1', video_config: { voiceSlug: 'liam' } }),
      context,
    )

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/one brand voice/i) })
    expect(lastUpdate).toBeNull()
  })

  it('leaves the clone alone when a video save does not touch the voice', async () => {
    // Changing the aspect ratio is not a voice decision and must not unlink anything.
    const res = await POST(send({ video_config: { aspectRatio: '16:9' } }), context)

    expect(res.status).toBe(200)
    expect(lastUpdate).not.toHaveProperty('cloned_voice_id')
  })

  it('clearing the clone does not invent a stock voice', async () => {
    const res = await POST(send({ cloned_voice_id: null }), context)

    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ cloned_voice_id: null })
    expect(lastUpdate).not.toHaveProperty('video_config')
  })
})

/**
 * ENG-481 PR 2 — a clone recorded for a client belongs to that client's workspace, so a second
 * staff member can manage it and it survives the first one leaving.
 */
describe('linking a clone the WORKSPACE owns', () => {
  const send = (body: unknown) => ({ json: async () => body }) as never

  it('accepts a clone another staff member made for this same client', async () => {
    ownedClone = { id: 'clone-1', publisher_id: 'someone-else', client_workspace_id: 'workspace-1' }

    const res = await POST(send({ cloned_voice_id: 'clone-1' }), context)

    expect(res.status).toBe(200)
  })

  it('still refuses a clone belonging to neither the actor nor this client', async () => {
    ownedClone = { id: 'clone-1', publisher_id: 'someone-else', client_workspace_id: 'another-workspace' }

    const res = await POST(send({ cloned_voice_id: 'clone-1' }), context)

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/not available to link/i) })
  })

  it('refuses a clone that is not ready — the query never returns one', async () => {
    ownedClone = null

    const res = await POST(send({ cloned_voice_id: 'clone-1' }), context)

    expect(res.status).toBe(400)
  })
})


/**
 * The stale-copy trap. `video_config` is written wholesale by TWO controls on the same screen —
 * the brand voice picker and the video-settings panel — each holding a copy loaded when it
 * mounted. Whatever the panel sends must be unable to move the voice.
 */
describe('a video-settings save cannot change the brand voice', () => {
  it('keeps the stored voice when the save names none', async () => {
    storedVideoConfig = { voiceSlug: 'cherry', voiceSource: 'voice_samples', aspectRatio: '9:16' }
    const request = { json: async () => ({ video_config: { aspectRatio: '16:9', visualStyle: 'cinematic' } }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(200)
    expect(lastUpdate?.video_config).toMatchObject({
      voiceSlug: 'cherry', voiceSource: 'voice_samples', aspectRatio: '16:9', visualStyle: 'cinematic',
    })
  })

  it('does not unlink the clone when a stale panel re-posts an old stock voice… by never letting it', async () => {
    // The panel cannot express "set a voice" and "leave it alone" differently — absence is the
    // only signal it has — so absence must mean unchanged, and a linked clone must survive.
    storedVideoConfig = {}
    const request = { json: async () => ({ video_config: { aspectRatio: '16:9' } }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(200)
    // No stock voice was named, so nothing may touch cloned_voice_id at all.
    expect(lastUpdate).not.toHaveProperty('cloned_voice_id')
  })

  it('still lets the voice picker set a voice', async () => {
    storedVideoConfig = {}
    const request = { json: async () => ({
      video_config: { voiceSlug: 'liam', voiceSource: 'voice_samples', aspectRatio: '9:16' },
    }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(200)
    expect(lastUpdate?.video_config).toMatchObject({ voiceSlug: 'liam', voiceSource: 'voice_samples' })
    // …and choosing a stock voice still unlinks the clone it replaces.
    expect(lastUpdate?.cloned_voice_id).toBeNull()
  })
})

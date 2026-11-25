import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockResolveActor = vi.fn()
const cloneFilters: Array<[string, unknown]> = []
/** Which catalogues the voice gate consulted — empty proves it never ran. */
const voiceLookups: string[] = []
let ownedClone: Record<string, unknown> | null = { id: 'clone-1', publisher_id: 'user-1', client_workspace_id: null }
/** What the route wrote, so "one brand voice" can be asserted on the ROW, not on intent. */
let lastUpdate: Record<string, unknown> | null = null
/** The kit's stored video config before the write — the stock voice a clone must displace. */
let storedVideoConfig: Record<string, unknown> = {}
/** Injects a failure into the stored-kit read the preservation rule depends on. */
let storedReadError: { message: string } | null = null
/** ENG-2330 — `client_workspaces.origin`: 'chat' is a product brand. */
let origin: string | undefined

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
    if (table === 'video_voices') { voiceLookups.push(table); return { data: { slug: 'liam' }, error: null } }
    if (table === 'voice_samples') { voiceLookups.push(table); return { data: { slug: 'liam' }, error: null } }
    if (table === 'client_workspaces') return { data: { origin }, error: null }
    if (table === 'brand_kits') return { data: storedReadError ? null : { video_config: storedVideoConfig }, error: storedReadError }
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

let actorStaff = true
let actorAllowlisted: Array<{ workspace_id: string }> = []

const actorClient = {
  rpc: async (name: string) => {
    if (name === 'is_staff') return { data: actorStaff, error: null }
    if (name === 'get_allowlisted_workspaces') return { data: actorAllowlisted, error: null }
    return { data: null, error: null }
  },
  auth: {
    admin: {
      getUserById: async () => ({ data: { user: { email: 'client@example.com', email_confirmed_at: '2026-09-01T00:00:00Z' } }, error: null }),
    },
  },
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
  voiceLookups.length = 0
  ownedClone = { id: 'clone-1', publisher_id: 'user-1', client_workspace_id: null }
  lastUpdate = null
  storedVideoConfig = {}
  storedReadError = null
  actorStaff = true
  actorAllowlisted = []
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockResolveActor.mockResolvedValue({ ok: true, client: actorClient, actorUserId: 'user-1', workspaceId: 'workspace-1', via: 'owner' })
})

it('returns 403 for an allowlisted external writer instead of a 500', async () => {
  actorStaff = false
  actorAllowlisted = [{ workspace_id: 'workspace-1' }]
  const response = await POST(request('clone-1'), context)
  expect(response.status).toBe(403)
  expect(lastUpdate).toBeNull()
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
    storedVideoConfig = { voiceSlug: 'liam', voiceSource: 'voice_samples', aspectRatio: '16:9', visualStyle: 'cinematic' }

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
    // The voice moves through `narration_voice`, never through video_config — see the residual-case
    // describe at the end of this file for why a slug riding in video_config is now ignored.
    const res = await POST(send({ narration_voice: { slug: 'liam', source: 'voice_samples' } }), context)

    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ cloned_voice_id: null })
  })

  it('refuses a single save that tries to set both', async () => {
    const res = await POST(
      send({ cloned_voice_id: 'clone-1', narration_voice: { slug: 'liam', source: 'voice_samples' } }),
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
      narration_voice: { slug: 'liam', source: 'voice_samples' },
    }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(200)
    expect(lastUpdate?.video_config).toMatchObject({ voiceSlug: 'liam', voiceSource: 'voice_samples' })
    // …and choosing a stock voice still unlinks the clone it replaces.
    expect(lastUpdate?.cloned_voice_id).toBeNull()
  })

  it('clears the voice when the picker sends null', async () => {
    storedVideoConfig = { voiceSlug: 'cherry', voiceSource: 'voice_samples' }
    const request = { json: async () => ({ narration_voice: null }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(200)
    expect(lastUpdate?.video_config).not.toHaveProperty('voiceSlug')
  })
})

describe('a stale panel copy that carries an OLD voice', () => {
  it('must not unlink the clone that replaced it', async () => {
    // Sequence: a stock voice is stored; the video panel mounts and caches it; the operator then
    // links a clone (server clears voiceSlug); the operator saves an aspect ratio. The panel posts
    // the voice it cached — a slug the workspace no longer uses — and the one-voice rule reads it
    // as "choosing a stock voice" and unlinks the clone.
    storedVideoConfig = {}
    const request = { json: async () => ({
      video_config: { voiceSlug: 'cherry', voiceSource: 'voice_samples', aspectRatio: '16:9' },
    }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(200)
    // Assert the SHAPE, not a nullish read: `lastUpdate?.cloned_voice_id` is undefined — and so
    // passes `.not.toBeNull()` — even if the route wrote nothing at all.
    expect(lastUpdate).not.toBeNull()
    expect(lastUpdate).not.toHaveProperty('cloned_voice_id')
  })

  it('discards the stale slug rather than reinstating it', async () => {
    storedVideoConfig = {}
    const request = { json: async () => ({
      video_config: { voiceSlug: 'cherry', voiceSource: 'voice_samples', aspectRatio: '16:9' },
    }) } as never

    const response = await POST(request, context)

    // The aspect ratio it DID own is saved; the voice it does not own is not.
    expect(lastUpdate?.video_config).toMatchObject({ aspectRatio: '16:9' })
    expect(lastUpdate?.video_config).not.toHaveProperty('voiceSlug')
  })

  it('does not consult the catalogue for a slug riding in video_config', async () => {
    // A slug the panel merely echoed is not a choice, so validating it could 400 an aspect-ratio
    // save over a voice the operator never touched.
    storedVideoConfig = {}
    voiceLookups.length = 0
    await POST({ json: async () => ({ video_config: { voiceSlug: 'gone-from-catalogue' } }) } as never, context)
    expect(voiceLookups).toEqual([])
  })
})

describe('the preservation rule under failure and clearing', () => {
  it('refuses rather than erasing the voice when the stored read fails', async () => {
    // The read IS the rule. Treating its failure as "no stored voice" would erase the field this
    // branch exists to protect — the exact data loss, arriving through the fix for it.
    storedReadError = { message: 'statement timeout' }
    const request = { json: async () => ({ video_config: { aspectRatio: '16:9' } }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(500)
    expect(lastUpdate).toBeNull()
  })

  it('unlinks the clone when the voice is cleared, not only when one replaces it', async () => {
    // `narration_voice: null` is documented as "clear". Keying the unlink on "a stock voice was
    // named" would report success while the clone stayed the effective voice.
    const request = { json: async () => ({ narration_voice: null }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(200)
    expect(lastUpdate?.cloned_voice_id).toBeNull()
  })

  it('refuses an unknown catalogue instead of quietly checking the wrong one', async () => {
    const request = { json: async () => ({ narration_voice: { slug: 'cherry', source: 'voice-samples' } }) } as never

    const response = await POST(request, context)

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringMatching(/source must be one of/) })
    expect(lastUpdate).toBeNull()
  })
})

describe('ENG-803 — the logo placement setting', () => {
  const save = (body: unknown) => POST({ json: async () => body } as never, context)

  it('stores a valid placement on its own column', async () => {
    const res = await save({ logo_placement: { position: 'bottom-left', size: 'small' } })
    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ logo_placement: { position: 'bottom-left', size: 'small' } })
  })

  it('null clears it (back to following the style reference)', async () => {
    const res = await save({ logo_placement: null })
    expect(res.status).toBe(200)
    expect(lastUpdate).toHaveProperty('logo_placement', null)
  })

  it('refuses a malformed placement and writes nothing', async () => {
    const res = await save({ logo_placement: { position: 'middle', size: 'small' } })
    expect(res.status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('a save that does not mention it leaves it alone', async () => {
    await save({ guidelines: 'x' })
    expect(lastUpdate).not.toHaveProperty('logo_placement')
  })
})

/** ENG-980 PR 3 — "What we can say about ourselves": validated, never coerced, left alone when absent. */
describe('brand claims', () => {
  const send = (body: unknown) => ({ json: async () => body }) as never

  it('stores the cleaned list', async () => {
    const res = await POST(send({ brand_claims: ['  We make the best coffee in Dubai. ', '', 'Our app is free.'] }), context)
    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ brand_claims: ['We make the best coffee in Dubai.', 'Our app is free.'] })
  })

  it('refuses a malformed list without writing', async () => {
    const res = await POST(send({ brand_claims: 'We are great' }), context)
    expect(res.status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('a save that does not name them leaves them alone', async () => {
    await POST(send({ watermark: { enabled: false } }), context)
    expect(lastUpdate).not.toHaveProperty('brand_claims')
  })
})

/** ENG-980 — "Always check brand claims (regulated client)": staff only, a boolean, left alone when absent. */
describe('always check brand claims', () => {
  const send = (body: unknown) => ({ json: async () => body }) as never

  it('staff can switch it on', async () => {
    const res = await POST(send({ brand_claims_always_checked: true }), context)
    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ brand_claims_always_checked: true })
  })

  it('the client (a non-staff owner) cannot switch it off', async () => {
    actorStaff = false
    const res = await POST(send({ brand_claims_always_checked: false }), context)
    expect(res.status).toBe(403)
    expect(lastUpdate).toBeNull()
  })

  it('refuses a non-boolean without writing', async () => {
    const res = await POST(send({ brand_claims_always_checked: 'yes' }), context)
    expect(res.status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('a save that does not name it (the owner saving claims) leaves it alone', async () => {
    actorStaff = false
    const res = await POST(send({ brand_claims: ['We roast daily.'] }), context)
    expect(res.status).toBe(200)
    expect(lastUpdate).not.toHaveProperty('brand_claims_always_checked')
  })
})

/** ENG-997 — "End every carousel with a follow slide" and its handle: validated, never coerced, left alone when absent. */
describe('the follow slide setting', () => {
  const send = (body: unknown) => ({ json: async () => body }) as never

  it('switches it on, on its own column', async () => {
    const res = await POST(send({ always_end_card: true }), context)
    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ always_end_card: true })
    expect(lastUpdate).not.toHaveProperty('end_card_handle')
  })

  it('refuses a non-boolean switch without writing', async () => {
    const res = await POST(send({ always_end_card: 'on' }), context)
    expect(res.status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('stores a handle without its @, and an empty one as none', async () => {
    await POST(send({ end_card_handle: ' @a47.news_ ' }), context)
    expect(lastUpdate).toMatchObject({ end_card_handle: 'a47.news_' })
    await POST(send({ end_card_handle: '' }), context)
    expect(lastUpdate).toHaveProperty('end_card_handle', null)
  })

  it('refuses something that is not a handle without writing', async () => {
    const res = await POST(send({ end_card_handle: 'follow us on instagram' }), context)
    expect(res.status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('a save that does not name them (another Brand Setup control) leaves both alone', async () => {
    await POST(send({ logo_placement: null }), context)
    expect(lastUpdate).not.toHaveProperty('always_end_card')
    expect(lastUpdate).not.toHaveProperty('end_card_handle')
  })
})

/** ENG-2330 — how a product brand's carousels end: the follow card is the follow switch, the rest is kept with the voice's settings. */
describe('how a carousel ends', () => {
  const send = (body: unknown) => ({ json: async () => body }) as never
  beforeEach(() => { origin = 'chat'; storedVideoConfig = { voiceSlug: 'liam', voiceSource: 'voice_samples' } })
  afterEach(() => { origin = undefined })

  it('stores a choice and turns the follow switch off; the voice is kept', async () => {
    const res = await POST(send({ carousel_ending: 'last_point' }), context)
    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ always_end_card: false, video_config: { voiceSlug: 'liam', carouselEnding: 'last_point' } })
  })

  it('the follow card is the follow switch', async () => {
    storedVideoConfig = { carouselEnding: 'product', carouselEndingLine: 'Baked today' }
    await POST(send({ carousel_ending: 'follow' }), context)
    expect(lastUpdate).toMatchObject({ always_end_card: true, video_config: { carouselEndingLine: 'Baked today' } })
    expect((lastUpdate!.video_config as Record<string, unknown>).carouselEnding).toBeUndefined()
  })

  it('saves and clears the line, and refuses a link or one too long', async () => {
    await POST(send({ carousel_ending_line: '  Baked  fresh every morning ' }), context)
    expect(lastUpdate).toMatchObject({ video_config: { carouselEndingLine: 'Baked fresh every morning' } })
    expect(lastUpdate).not.toHaveProperty('always_end_card')
    lastUpdate = null
    expect((await POST(send({ carousel_ending_line: 'See https://x.example' }), context)).status).toBe(400)
    expect((await POST(send({ carousel_ending_line: 'x'.repeat(61) }), context)).status).toBe(400)
    expect((await POST(send({ carousel_ending_line: 'Cures acne' }), context)).status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it.each([['sideways'], [true], [{}]])('refuses %o without writing', async (value) => {
    expect((await POST(send({ carousel_ending: value }), context)).status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('refuses it beside the switch, for a brand that is no product brand, and from a review-only guest', async () => {
    expect((await POST(send({ carousel_ending: 'product', always_end_card: true }), context)).status).toBe(400)
    origin = 'mission_control'
    expect((await POST(send({ carousel_ending: 'product' }), context)).status).toBe(400)
    origin = 'chat'
    actorStaff = false
    actorAllowlisted = [{ workspace_id: 'workspace-1' }]
    expect((await POST(send({ carousel_ending: 'product' }), context)).status).toBe(403)
    expect(lastUpdate).toBeNull()
  })

  it('another control\'s save never moves it', async () => {
    storedVideoConfig = { carouselEnding: 'last_point', carouselEndingLine: 'Baked today' }
    await POST(send({ video_config: { carouselEnding: 'product', aspectRatio: '1:1' } }), context)
    expect(lastUpdate!.video_config).toMatchObject({ carouselEnding: 'last_point', carouselEndingLine: 'Baked today' })
    expect(lastUpdate).not.toHaveProperty('always_end_card')
  })
})

/** ENG-2227 — the brand's ad music line: cleaned, length-checked, left alone when absent. */
describe('the ad music line', () => {
  const save = (body: unknown) => POST({ json: async () => body } as never, context)

  it('stores the line on its own column, without quotes', async () => {
    const res = await save({ ad_music: ' "Warm" fingerpicked acoustic guitar, about 90 bpm. ' })
    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ ad_music: 'warm fingerpicked acoustic guitar, about 90 bpm' })
  })

  it('an empty line or null clears it', async () => {
    await save({ ad_music: '' })
    expect(lastUpdate).toHaveProperty('ad_music', null)
  })

  it('refuses a line that is too long or not text, and writes nothing', async () => {
    expect((await save({ ad_music: 'a'.repeat(201) })).status).toBe(400)
    expect((await save({ ad_music: 7 })).status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('a save that does not name it leaves it alone', async () => {
    await save({ logo_placement: null })
    expect(lastUpdate).not.toHaveProperty('ad_music')
  })
})

describe('ENG-1036 — the reel style', () => {
  const save = (body: unknown) => POST({ json: async () => body } as never, context)

  it('stores one of the three templates on its own column', async () => {
    const res = await save({ reel_template: 'brand_frame' })
    expect(res.status).toBe(200)
    expect(lastUpdate).toMatchObject({ reel_template: 'brand_frame' })
  })

  it('null clears it (template 1)', async () => {
    await save({ reel_template: null })
    expect(lastUpdate).toHaveProperty('reel_template', null)
  })

  it('refuses a style that is not one of the three, and writes nothing', async () => {
    const res = await save({ reel_template: 'cinematic' })
    expect(res.status).toBe(400)
    expect(lastUpdate).toBeNull()
  })

  it('a save that does not mention it leaves it alone', async () => {
    await save({ guidelines: 'x' })
    expect(lastUpdate).not.toHaveProperty('reel_template')
  })
})

describe('ENG-588 — never store a signed picture link', () => {
  it('saves a signed Mission Control picture link (avatar, guideline text) as its stored pointer', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    try {
      const signed = 'https://proj.supabase.co/storage/v1/object/sign/A47/Graphic/run-1/slide-1.png?token=eyJh.eyJ1.c2ln'
      const pointer = 'https://proj.supabase.co/storage/v1/object/public/A47/Graphic/run-1/slide-1.png'
      const res = await POST({ json: async () => ({ avatar_url: signed, guidelines: `Look like ${signed}` }) } as never, context)
      expect(res.status).toBe(200)
      expect(lastUpdate).toMatchObject({ avatar_url: pointer, guidelines: `Look like ${pointer}` })
      expect(JSON.stringify(lastUpdate)).not.toContain('token=')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

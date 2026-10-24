/**
 * POST /api/w/[workspaceId]/brand-kit
 *
 * The write-path for a CLIENT brand kit. The load-bearing behaviour this guards: a client kit is
 * workspace-scoped and must be created WITHOUT `publisher_id`. `brand_kits` still carries the legacy
 * `UNIQUE(publisher_id)` and 15+ routes read the per-user kit via `.eq('publisher_id', user.id).single()`;
 * stamping the operator's id here caused a duplicate-key 500 the instant they onboarded a first client,
 * and would have made those legacy `.single()` reads match two rows. If anyone re-adds `publisher_id`
 * to this insert, the assertion below fails.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(
    () => new Response(JSON.stringify({ error: 'denied' }), { status: 403 }),
  ),
}))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { GET, POST } from '@/app/api/w/[workspaceId]/brand-kit/route'

const WS = 'ws-1'
const getUser = vi.fn()

/** The `video_voices` ownership-validation branch (#343 KTD3): the POST validates a configured
 *  `voiceSlug` resolves to a system-or-owned active voice. `voiceRow` is what that lookup returns —
 *  a row (owned/system → allowed) or null (unowned/inactive → the route 400s). */
function voiceVoicesBranch(voiceRow: Record<string, unknown> | null) {
  const b: Record<string, unknown> = {}
  b.select = () => b
  b.eq = () => b
  b.or = () => b
  b.maybeSingle = () => Promise.resolve({ data: voiceRow, error: null })
  return b
}

/** A client whose brand_kits.insert payload is captured, and whose workspace has no kit yet. */
function actorClient(captured: { insert?: Record<string, unknown> }, voiceRow: Record<string, unknown> | null = { slug: 'ok' }) {
  return {
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      if (table === 'client_workspaces') {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.single = () => Promise.resolve({ data: { brand_kit_id: null }, error: null })
        b.update = () => ({ eq: () => Promise.resolve({ data: null, error: null }) })
        return b
      }
      if (table === 'video_voices') return voiceVoicesBranch(voiceRow)
      // The studio catalogue arm — the one `BrandVoiceSection` exclusively uses. Without it a
      // `voice_samples` request falls through to the brand_kits stub and dies on `.in(...)`.
      if (table === 'voice_samples') {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.in = (_c: string, providers: readonly string[]) => { admittedProviders.push(...providers); return b }
        b.maybeSingle = () => Promise.resolve({ data: voiceRow, error: null })
        return b
      }
      // brand_kits
      return {
        insert(payload: Record<string, unknown>) {
          captured.insert = payload
          return {
            select: () => ({
              single: () => Promise.resolve({ data: { id: 'kit-new', ...payload }, error: null }),
            }),
          }
        },
      }
    },
  }
}

/** A client whose workspace ALREADY has a kit, capturing the brand_kits.update payload. */
/** Which providers the studio-catalogue gate admitted — proves the closed set is applied. */
const admittedProviders: string[] = []

function updateClient(captured: { update?: Record<string, unknown> }, voiceRow: Record<string, unknown> | null = { slug: 'ok' }) {
  return {
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      if (table === 'client_workspaces') {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.single = () => Promise.resolve({ data: { brand_kit_id: 'kit-1' }, error: null })
        b.update = () => ({ eq: () => Promise.resolve({ data: null, error: null }) })
        return b
      }
      if (table === 'video_voices') return voiceVoicesBranch(voiceRow)
      // The studio catalogue arm — the one `BrandVoiceSection` exclusively uses. Without it a
      // `voice_samples` request falls through to the brand_kits stub and dies on `.in(...)`.
      if (table === 'voice_samples') {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.in = (_c: string, providers: readonly string[]) => { admittedProviders.push(...providers); return b }
        b.maybeSingle = () => Promise.resolve({ data: voiceRow, error: null })
        return b
      }
      // brand_kits
      return {
        // ENG-481 PR 2 round 2 — the write READS the stored kit to decide whether a
        // `video_config` save that names no voice should carry the existing brand voice across.
        // Nothing stored here, so the assertion below still measures the empty case.
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: { video_config: {} }, error: null }) }),
        }),
        update(payload: Record<string, unknown>) {
          captured.update = payload
          return {
            eq: () => ({
              select: () => ({
                single: () => Promise.resolve({ data: { id: 'kit-1', ...payload }, error: null }),
              }),
            }),
          }
        },
      }
    },
  }
}

function req(body: Record<string, unknown> = {}) {
  return new NextRequest(`http://localhost/api/w/${WS}/brand-kit`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}
const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'operator-1' } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
})

/** A client whose workspace HAS a kit; brand_kits.select('*') returns it, incl. video_config. */
function getClient(videoConfig: unknown) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      if (table === 'client_workspaces') {
        b.single = () => Promise.resolve({ data: { brand_kit_id: 'kit-1' }, error: null })
      } else {
        b.single = () =>
          Promise.resolve({ data: { id: 'kit-1', colors: null, templates: null, video_config: videoConfig }, error: null })
      }
      return b
    },
  }
}

describe('GET workspace brand-kit', () => {
  it('returns video_config so the UI reads it from the same shape POST persists', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: getClient({ aspectRatio: '16:9' }) } as never)
    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.brandKit.video_config).toEqual({ aspectRatio: '16:9' })
  })
})

describe('POST workspace brand-kit', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await POST(req(), { params })
    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403s a caller who may not act in the workspace', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await POST(req(), { params })
    expect(res.status).toBe(403)
  })

  it('creates the client kit WITHOUT publisher_id, scoped to the workspace', async () => {
    const captured: { insert?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: actorClient(captured) } as never)

    const res = await POST(req(), { params })
    expect(res.status).toBe(200)

    expect(captured.insert).toBeDefined()
    // The client kit belongs to the workspace, not the operator.
    expect(captured.insert!.client_workspace_id).toBe(WS)
    // The mutation guard: a client kit must NOT carry publisher_id, or it collides with the
    // operator's personal kit and pollutes every legacy `.eq('publisher_id', user.id)` read.
    expect('publisher_id' in captured.insert!).toBe(false)
  })

  // ─── Video config (U1/U2) ───

  it('persists a canonicalized video_config on UPDATE, dropping malformed fields', async () => {
    const captured: { update?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: updateClient(captured) } as never)

    const res = await POST(
      req({
        video_config: {
          presenterAvatarId: 'preset-anchor',
          voiceSlug: 'ali',
          visualStyle: 'anime',
          aspectRatio: '9:16', // vertical default → omitted from stored object
          preferredModel: 'vaporware-9000', // valid non-empty string → kept (free-form model id)
          qualityTier: '8k', // bad enum → dropped
        },
      }),
      { params },
    )
    expect(res.status).toBe(200)

    expect(captured.update).toBeDefined()
    expect(captured.update!.video_config).toEqual({
      visualStyle: 'anime',
      preferredModel: 'vaporware-9000',
      // aspectRatio (vertical default) and qualityTier (bad enum) are both absent.
      // voiceSlug is absent too, and NOT because it was malformed: the voice is no longer part of
      // video_config's writable surface. It is stored there but changed only through
      // `brand_voice`, because a slug riding in this blob cannot be told apart from a stale
      // client copy replaying the voice it cached at mount.
    })
  })

  it('rejects a brand voice the operator does not own (system/owned only) — #343 KTD3', async () => {
    const captured: { update?: Record<string, unknown> } = {}
    // video_voices lookup returns no row → the slug is neither a system voice nor operator-owned.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: updateClient(captured, null) } as never)

    // The gate moved with the field: the voice is now set through `brand_voice`, so that is where
    // ownership is enforced. The guarantee is unchanged.
    const res = await POST(
      req({ narration_voice: { slug: 'someone-elses-private-voice', source: 'video_voices' } }),
      { params },
    )
    // The narration read paths dropped their read-time ownership arm on the premise this write gate
    // exists; without it an operator could point client narration at another user's private voice.
    expect(res.status).toBe(400)
    expect(captured.update).toBeUndefined()
  })

  it('does not let an unowned voice in through video_config instead — #343 KTD3', async () => {
    // The gate moved to `brand_voice`; this proves the old door is shut rather than unguarded.
    const captured: { update?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: updateClient(captured, null) } as never)

    const res = await POST(
      req({ video_config: { voiceSlug: 'someone-elses-private-voice', visualStyle: 'anime' } }),
      { params },
    )

    // Not a 400 — there is nothing to refuse, because the slug is discarded rather than stored.
    expect(res.status).toBe(200)
    expect(captured.update!.video_config).not.toHaveProperty('voiceSlug')
  })

  it('stores video_config on CREATE when the workspace has no kit yet', async () => {
    const captured: { insert?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: actorClient(captured) } as never)

    const res = await POST(req({ video_config: { aspectRatio: '16:9' } }), { params })
    expect(res.status).toBe(200)
    expect(captured.insert!.video_config).toEqual({ aspectRatio: '16:9' })
  })

  it('leaves video_config untouched when the body omits it', async () => {
    const captured: { update?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: updateClient(captured) } as never)

    const res = await POST(req({ guidelines: 'hi' }), { params })
    expect(res.status).toBe(200)
    expect(captured.update).toBeDefined()
    expect('video_config' in captured.update!).toBe(false)
  })

  it('clears video_config to {} when an all-default config is sent', async () => {
    const captured: { update?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: updateClient(captured) } as never)

    const res = await POST(req({ video_config: { aspectRatio: '9:16' } }), { params })
    expect(res.status).toBe(200)
    // aspectRatio 9:16 is the native default → serialized to an empty object (all fields unset).
    expect(captured.update!.video_config).toEqual({})
  })

  it('carries a stored brand voice through a save that names no voice', async () => {
    // The other half of the same rule: this write is how the video-settings panel saves, and its
    // copy of `video_config` goes stale the moment someone picks a voice on the same screen.
    const captured: { update?: Record<string, unknown> } = {}
    const client = updateClient(captured)
    const originalFrom = client.from.bind(client)
    client.from = (table: string) => {
      if (table !== 'brand_kits') return originalFrom(table)
      const branch = originalFrom(table) as Record<string, unknown>
      branch.select = () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({
            data: { video_config: { voiceSlug: 'cherry', voiceSource: 'voice_samples' } },
            error: null,
          }),
        }),
      })
      return branch
    }
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client } as never)

    const res = await POST(req({ video_config: { aspectRatio: '16:9' } }), { params })

    expect(res.status).toBe(200)
    expect(captured.update!.video_config).toEqual({
      aspectRatio: '16:9', voiceSlug: 'cherry', voiceSource: 'voice_samples',
    })
  })
})

describe('POST workspace brand-kit — the studio catalogue arm', () => {
  it('admits only the providers the resolver can serve', async () => {
    // The code calls this closed set load-bearing: excluding just ElevenLabs would admit any provider
    // added later, which would store, show as in use, and resolve to nothing.
    admittedProviders.length = 0
    const captured: { update?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: updateClient(captured) } as never)

    const res = await POST(req({ narration_voice: { slug: 'cherry', source: 'voice_samples' } }), { params })

    expect(res.status).toBe(200)
    // ENG-1642 — ILMU is admitted (audio pieces narrate with it); ElevenLabs still is not.
    expect(admittedProviders).toEqual(['dashscope', 'ilmu'])
    expect(admittedProviders).not.toContain('elevenlabs')
    expect(captured.update!.video_config).toMatchObject({ voiceSlug: 'cherry', voiceSource: 'voice_samples' })
  })

  it('refuses a studio slug that is not in the catalogue', async () => {
    const captured: { update?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: updateClient(captured, null) } as never)

    const res = await POST(req({ narration_voice: { slug: 'gone', source: 'voice_samples' } }), { params })

    expect(res.status).toBe(400)
    expect(captured.update).toBeUndefined()
  })
})

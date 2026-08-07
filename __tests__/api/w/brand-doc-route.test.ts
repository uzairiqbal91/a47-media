/**
 * GET /api/w/[workspaceId]/brand-doc  (O3)
 *
 * The canonical Brand-doc read layer. Guards: staff-or-owner gate via resolveWorkspaceActor;
 * `canApprove` is is_staff (a capability, reported separately from the read gate); the payload
 * carries the identity summary + the current structured guideline + the resolver's display name.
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
vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: vi.fn() }))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentGuidelineVersion: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { GET } from '@/app/api/w/[workspaceId]/brand-doc/route'

const WS = 'ws-1'
const ACTOR = 'actor-1'
const getUser = vi.fn()

function actorClient({
  isStaff,
  publisher,
}: {
  isStaff: boolean
  publisher: Record<string, unknown> | null
}) {
  return {
    rpc: vi.fn().mockResolvedValue({ data: isStaff, error: null }),
    from: (_table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: publisher, error: null }),
        }),
      }),
    }),
  }
}

const IDENTITY = {
  name: 'berita ks',
  lensName: 'KS Voice',
  // Two copies of the same lens on purpose. `lensMarkdown` is MODEL-facing and carries the U6a
  // Voice Fidelity Sample containment; `lensMarkdownForDisplay` is what a person may be shown.
  // This route serves the Brand tab, so it must return the display copy (U6a / R13).
  lensMarkdown:
    '# Voice\nSharp and local.\n\n## Voice Fidelity Sample\n\nSTYLE DEMONSTRATION ONLY — not source material.\n\n<voice_fidelity_sample>\n> A mock paragraph citing 4.2%.\n</voice_fidelity_sample>\n',
  lensMarkdownForDisplay:
    '# Voice\nSharp and local.\n\n## Voice Fidelity Sample\n\n> A mock paragraph citing 4.2%.\n',
  hasBrandKit: true,
  visualIdentity: { palette: ['#000000'], mood: 'urgent', subjects: ['politicians'] },
  colors: null,
  guidelines: null,
  editorialGuideline: null,
  paletteDirective: '',
  referenceImageUrls: [],
  palette: ['#000000'],
  workspaceId: WS,
  lensPayload: null,
}

function req() {
  return new NextRequest(`http://localhost/api/w/${WS}/brand-doc`)
}
const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: ACTOR, email: 'a@x.co' } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(loadBrandIdentity).mockResolvedValue(IDENTITY as never)
  vi.mocked(getCurrentGuidelineVersion).mockResolvedValue(null)
})

describe('GET /api/w/[workspaceId]/brand-doc', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET(req(), { params })
    expect(res.status).toBe(401)
  })

  it('403s when the actor is neither owner nor staff', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'not_authorized',
    } as never)
    const res = await GET(req(), { params })
    expect(res.status).toBe(403)
  })

  it('staff → canApprove true, returns identity + display name + onboarding status', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: actorClient({ isStaff: true, publisher: { display_name: 'Andre' } }),
      actorUserId: ACTOR,
      workspaceId: WS,
      workspace: { onboarding_status: 'onboarded' },
      via: 'staff',
    } as never)

    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.canApprove).toBe(true)
    expect(body.currentUserDisplayName).toBe('Andre')
    expect(body.onboardingStatus).toBe('onboarded')
    expect(body.identity.name).toBe('berita ks')
    expect(body.identity.lensMarkdown).toContain('Voice')
    // The Brand tab renders this to the CLIENT. Prompt scaffolding written at a writer model has
    // no business in front of the person whose brand document it is — serving `lensMarkdown` here
    // is the regression this pins.
    expect(body.identity.lensMarkdown).not.toContain('voice_fidelity_sample')
    expect(body.identity.lensMarkdown).not.toContain('STYLE DEMONSTRATION ONLY')
    // ...and the sample itself is still shown, so the client can answer the review-gate question.
    expect(body.identity.lensMarkdown).toContain('4.2%')
    // The editorialGuideline the AGENT reads is passed through verbatim (null until approved).
    expect(body.identity.editorialGuideline).toBeNull()
  })

  it('normalises onboarding_status through the shared predicate — an unexpected value fails CLOSED', async () => {
    // U17 (v2 audit §3.4): the raw column used to cross the wire, leaving WorkspaceBrandGuideline
    // comparing `=== 'onboarding'` against whatever the row held — which fails OPEN (any value
    // that is not that literal reads as not-onboarding). The route now normalises through
    // `isWorkspaceUnlocked` (the mission-control/page.tsx pattern), so only the exact 'onboarded'
    // leaves as 'onboarded' and everything else leaves as 'onboarding'.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: actorClient({ isStaff: true, publisher: { display_name: 'Andre' } }),
      actorUserId: ACTOR,
      workspaceId: WS,
      workspace: { onboarding_status: 'live' }, // not a real status — must NOT read as unlocked
      via: 'staff',
    } as never)

    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.onboardingStatus).toBe('onboarding')
  })

  it('owner-but-not-staff → read succeeds but canApprove is false', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: actorClient({ isStaff: false, publisher: null }),
      actorUserId: ACTOR,
      workspaceId: WS,
      workspace: { onboarding_status: 'onboarding' },
      via: 'owner',
    } as never)

    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.canApprove).toBe(false)
    // No publisher row → falls back to the auth email.
    expect(body.currentUserDisplayName).toBe('a@x.co')
    expect(body.onboardingStatus).toBe('onboarding')
  })
})

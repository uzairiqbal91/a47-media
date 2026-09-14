/**
 * ENG-179 → ENG-185 — the graphic caption in the publish composer.
 *
 * ENG-179 WITHHELD a regulated workspace's graphic caption from this pre-fill. Its reason was
 * specific and is now gone: `loadPieceArtifact` handed a graphic `scanContent: {}`, so
 * `requiredDisclaimers` was enforced against an empty object and never against the caption, and
 * pre-filling would have put un-scanned prose into a regulated post.
 *
 * ENG-185 made the caption the scan surface, injects the required disclaimer into it at submit,
 * refuses to approve a caption without it, and refuses to publish one at the chokepoint. So there
 * is no longer un-scanned prose to withhold — and withholding would now be the harmful option,
 * because the caption the operator is being denied is the disclaimer-bearing one they must post.
 *
 * These tests pin the composer half. The enforcement half lives in
 * `__tests__/lib/compliance/gate-graphic-caption-disclaimer.test.ts`; without it, restoring this
 * pre-fill would be a regression rather than a completion.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const CAPTION = 'Port fees jump 40% across Gulf terminals. #shipping'
const DISCLAIMER = 'Capital at risk. Past performance is not a guide to future performance.'

const row: Record<string, unknown> = {
  id: 'co-1',
  run_id: 'run-1',
  client_workspace_id: 'ws-1',
  content: 'INFOGRAPHIC_FORMAT',
  review_status: 'draft',
  rejection_reason: null,
  carousel_copy: null,
  generated_image_urls: null,
  hero_image: null,
  audio_file: null,
  video_url: null,
  video_status: null,
  infographic_image: { image_url: 'https://cdn.example/g.png', caption: CAPTION },
  runs: null,
}

function table() {
  const builder: Record<string, unknown> = {}
  Object.assign(builder, {
    select: () => builder,
    eq: () => builder,
    single: async () => ({ data: row, error: null }),
    maybeSingle: async () => ({ data: row, error: null }),
    then: (onOk: (v: unknown) => unknown) => Promise.resolve(onOk({ data: [], error: null })),
  })
  return builder
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
  createServiceClient: async () => ({ from: () => table() }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({ ok: true, client: { from: () => table() } }),
  workspaceActorErrorResponse: () => new Response('{}', { status: 403 }),
}))
vi.mock('@/lib/social/posting-registry', () => ({ getPostablePlatforms: () => [] }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))

import { GET } from './route'

const params = Promise.resolve({ id: 'co-1' })

beforeEach(async () => {
  const { isRegulatedWorkspace } = await import('@/lib/compliance/regulated')
  vi.mocked(isRegulatedWorkspace).mockResolvedValue(false)
  row.content = 'INFOGRAPHIC_FORMAT'
  row.infographic_image = { image_url: 'https://cdn.example/g.png', caption: CAPTION }
  row.carousel_copy = null
  row.runs = null
})

// ENG-370 reintroduced an `isRegulatedWorkspace` call to this route — with the fresh justification
// the note below demanded, and for a DIFFERENT purpose than the one ENG-185 removed.
//
// What ENG-185 removed was a branch that WITHHELD CONTENT: a regulated workspace was denied its own
// graphic caption in the publish composer. What ENG-370 added is a flag that describes WHO MAY ACT:
// the review route 403s a regulated workspace by design, so the attention panel must know before it
// renders an approve/reject button rather than letting an operator click into a dead 403.
//
// The two are not the same branch and must not be pinned by the same test. Pinning the ABSENCE OF
// THE STRING was a proxy for the property that actually matters, and the proxy is now wrong while
// the property is unchanged — so these tests assert the property directly: whatever the route knows
// about regulation, the caption it hands back is byte-identical either way.
describe('graphic caption in the publish composer', () => {
  it('pre-fills the caption, with no regulated/non-regulated branch left in the route', async () => {
    const res = await GET({} as never, { params })
    const body = (await res.json()) as { defaultText: string }

    expect(body.defaultText).toBe(CAPTION)
    // …and it must never leak the format marker instead — the ENG-179 defect underneath all of this.
    expect(body.defaultText).not.toContain('INFOGRAPHIC_FORMAT')
  })

  it('withholds nothing from a REGULATED workspace — the caption is byte-identical either way', async () => {
    // The ENG-185 property, asserted against behaviour rather than against a source string. Run the
    // same request twice with the regulation answer flipped: every content field must match. If a
    // future change ever re-branches the BODY on regulation, this fails; a flag that only describes
    // who may act does not trip it.
    const { isRegulatedWorkspace } = await import('@/lib/compliance/regulated')

    vi.mocked(isRegulatedWorkspace).mockResolvedValue(false)
    const open = (await (await GET({} as never, { params })).json()) as Record<string, unknown>
    vi.mocked(isRegulatedWorkspace).mockResolvedValue(true)
    const gated = (await (await GET({} as never, { params })).json()) as Record<string, unknown>

    expect(gated.regulated).toBe(true)
    expect(open.regulated).toBe(false)
    // Everything else — the caption, the body, every diagnostic field — is identical.
    delete open.regulated
    delete gated.regulated
    expect(gated).toEqual(open)
  })

  it('pre-fills the DISCLAIMER-BEARING caption once the gate has injected one', async () => {
    // This is the whole point of restoring the pre-fill: what the operator gets handed is the
    // caption that will clear the publish chokepoint, not one they must remember to amend.
    row.infographic_image = {
      image_url: 'https://cdn.example/g.png',
      caption: `${CAPTION}\n\n${DISCLAIMER}`,
    }

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { defaultText: string }

    expect(body.defaultText).toContain(DISCLAIMER)
  })

  it('still SHOWS the caption on the detail panel', async () => {
    const res = await GET({} as never, { params })
    const body = (await res.json()) as { infographicImage: { caption: string } }

    // The approver has to be able to read what they are approving; the caption is bound by the
    // approval hash via `media.infographic_image` either way.
    expect(body.infographicImage.caption).toBe(CAPTION)
  })
})

describe('non-text detail title fallback', () => {
  it.each([
    ['video', '30-second video'],
    ['audio', 'Audio Short'],
    ['graphic', 'Carousel 7'],
  ])('keeps the legacy Untitled fallback for %s when the source title is absent', async (format, specName) => {
    row.content = { content: { title: 'Generated media title' } }
    row.runs = {
      publisher_id: 'u1',
      format_specs: { spec_name: specName, format },
      news: { title: null, summary: '' },
    }

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { title: string }

    expect(body.title).toBe('Untitled')
  })

  it('names a carousel from its cover headline when the news title is missing', async () => {
    row.content = 'CAROUSEL_FORMAT'
    row.carousel_copy = {
      slides: [{ source_content: { headline: 'E311 drops to 100km/h—101 gets you fined' } }],
    }
    row.runs = {
      publisher_id: 'u1',
      format_specs: { spec_name: 'Carousel 7', format: 'graphic' },
      news: { title: null, summary: '' },
    }

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { title: string }

    expect(body.title).toBe('E311 drops to 100km/h—101 gets you fined')
  })
})

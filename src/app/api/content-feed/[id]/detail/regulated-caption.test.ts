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

import { GET } from './route'

const params = Promise.resolve({ id: 'co-1' })

beforeEach(() => {
  row.content = 'INFOGRAPHIC_FORMAT'
  row.infographic_image = { image_url: 'https://cdn.example/g.png', caption: CAPTION }
  row.runs = null
})

// NOTE: there is deliberately no `regulated` toggle here any more. ENG-185 removed the route's
// `isRegulatedWorkspace` call outright, so a mock of it would be inert — three tests that read as
// "the regulated branch is covered" while executing a path byte-identical to the non-regulated one.
// The composer no longer discriminates at all; the gate does. That is the property under test.
describe('graphic caption in the publish composer', () => {
  it('pre-fills the caption, with no regulated/non-regulated branch left in the route', async () => {
    const res = await GET({} as never, { params })
    const body = (await res.json()) as { defaultText: string }

    expect(body.defaultText).toBe(CAPTION)
    // …and it must never leak the format marker instead — the ENG-179 defect underneath all of this.
    expect(body.defaultText).not.toContain('INFOGRAPHIC_FORMAT')
  })

  it('the route asks nothing about workspace regulation', async () => {
    // Pins the removal itself: if a regulated branch is ever reintroduced here, it must come with a
    // fresh justification, not silently ride an inert mock left behind by this change.
    const [{ readFile }, path] = await Promise.all([import('node:fs/promises'), import('node:path')])
    const src = await readFile(path.join(process.cwd(), 'src/app/api/content-feed/[id]/detail/route.ts'), 'utf8')
    expect(src).not.toContain('isRegulatedWorkspace')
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
})

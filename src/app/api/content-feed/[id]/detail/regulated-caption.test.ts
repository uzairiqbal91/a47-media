/**
 * ENG-179 — a REGULATED workspace's graphic caption must not pre-fill the publish composer.
 *
 * The caption is the one field this change made publishable that the disclaimer machinery never
 * sees: `loadPieceArtifact` hands a graphic `scanContent: {}` (its `content` is the
 * `'INFOGRAPHIC_FORMAT'` string, not an object), so `requiredDisclaimers` is enforced against that
 * empty object and never against the caption text. Pre-filling it would put un-scanned prose into a
 * regulated post — turning a gap the plan deliberately deferred into a live one.
 *
 * Non-regulated workspaces keep the caption: publishing the literal `INFOGRAPHIC_FORMAT` marker was
 * the defect this fixes, and it has no disclaimer regime to violate.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let regulated = false
const CAPTION = 'Port fees jump 40% across Gulf terminals. #shipping'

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
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: async () => regulated }))
vi.mock('@/lib/social/posting-registry', () => ({ getPostablePlatforms: () => [] }))

import { GET } from './route'

const params = Promise.resolve({ id: 'co-1' })

beforeEach(() => {
  regulated = false
})

describe('graphic caption in the publish composer', () => {
  it('pre-fills the caption on a NON-regulated workspace', async () => {
    const res = await GET({} as never, { params })
    const body = (await res.json()) as { defaultText: string; infographicImage: { caption: string } }

    expect(body.defaultText).toBe(CAPTION)
  })

  it('WITHHOLDS the caption from the composer on a regulated workspace', async () => {
    regulated = true

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { defaultText: string }

    expect(body.defaultText).toBe('')
    // …and it must never leak the format marker instead.
    expect(body.defaultText).not.toContain('INFOGRAPHIC_FORMAT')
  })

  it('still SHOWS the caption on the regulated detail panel — only the composer pre-fill is withheld', async () => {
    regulated = true

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { infographicImage: { caption: string } }

    // The approver has to be able to read what they are approving; the caption is bound by the
    // approval hash via `media.infographic_image` either way.
    expect(body.infographicImage.caption).toBe(CAPTION)
  })
})

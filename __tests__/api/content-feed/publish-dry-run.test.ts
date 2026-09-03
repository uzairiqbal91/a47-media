/**
 * POST /api/content-feed/[id]/publish — the internal "dry run".
 *
 * The old route was broken three ways (see the route's docstring): it authorized with a bare
 * workspace-exists check, it inserted `content_output_posts` rows the CHECK constraint rejects
 * (500 every time), and it skipped the compliance gate. This pins the fixed behavior.
 *
 * The load-bearing assertions:
 *   - it marks the piece published in OUR system and writes NO content_output_posts rows;
 *   - a caller who may not act in the workspace is refused;
 *   - the compliance chokepoint is enforced even though nothing is posted live.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => ({
  // Keep the REAL requireOnboarded (+ error mapper); stub only the lookup.
  ...(await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/compliance/publish-guard', async (importOriginal) => {
  // Keep the real PublishBlockedError + publishBlockedToHttp mapping; stub only the gate.
  const actual = await importOriginal<typeof import('@/lib/compliance/publish-guard')>()
  return { ...actual, assertPublishAllowed: vi.fn() }
})

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { assertPublishAllowed, PublishBlockedError } from '@/lib/compliance/publish-guard'
import { DELETE, POST } from '@/app/api/content-feed/[id]/publish/route'

const USER = 'user-1'
const WS = 'ws-1'
const CO = 'co-1'

const getUser = vi.fn()

// Records every table written to, so the test can prove content_output_posts is NEVER touched.
const writes: Array<{ table: string; op: string; payload?: unknown }> = []

function serviceDouble(reviewStatus: string, workspaceId: string | null, carouselCopy?: unknown) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.maybeSingle = () => Promise.resolve({ data: null, error: null })
      b.single = () => {
        if (table === 'content_outputs') {
          return Promise.resolve({
            // `content_class: 'creative'` so the Phase-2 source gate (sourcesGateReason) + claim check
            // this route now runs classify the row as FREE and pass it through — these tests exercise
            // the dry-run mechanics (no content_output_posts write, auth, compliance mapping), which are
            // orthogonal to the source gate; the gate itself is covered in publish-surface-coverage.test.
            // `content: null` → resolveArticleBody null → the claim check is skipped (creative anyway).
            data: {
              id: CO,
              review_status: reviewStatus,
              client_workspace_id: workspaceId,
              content_class: 'creative',
              created_at: null,
              sources: [],
              research_derived: false,
              content: null,
              carousel_copy: carouselCopy,
            },
            error: null,
          })
        }
        return Promise.resolve({ data: null, error: null })
      }
      b.update = (payload: unknown) => {
        writes.push({ table, op: 'update', payload })
        const updateResult = {
          eq: () => updateResult,
          then: (resolve: (value: { error: null }) => unknown) =>
            Promise.resolve({ error: null }).then(resolve),
        }
        return updateResult
      }
      b.insert = (payload: unknown) => {
        writes.push({ table, op: 'insert', payload })
        return Promise.resolve({ error: null })
      }
      b.upsert = (payload: unknown) => {
        writes.push({ table, op: 'upsert', payload })
        return Promise.resolve({ error: null })
      }
      return b
    },
  }
}

function req(method: 'POST' | 'DELETE' = 'POST', body: Record<string, unknown> = {}) {
  return new NextRequest(`http://localhost/api/content-feed/${CO}/publish`, {
    method,
    body: JSON.stringify({ confirm_internal_only: true, ...body }),
  })
}
const params = Promise.resolve({ id: CO })

beforeEach(() => {
  vi.clearAllMocks()
  writes.length = 0
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  // O6: the publish route reads actor.workspace.onboarding_status via requireOnboarded.
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    workspace: { onboarding_status: 'onboarded' },
  } as never)
  vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)
})

describe('publish dry run', () => {
  it('requires explicit confirmation that this is an internal-only status change', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('approved', WS) as never)
    const res = await POST(
      new NextRequest(`http://localhost/api/content-feed/${CO}/publish`, { method: 'POST' }),
      { params },
    )

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ code: 'confirmation_required' })
    expect(writes).toHaveLength(0)
  })

  it('marks an approved piece published and writes NO content_output_posts', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('approved', WS) as never)

    const res = await POST(req(), { params })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ published: 'internal' })

    // The whole point: the piece is marked published, and NOTHING was written to the broken
    // content_output_posts table.
    expect(writes).toContainEqual(
      expect.objectContaining({ table: 'content_outputs', op: 'update', payload: { review_status: 'published' } }),
    )
    expect(writes.some((w) => w.table === 'content_output_posts')).toBe(false)
  })

  it('refuses a caller who may not act in the workspace', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('approved', WS) as never)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)

    const res = await POST(req(), { params })

    expect(res.status).toBe(403)
    expect(writes.length).toBe(0) // nothing written
  })

  it('refuses an unapproved piece', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('draft', WS) as never)

    const res = await POST(req(), { params })

    expect(res.status).toBe(400)
    expect(writes.length).toBe(0)
  })

  it('enforces the compliance gate even for a dry run', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('approved', WS) as never)
    // A regulated piece with no independent approval: the gate throws, and the route must NOT
    // mark it published.
    vi.mocked(assertPublishAllowed).mockRejectedValue(
      new PublishBlockedError('not_approved', 'an independent approval is required'),
    )

    const res = await POST(req(), { params })

    // publishBlockedToHttp maps a blocked piece to the app's existing 409; the behavioural point
    // is that it is refused and the piece is NOT marked published.
    expect(res.status).toBe(409)
    expect(writes.some((w) => w.op === 'update')).toBe(false)
  })

  it('refuses to publish a THIS-PIPELINE carousel without versioned QA evidence', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('approved', WS, {
      slides: [{ content: { headline: 'Unverified slide' } }],
      // The renderer key is what puts a carousel under the gate at all.
      render_metadata: { renderer: 'html_css', version: 2 },
    }) as never)

    const res = await POST(req(), { params })
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ code: 'carousel_qa_required' })
    expect(writes.length).toBe(0)
  })

  it('GRANDFATHERS a pre-ENG-197 carousel — no renderer key, no snapshot, still publishable', async () => {
    // 979 live carousels look exactly like this. Gating them made 2 approved pieces unpublishable
    // with no remedy but a re-render, which itself resets the piece to `draft`.
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('approved', WS, {
      slides: [{ content: { headline: 'Made before this feature existed' } }],
    }) as never)

    const res = await POST(req(), { params })
    expect(res.status).not.toBe(422)
    expect(writes.length).toBeGreaterThan(0)
  })
})

describe('undo internal published mark', () => {
  it('returns a published item to Approved without touching external post records', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('published', WS) as never)

    const res = await DELETE(req('DELETE'), { params })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ reviewStatus: 'approved', changed: true })
    expect(writes).toContainEqual(
      expect.objectContaining({ table: 'content_outputs', op: 'update', payload: { review_status: 'approved' } }),
    )
    expect(writes.some((write) => write.table === 'content_output_posts')).toBe(false)
  })

  it('refuses on a regulated workspace and points at the compliance retraction', async () => {
    // Un-publishing a regulated piece is a RETRACTION: an audited transition that also attempts the
    // per-channel deletes. Flipping review_status here would leave compliance saying `published`
    // while the Workbench says `approved` — a still-live regulated post that looks withdrawn.
    const regulated = serviceDouble('published', WS)
    const base = regulated.from.bind(regulated)
    vi.mocked(createServiceClient).mockResolvedValue({
      from(table: string) {
        const builder = base(table) as Record<string, unknown>
        if (table === 'compliance_workspace_config') {
          builder.maybeSingle = () => Promise.resolve({ data: { jurisdiction: 'uae' }, error: null })
        }
        return builder
      },
    } as never)

    const res = await DELETE(req('DELETE'), { params })

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringContaining('compliance gate') })
    expect(writes.some((write) => write.op === 'update')).toBe(false)
  })

  it('requires explicit confirmation that external posts will remain live', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(serviceDouble('published', WS) as never)
    const res = await DELETE(
      new NextRequest(`http://localhost/api/content-feed/${CO}/publish`, { method: 'DELETE' }),
      { params },
    )

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ code: 'confirmation_required' })
    expect(writes).toHaveLength(0)
  })
})

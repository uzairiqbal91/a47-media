/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/editorial-guideline/generate` (U5).
 *
 * Helper behaviour (Config Seeder orchestration, validator pass-through) is
 * covered in `__tests__/lib/clients/editorial-guideline-seeder.test.ts`. The
 * route only adds the auth gate, the R1 Definitive-Master-Lens server-side
 * defense-in-depth, context assembly, and discriminator-to-HTTP mapping.
 *
 * The R1 gate resolves through `resolveApprovedLensVersion` (R38 · ENG-256),
 * so its outcome mapping is pinned here with one fixture PER outcome — the old
 * `is_current AND is_definitive` conjunction matched zero rows after a
 * re-generate, which made a live workspace unable to seed a guideline at all.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { ApprovedLensResolution } from '@/lib/lens/approved-lens'

const { resolveApprovedLensVersionMock } = vi.hoisted(() => ({
  resolveApprovedLensVersionMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return {
    ...actual,
    createStaffWorkspaceSession: vi.fn(),
  }
})
// PARTIAL mock: `findWorkspaceMasterLensId` stays REAL and runs against the session-client fake,
// so these tests exercise the actual lens-row lookup (its filters included); only the version
// resolution is driven per test.
vi.mock('@/lib/lens/approved-lens', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/lens/approved-lens')>()),
  resolveApprovedLensVersion: resolveApprovedLensVersionMock,
}))
vi.mock('@/lib/clients/editorial-guideline-seeder', () => ({
  generateEditorialGuidelineDraft: vi.fn(),
}))
vi.mock('@/lib/clients/build-brand-research', () => ({
  buildBrandResearchForWorkspace: vi.fn(async () => undefined),
}))
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: vi.fn(() => 'lock-key'),
  withAdvisoryLock: vi.fn(async (_client: unknown, _key: unknown, fn: () => Promise<unknown>) => ({
    acquired: true,
    result: await fn(),
  })),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { generateEditorialGuidelineDraft } from '@/lib/clients/editorial-guideline-seeder'
import { POST } from '@/app/api/clients/[workspaceId]/editorial-guideline/generate/route'

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_A = '11111111-1111-1111-1111-111111111111'
const LENS_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc'

const getUser = vi.fn()

const PARAMS = { params: Promise.resolve({ workspaceId: WORKSPACE_A }) }

const request = () =>
  new NextRequest(`http://localhost/api/clients/${WORKSPACE_A}/editorial-guideline/generate`, {
    method: 'POST',
  })

/** Chainable session-client fake for the lens-row lookup + the context reads past the gate. */
function makeSessionClient(cfg: { masterLensRow?: { id: string } | null; lensLookupFails?: boolean }) {
  const filters: Record<string, Array<[string, string, unknown]>> = {}
  function builder(table: string) {
    const b: Record<string, unknown> = {}
    const record = (method: string) => (col: string, val: unknown) => {
      ;(filters[table] ??= []).push([method, col, val])
      return b
    }
    b.select = () => b
    b.eq = record('eq')
    b.is = record('is')
    b.order = () => b
    b.limit = () => b
    b.maybeSingle = async () => {
      if (table === 'lenses') {
        if (cfg.lensLookupFails) return { data: null, error: { message: 'boom' } }
        return { data: cfg.masterLensRow ?? null, error: null }
      }
      if (table === 'client_workspaces') return { data: { sample_inputs: [] }, error: null }
      return { data: null, error: null }
    }
    return b
  }
  return { client: { from: (t: string) => builder(t) }, filters }
}

function setup(cfg: {
  resolution: ApprovedLensResolution
  masterLensRow?: { id: string } | null
  lensLookupFails?: boolean
}) {
  getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  const session = makeSessionClient({
    masterLensRow: cfg.masterLensRow === undefined ? { id: LENS_ID } : cfg.masterLensRow,
    lensLookupFails: cfg.lensLookupFails,
  })
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: {
      id: WORKSPACE_A,
      name: 'WS A',
      am_user_id: null,
      editorial_owner_name: null,
      interview_date: null,
      primary_beats: null,
    } as never,
    client: session.client as never,
    workspaceId: WORKSPACE_A,
  })
  resolveApprovedLensVersionMock.mockReset()
  resolveApprovedLensVersionMock.mockResolvedValue(cfg.resolution)
  return session
}

beforeEach(() => vi.clearAllMocks())

describe('POST /api/clients/[workspaceId]/editorial-guideline/generate', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')

  it('400 with { error: no_definitive_master_lens } when the workspace has no master lens ROW', async () => {
    // The lookup is `lenses` by (client_workspace_id, lens_type='master'), non-archived — NOT the
    // drifting `workspace.lens_id` pointer. No row → the true no-lens 400, resolver never called.
    // The lookup runs REAL (partial mock), so its three conjuncts are pinned here one by one:
    // dropping the workspace filter reads another tenant's lens, dropping lens_type reads a
    // sample lens, dropping archived_at resurrects a deleted one.
    const session = setup({ resolution: { outcome: 'none', version: null }, masterLensRow: null })
    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('no_definitive_master_lens')
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    const lensFilters = session.filters.lenses ?? []
    expect(lensFilters).toContainEqual(['eq', 'client_workspace_id', WORKSPACE_A])
    expect(lensFilters).toContainEqual(['eq', 'lens_type', 'master'])
    expect(lensFilters).toContainEqual(['is', 'archived_at', null])
  })

  it('500 with { error: lens_read_failed } when the master-lens LOOKUP fails — not "promote your lens"', async () => {
    setup({ resolution: { outcome: 'none', version: null }, lensLookupFails: true })
    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('lens_read_failed')
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    expect(generateEditorialGuidelineDraft).not.toHaveBeenCalled()
  })

  // One fixture PER non-definitive outcome — a compound fixture would let the gate mutate into
  // `outcome === 'awaiting_promotion'`-shaped (or any single-outcome check) and survive.

  it('400 when the master lens is awaiting promotion — unapproved is not approved', async () => {
    setup({ resolution: { outcome: 'awaiting_promotion', version: null } })
    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('no_definitive_master_lens')
    expect(generateEditorialGuidelineDraft).not.toHaveBeenCalled()
  })

  it('400 on newest_current — a sample/qa lens is not an approved MASTER lens', async () => {
    // Honesty note (mutation-checked): this refusal is enforced TWICE — the outcome gate and
    // `getMasterLensMarkdown`'s own `lens_type === 'master'` check — and a `newest_current`
    // version can never carry lens_type 'master' by resolver contract, so a gate mutation that
    // admits newest_current is behaviorally masked by the backstop. This fixture therefore pins
    // the RESPONSE (a sample-lens workspace cannot seed), not which layer refused; the
    // awaiting_promotion and none fixtures above/below are the ones that kill gate mutations.
    setup({
      resolution: {
        outcome: 'newest_current',
        version: { id: 'lv-s', version_number: 1, is_definitive: false, lens_type: 'sample', json_payload: {} },
      },
    })
    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('no_definitive_master_lens')
    expect(generateEditorialGuidelineDraft).not.toHaveBeenCalled()
  })

  it('400 when the lens genuinely has no versions', async () => {
    setup({ resolution: { outcome: 'none', version: null } })
    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('no_definitive_master_lens')
    expect(generateEditorialGuidelineDraft).not.toHaveBeenCalled()
  })

  it('500 with { error: lens_read_failed } when the resolver read fails — NOT the 400', async () => {
    // A failed read rendered as 'no_definitive_master_lens' sends the AM to promote a lens they
    // already promoted; 500 carries the retry semantics the transient failure deserves.
    setup({ resolution: { outcome: 'error', version: null } })
    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('lens_read_failed')
    expect(generateEditorialGuidelineDraft).not.toHaveBeenCalled()
  })

  it('a definitive-but-no-longer-current version passes the gate (post-regenerate workspace can seed)', async () => {
    // The exact window the dead conjunction refused: promoted row left behind by a re-generate.
    // The seeder is mocked to ai_error, so a 500/ai_error response — not the gate's 400 — proves
    // the gate passed AND that the seeder received the PROMOTED document.
    setup({
      resolution: {
        outcome: 'definitive',
        version: {
          id: 'lv-promoted',
          version_number: 4,
          is_definitive: true,
          lens_type: 'master',
          json_payload: { master_lens_md: '# Promoted Lens' },
        },
      },
    })
    vi.mocked(generateEditorialGuidelineDraft).mockResolvedValue({
      status: 'ai_error',
      message: 'seeder not under test',
    } as never)

    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('ai_error')
    expect(generateEditorialGuidelineDraft).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ masterLensMarkdown: '# Promoted Lens' }),
    )
    // Resolved against the LENS ROW's id — the one lookup rule shared by all three surfaces.
    expect(resolveApprovedLensVersionMock).toHaveBeenCalledWith(expect.anything(), LENS_ID)
  })

  it('422 with { error: document_too_long, limit, actual } on the typed budget refusal (U13 round 2)', async () => {
    // The generator's PromptDocumentBudgetError used to ESCAPE as a route 500; it is now a typed
    // status this route maps to an actionable 4xx (same permanence argument as the validator 422).
    setup({
      resolution: {
        outcome: 'definitive',
        version: {
          id: 'lv-promoted',
          version_number: 4,
          is_definitive: true,
          lens_type: 'master',
          json_payload: { master_lens_md: '# Promoted Lens' },
        },
      },
    })
    vi.mocked(generateEditorialGuidelineDraft).mockResolvedValue({
      status: 'document_too_long',
      tag: 'master_lens',
      actualChars: 30_000,
      maxChars: 29_088,
    } as never)

    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toBe('document_too_long')
    expect(body.limit).toBe(29_088)
    expect(body.actual).toBe(30_000)
    expect(body.detail).toMatch(/Master Lens document/)
  })

  it.todo(
    '422 with { error: validation_error, details: { missing, extra, type_mismatches } } on validator failure (B3 / api-010)',
  )
  it.todo('201 with { guideline_id, version_id, version_number, json_payload } on success')
  it.todo('writes a client_workspace_audit_log row with field=editorial_guideline_generated on success')
  // B4 / rel-003: advisory lock — a double-fire returns 409 immediately
  // without launching a second LLM run.
  it.todo(
    '409 with { error: generate_in_progress } when another generate is already running for this workspace (B4 / rel-003)',
  )
  // B4 / rel-003 guardrail: lock must release on LLM error so the next
  // attempt is not stuck.
  it.todo(
    'releases the advisory lock even when the Config Seeder throws (B4 / rel-003)',
  )

  it('exports maxDuration = 300 for the long-running Config Seeder', async () => {
    const mod = await import(
      '@/app/api/clients/[workspaceId]/editorial-guideline/generate/route'
    )
    expect(mod.maxDuration).toBe(300)
  })
})

/**
 * U4 (ENG-33): the edit-text write path — in-place save on the current version, citation-drop
 * guard before any write (R9/R10), approval void via onContentEdited (R11), workspace actor
 * authz exactly like regenerate-slide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatSourceFootnote } from '@/lib/content/sources'

let currentUser: { id: string } | null = { id: 'user-1' }
let actorOk = true
let contentRow: Record<string, unknown> | null = null
// The rows the write's `.select('id')` returns — non-empty means the is_current CAS matched.
let updateResult: Array<{ id: string }> | null = [{ id: 'co-1' }]
let updateErrorVal: { message: string } | null = null
const updates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []
const resolverCalls: Array<[string, string]> = []
const editedCalls: Array<[unknown, string, string | null]> = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  createServiceClient: async () => ({
    rpc: async (name: string) => {
      if (name === 'is_staff') return { data: true, error: null }
      return { data: [], error: null }
    },
    from: () => {
      const state = { op: 'select', vals: null as Record<string, unknown> | null, filters: {} as Record<string, unknown> }
      const b: Record<string, unknown> = {}
      // `.select()` is the first call of the read chain (returns the builder) and the terminal call
      // of the write chain (`.update().eq().eq().select('id')` → resolves the update result).
      b.select = () => {
        if (state.op === 'update') {
          updates.push({ vals: state.vals!, filters: { ...state.filters } })
          return Promise.resolve({ data: updateResult, error: updateErrorVal })
        }
        return b
      }
      b.update = (vals: Record<string, unknown>) => { state.op = 'update'; state.vals = vals; return b }
      b.eq = (col: string, val: unknown) => { state.filters[col] = val; return b }
      b.single = async () => ({ data: contentRow, error: contentRow ? null : { code: 'PGRST116' } })
      return b
    },
  }),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return {
    ...actual,
    resolveWorkspaceActor: async (workspaceId: string, userId: string) => {
      resolverCalls.push([workspaceId, userId])
      return actorOk
        ? { ok: true, workspace: { id: workspaceId }, workspaceId, actorUserId: userId, via: 'owner' }
        : { ok: false, reason: 'not_authorized' }
    },
  }
})

vi.mock('@/lib/compliance/gate', () => ({
  onContentEdited: async (client: unknown, id: string, userId: string | null) => {
    editedCalls.push([client, id, userId])
    return { voided: true, reason: 'voided' }
  },
}))

import { POST } from './route'

const ctx = { params: Promise.resolve({ id: 'co-1' }) }
const req = (payload: unknown) => ({ json: async () => payload }) as never

const SOURCES = [
  { url: 'https://www.reuters.com/a', source_name: 'Reuters' },
  { url: 'https://www.bloomberg.com/b', source_name: 'Bloomberg' },
]
const PROSE = '## Headline\n\nFirst paragraph.\n\nSecond paragraph stays.'
const WITH_SOURCES = PROSE + formatSourceFootnote(SOURCES)

function rowWith(content: unknown, isCurrent = true, reviewStatus: string | null = 'draft') {
  return { id: 'co-1', client_workspace_id: 'ws-1', content, is_current: isCurrent, review_status: reviewStatus }
}

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'user-1' }
  actorOk = true
  updates.length = 0
  resolverCalls.length = 0
  editedCalls.length = 0
  updateResult = [{ id: 'co-1' }]
  updateErrorVal = null
  contentRow = rowWith({ content: { title: 'T', body: WITH_SOURCES } })
})

describe('POST content-feed/[id]/edit-text (U4)', () => {
  it('401 when unauthenticated', async () => {
    currentUser = null
    expect((await POST(req({ body: 'x' }), ctx)).status).toBe(401)
    expect(updates).toHaveLength(0)
  })

  it('400 on a missing/empty body', async () => {
    expect((await POST(req({}), ctx)).status).toBe(400)
    expect((await POST(req({ body: '   ' }), ctx)).status).toBe(400)
    expect(updates).toHaveLength(0)
  })

  it('404 when the content row does not exist', async () => {
    contentRow = null
    expect((await POST(req({ body: 'x' }), ctx)).status).toBe(404)
  })

  it('AE4: a prose edit persists in place and voids approval with the real editor uid', async () => {
    const next = WITH_SOURCES.replace('First paragraph.', 'First paragraph, corrected.')
    const res = await POST(req({ body: next }), ctx)

    expect(res.status).toBe(200)
    expect(updates).toHaveLength(1)
    const written = updates[0].vals.content as { content: { body: string } }
    expect(written.content.body).toBe(next)
    // The write is conditioned on the current version (is_current CAS), not just the id.
    expect(updates[0].filters).toEqual({ id: 'co-1', is_current: true })
    // Approval void runs with the authenticated editor (SoD last-editor prong), not null/system.
    expect(editedCalls).toHaveLength(1)
    expect(editedCalls[0][1]).toBe('co-1')
    expect(editedCalls[0][2]).toBe('user-1')
  })

  it('R11/AE4: editing an approved non-regulated piece resets content_outputs.review_status to draft', async () => {
    // No compliance_pieces row exists for a non-regulated workspace, so onContentEdited is a no-op
    // on review_status — the route must reset it in its own write or the piece stays publishable.
    contentRow = rowWith({ content: { title: 'T', body: WITH_SOURCES } }, true, 'approved')
    const next = WITH_SOURCES.replace('First paragraph.', 'Edited.')
    const res = await POST(req({ body: next }), ctx)

    expect(res.status).toBe(200)
    expect(updates).toHaveLength(1)
    expect(updates[0].vals.review_status).toBe('draft')
  })

  it('does not touch review_status when the piece is already draft', async () => {
    const next = WITH_SOURCES.replace('First paragraph.', 'Edited.')
    await POST(req({ body: next }), ctx)
    expect('review_status' in updates[0].vals).toBe(false)
  })

  it('409 stale_edit when the is_current CAS matches no row (concurrent supersede)', async () => {
    updateResult = [] // the .eq('is_current', true) filter matched nothing
    const next = WITH_SOURCES.replace('First paragraph.', 'Edited.')
    const res = await POST(req({ body: next }), ctx)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('stale_edit')
    expect(editedCalls).toHaveLength(0)
  })

  it('409 stale_edit when baseBody no longer matches the stored body (concurrent save)', async () => {
    const next = WITH_SOURCES.replace('First paragraph.', 'Edited.')
    const res = await POST(req({ body: next, baseBody: 'a body the editor loaded that is now stale' }), ctx)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('stale_edit')
    expect(updates).toHaveLength(0)
    expect(editedCalls).toHaveLength(0)
  })

  it('proceeds when baseBody matches the current stored body', async () => {
    const res = await POST(req({ body: WITH_SOURCES.replace('## Headline', '## New'), baseBody: WITH_SOURCES }), ctx)
    expect(res.status).toBe(200)
    expect(updates).toHaveLength(1)
  })

  it('500 when the update itself errors, and approval void does not run', async () => {
    updateErrorVal = { message: 'db exploded' }
    const next = WITH_SOURCES.replace('First paragraph.', 'Edited.')
    expect((await POST(req({ body: next }), ctx)).status).toBe(500)
    expect(editedCalls).toHaveLength(0)
  })

  it('400 when body exceeds MAX_BODY_CHARS', async () => {
    const huge = WITH_SOURCES + 'x'.repeat(100_001)
    const res = await POST(req({ body: huge }), ctx)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/too large/)
    expect(updates).toHaveLength(0)
  })

  it('AE2: a body that drops the Sources: block returns 409 and does not write', async () => {
    const res = await POST(req({ body: PROSE }), ctx)

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.code).toBe('citation_dropped')
    expect(json.droppedUrls).toHaveLength(2)
    expect(updates).toHaveLength(0)
    expect(editedCalls).toHaveLength(0)
  })

  it('409 when the Sources: header survives but one source URL is dropped (integrity, not presence)', async () => {
    const next = PROSE + `\n\n---\nSources:\n1. Reuters — https://www.reuters.com/a`
    const res = await POST(req({ body: next }), ctx)

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.droppedUrls).toEqual(['https://www.bloomberg.com/b'])
    expect(updates).toHaveLength(0)
  })

  it('AE1: a body that keeps the full source-URL set and edits prose persists', async () => {
    const next = WITH_SOURCES.replace('## Headline', '## Better headline')
    expect((await POST(req({ body: next }), ctx)).status).toBe(200)
    expect(updates).toHaveLength(1)
  })

  it('reads and writes back to `full_text`, never orphaning the body into a new `body` key', async () => {
    contentRow = rowWith({ content: { title: 'T', full_text: WITH_SOURCES } })
    const next = WITH_SOURCES.replace('First paragraph.', 'Edited.')
    const res = await POST(req({ body: next }), ctx)

    expect(res.status).toBe(200)
    const written = updates[0].vals.content as { content: Record<string, unknown> }
    expect(written.content.full_text).toBe(next)
    expect('body' in written.content).toBe(false)
    expect(written.content.title).toBe('T')
  })

  it('writes a bare-string body as a bare string', async () => {
    contentRow = rowWith(WITH_SOURCES)
    const next = WITH_SOURCES.replace('First paragraph.', 'Edited.')
    expect((await POST(req({ body: next }), ctx)).status).toBe(200)
    expect(updates[0].vals.content).toBe(next)
  })

  it('a caller failing resolveWorkspaceActor gets the 403 workspaceActorErrorResponse and no write', async () => {
    actorOk = false
    const res = await POST(req({ body: WITH_SOURCES }), ctx)

    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error).toBe('Workspace not found or access denied')
    expect(updates).toHaveLength(0)
    expect(editedCalls).toHaveLength(0)
  })

  it('authorizes via the actor resolver on the row workspace (staff path: service-client write, resolver gate)', async () => {
    await POST(req({ body: WITH_SOURCES }), ctx)
    expect(resolverCalls).toEqual([['ws-1', 'user-1']])
    expect(updates).toHaveLength(1)
  })

  it('403 when the content is not workspace-bound', async () => {
    contentRow = rowWith({ content: { body: 'x' } })
    ;(contentRow as Record<string, unknown>).client_workspace_id = null
    expect((await POST(req({ body: 'y' }), ctx)).status).toBe(403)
    expect(updates).toHaveLength(0)
  })

  it('409 when the row is not the current version', async () => {
    contentRow = rowWith({ content: { body: 'x' } }, false)
    expect((await POST(req({ body: 'y' }), ctx)).status).toBe(409)
    expect(updates).toHaveLength(0)
  })

  it('400 when the content shape has no editable text body', async () => {
    contentRow = rowWith({ slides: [] })
    expect((await POST(req({ body: 'y' }), ctx)).status).toBe(400)
    expect(updates).toHaveLength(0)
  })

  it('400 (never overwrites) when content is a bare format sentinel — carousel/infographic row', async () => {
    // A carousel row stores `content: 'CAROUSEL_FORMAT'`; resolveArticleBody must reject the
    // sentinel as non-editable so an edit-text POST can't overwrite the format signal with prose.
    for (const sentinel of ['CAROUSEL_FORMAT', 'INFOGRAPHIC_FORMAT']) {
      updates.length = 0
      contentRow = rowWith(sentinel)
      const res = await POST(req({ body: 'malicious prose' }), ctx)
      expect(res.status).toBe(400)
      expect(updates).toHaveLength(0)
      expect(editedCalls).toHaveLength(0)
    }
  })
})

describe('ENG-588 (1a) — a body loaded with signed picture links saves the stored pointer', () => {
  const ORIGIN = 'https://proj.supabase.co'
  const stored = `${ORIGIN}/storage/v1/object/public/hero-images/run-1/hero-v1.png`
  const signed = `${ORIGIN}/storage/v1/object/sign/hero-images/run-1/hero-v1.png?token=eyJ.abc.def`
  const storedBody = `${PROSE}\n\n![](${stored})`

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
    contentRow = rowWith({ content: { title: 'T', body: storedBody } })
  })
  afterEach(() => vi.unstubAllEnvs())

  it('writes the public pointer, never a token, and the signed baseBody still matches', async () => {
    const edited = storedBody.replace('First paragraph.', 'First paragraph, corrected.')
    const res = await POST(req({ body: edited.replace(stored, signed), baseBody: storedBody.replace(stored, signed) }), ctx)
    expect(res.status).toBe(200)
    const written = (updates[0].vals.content as { content: { body: string } }).content.body
    expect(written).toBe(edited)
    expect(written).not.toContain('token=')
  })

  it('reads an untouched signed body as no change (no flag clearing, no verdict change)', async () => {
    const res = await POST(req({ body: storedBody.replace(stored, signed), baseBody: storedBody.replace(stored, signed) }), ctx)
    expect(res.status).toBe(200)
    expect((updates[0].vals.content as { content: { body: string } }).content.body).toBe(storedBody)
    expect(updates[0].vals).not.toHaveProperty('article_requirements_status')
  })
})

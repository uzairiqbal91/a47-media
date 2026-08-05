/**
 * U9a · R17 + KTD8 — the scoped definitive-master-lens predicate.
 *
 * This predicate is the whole of R17: it is what the onboarding page asks to decide whether a
 * workspace is promoted-but-locked. Production holds 50 Definitive `qa` versions on legacy operator
 * lenses owned by ordinary publishers, so the SCOPING is the safety property, not a detail.
 *
 * The tests below assert the FILTERS the query applies, not just its return value. A predicate that
 * returned the right answer for the wrong reason — because a clause was dropped and the fixture
 * happened not to exercise it — is exactly the failure R17 cannot afford, and a mock that merely
 * tolerated any chain could not tell the difference. Each clause is pinned individually, so removing
 * any one of them turns exactly one test red.
 */
import { describe, it, expect, vi } from 'vitest'
import { workspaceHasDefinitiveMasterLens } from '@/lib/clients/definitive-master-lens'

const WS = '11111111-1111-1111-1111-111111111111'

type Filter = [op: string, col: string, val: unknown]

/**
 * A chainable PostgREST stub that records every filter applied before the query is awaited.
 * `rows` is what the awaited query resolves to; `error` makes it fail.
 */
function makeClient(opts: { rows?: unknown[]; error?: string } = {}) {
  const filters: Filter[] = []
  let selected: string | undefined

  const builder: Record<string, unknown> = {}
  builder.select = (cols: string) => {
    selected = cols
    return builder
  }
  builder.eq = (col: string, val: unknown) => {
    filters.push(['eq', col, val])
    return builder
  }
  builder.is = (col: string, val: unknown) => {
    filters.push(['is', col, val])
    return builder
  }
  // `.limit()` is the last call in the chain, so the builder itself must be thenable — this is what
  // makes `await query` resolve without a terminal method.
  builder.limit = (n: number) => {
    filters.push(['limit', 'limit', n])
    return builder
  }
  builder.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({
      data: opts.error ? null : opts.rows ?? [],
      error: opts.error ? { message: opts.error } : null,
    }).then(resolve)

  const from = vi.fn().mockImplementation((table: string) => {
    if (table !== 'lens_versions') throw new Error(`unexpected table ${table}`)
    return builder
  })

  return {
    client: { from } as never,
    filters,
    from,
    selected: () => selected,
  }
}

const MATCH = [{ id: 'v1', lenses: { id: 'l1' } }]

describe('workspaceHasDefinitiveMasterLens — R17 scoping', () => {
  it('answers present when the query matches', async () => {
    const { client } = makeClient({ rows: MATCH })
    await expect(workspaceHasDefinitiveMasterLens(client, WS)).resolves.toEqual({
      ok: true,
      present: true,
    })
  })

  it('answers a definite NO — not an error — when nothing matches', async () => {
    const { client } = makeClient({ rows: [] })
    await expect(workspaceHasDefinitiveMasterLens(client, WS)).resolves.toEqual({
      ok: true,
      present: false,
    })
  })

  it('requires the VERSION to be a definitive master version', async () => {
    const { client, filters } = makeClient({ rows: MATCH })
    await workspaceHasDefinitiveMasterLens(client, WS)
    expect(filters).toContainEqual(['eq', 'is_definitive', true])
    expect(filters).toContainEqual(['eq', 'lens_type', 'master'])
  })

  it("requires the LENS ROW to be a master lens — the version's own type is not enough", async () => {
    // Both clauses are needed. A `qa` lens can carry a version row whose `lens_type` says master;
    // it is the lens row that decides what the lens IS.
    const { client, filters } = makeClient({ rows: MATCH })
    await workspaceHasDefinitiveMasterLens(client, WS)
    expect(filters).toContainEqual(['eq', 'lenses.lens_type', 'master'])
  })

  it('scopes to THIS workspace', async () => {
    // The clause that keeps production's 50 legacy `qa`/operator Definitive versions out.
    const { client, filters } = makeClient({ rows: MATCH })
    await workspaceHasDefinitiveMasterLens(client, WS)
    expect(filters).toContainEqual(['eq', 'lenses.client_workspace_id', WS])
  })

  it('excludes archived lenses', async () => {
    // CLAUDE.md: "**Lenses**: always `.is('archived_at', null)`."
    const { client, filters } = makeClient({ rows: MATCH })
    await workspaceHasDefinitiveMasterLens(client, WS)
    expect(filters).toContainEqual(['is', 'lenses.archived_at', null])
  })

  it('uses an INNER join so the lens-row clauses filter rather than decorate', async () => {
    // Without `!inner`, PostgREST returns the version row with a null embedded lens instead of
    // dropping it — every lens-row clause above would silently stop filtering.
    const { client, selected } = makeClient({ rows: MATCH })
    await workspaceHasDefinitiveMasterLens(client, WS)
    expect(selected()).toContain('lenses!inner')
  })

  it('does NOT filter on is_current — a superseded promotion still evidences go-live', async () => {
    // Unlocking is write-once (R31). A version promoted and since superseded by a newer draft still
    // proves this client's lens reached Definitive, so adding `is_current` here would make the
    // answer depend on whether anyone re-generated. This is the clause whose ABSENCE is the contract.
    const { client, filters } = makeClient({ rows: MATCH })
    await workspaceHasDefinitiveMasterLens(client, WS)
    expect(filters.map((f) => f[1])).not.toContain('is_current')
  })
})

describe('workspaceHasDefinitiveMasterLens — KTD8 error contract', () => {
  it('returns ok:false on a query error and never collapses it into present:false', async () => {
    // The entire reason this module exists rather than reusing `getDefinitiveLensIds`, which logs
    // and returns an empty set — making "the read failed" and "no definitive lens" the same value.
    const result = await workspaceHasDefinitiveMasterLens(
      makeClient({ error: 'connection reset' }).client,
      WS,
    )
    expect(result.ok).toBe(false)
    expect(result).not.toHaveProperty('present')
    if (!result.ok) {
      expect(result.error).toContain('connection reset')
      expect(result.error).toContain(WS)
    }
  })
})

/**
 * `loadRosterWriterConstraintStates` — the roster's adoption measurement read (U15 · R45, KD18).
 *
 * The mock is a small QUERY ENGINE over fixture rows, not a chain that tolerates anything: every
 * `.eq` / `.in` / `.is` actually filters, and the SELECT PROJECTION is applied too — a row only
 * carries the columns the select string named. That last part is what makes the resolver-throw
 * catch arm testable: a fixture row missing `version_number` reaches `resolveWriterConstraints`
 * missing it, the resolver throws, and the catch arm's `unknown` is pinned (flip it to
 * `house_defaults` and a test dies).
 *
 * The central mutation catch: the #529 fixture holds BOTH a definitive-unconfirmed row and a
 * current-confirmed row for one lens, so flipping the batched arm's `.eq('is_definitive', true)`
 * to `is_current` (the exact mistake the onboarding card shipped with) returns the confirmed
 * draft and turns the test red.
 *
 * Coverage:
 *   - confirmed definitive version → `confirmed` with the row's date
 *   - unconfirmed definitive version → `house_defaults` (the ONLY state that claims house limits)
 *   - confirmation on the superseded CURRENT draft while the definitive is unconfirmed
 *     → `house_defaults` (the version whose confirmation counts is the writer's)
 *   - no master lens / no definitive version → `no_promoted_lens` (nothing generates; claiming
 *     "house defaults" there would be a sentence about a run that never happens)
 *   - lens-pointer divergence (workspace.lens_id ≠ the lens-row rule's answer, including an
 *     archived-only lens the row rule cannot see) → `unknown` + a deduped ops alert
 *   - a failed read → `unknown` for the FAILED CHUNK's rows only; healthy chunks keep answers;
 *     ONE deduped ops alert per load
 *   - an unexpected throw → every row `unknown`, promise still resolves (the page's Promise.all)
 *   - a partial confirmation row resolves house, same as the writer
 *   - every requested id gets an entry; empty input issues no query; `.in()` chunks at 50
 *   - the batched select literal is bound to `WRITER_CONSTRAINT_COLUMNS` and is what the query sends
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn().mockResolvedValue(undefined),
}))
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import {
  loadRosterWriterConstraintStates,
  type RosterWorkspaceRef,
} from '@/lib/mission-control/roster-writer-constraints'
import { DEFINITIVE_BATCH_COLUMNS } from '@/lib/lens/approved-lens'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'

const WS = 'ws-1'
const LENS = 'lens-1'
const DEF_VERSION = 'version-definitive'
const CUR_VERSION = 'version-current'

type Row = Record<string, unknown>

interface Capture {
  /** Every select string, per table. */
  selects: Array<[string, string]>
  /** Every `.is(col, val)` applied to the lenses read. */
  lensIs: Array<[string, unknown]>
  /** from() invocations per table — the chunking assertion counts these. */
  calls: Record<string, number>
}

/**
 * A thenable builder that APPLIES filters and the select projection to the fixture rows.
 * `errorOn` fails every read of a table; `failChunkContaining` fails only the chunk whose `.in()`
 * values include the named id — the per-chunk isolation fixtures ride on it.
 */
function makeClient(
  fixtures: {
    lenses?: Row[]
    lensVersions?: Row[]
    errorOn?: 'lenses' | 'lens_versions'
    failChunkContaining?: { table: 'lenses' | 'lens_versions'; id: string }
  } = {},
): { client: never; capture: Capture } {
  const capture: Capture = { selects: [], lensIs: [], calls: {} }
  const tables: Record<string, Row[]> = {
    lenses: fixtures.lenses ?? [],
    lens_versions: fixtures.lensVersions ?? [],
  }
  const client = {
    from(table: string) {
      if (!(table in tables)) throw new Error(`unexpected table ${table}`)
      capture.calls[table] = (capture.calls[table] ?? 0) + 1
      const rows = tables[table]
      const filters: Array<(r: Row) => boolean> = []
      let selected = ''
      let inValues: unknown[] = []
      const builder: Record<string, unknown> = {
        select(cols: string) {
          selected = cols
          capture.selects.push([table, cols])
          return builder
        },
        in(col: string, vals: unknown[]) {
          inValues = vals
          filters.push((r) => vals.includes(r[col]))
          return builder
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val)
          return builder
        },
        is(col: string, val: unknown) {
          if (table === 'lenses') capture.lensIs.push([col, val])
          filters.push((r) => r[col] === val)
          return builder
        },
        then(resolve: (v: unknown) => unknown) {
          const chunkFails =
            fixtures.errorOn === table ||
            (fixtures.failChunkContaining?.table === table &&
              inValues.includes(fixtures.failChunkContaining.id))
          if (chunkFails) {
            return Promise.resolve({ data: null, error: { message: 'boom' } }).then(resolve)
          }
          // The projection: a row only carries the columns the select named — exactly what
          // PostgREST returns, and what lets a fixture starve the resolver of a column.
          const cols = selected.split(',').map((c) => c.trim())
          const data = rows
            .filter((r) => filters.every((f) => f(r)))
            .map((r) => Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])))
          return Promise.resolve({ data, error: null }).then(resolve)
        },
      }
      return builder
    },
  }
  return { client: client as never, capture }
}

/** A workspace ref whose pointer AGREES with the lens row — the ordinary live client. */
function ref(overrides: Partial<RosterWorkspaceRef> = {}): RosterWorkspaceRef {
  return { id: WS, lensId: LENS, ...overrides }
}

function lensRow(overrides: Row = {}): Row {
  return { id: LENS, client_workspace_id: WS, lens_type: 'master', archived_at: null, ...overrides }
}

/** An UNCONFIRMED definitive version by default — the columns exist and are NULL, as in prod. */
function versionRow(overrides: Row = {}): Row {
  return {
    lens_id: LENS,
    id: DEF_VERSION,
    version_number: 3,
    is_definitive: true,
    is_current: false,
    writer_target_article_words: null,
    writer_article_min_words: null,
    writer_article_max_words: null,
    writer_max_sentence_words: null,
    writer_max_paragraph_sentences: null,
    writer_max_paragraph_words: null,
    writer_forbid_body_questions: null,
    writer_forbid_body_exclamations: null,
    writer_opening_summary_enabled: null,
    writer_opening_summary_bullet_count: null,
    writer_opening_summary_max_words_per_bullet: null,
    writer_research_posture: null,
    writer_constraints_confirmed_at: null,
    writer_constraints_confirmed_by: null,
    writer_constraints_confirmed_by_name: null,
    ...overrides,
  }
}

const CONFIRMED_AT = '2026-08-01T10:00:00.000Z'

function confirmedColumns(): Row {
  return {
    writer_target_article_words: null,
    writer_article_min_words: null,
    writer_article_max_words: null,
    writer_max_sentence_words: 18,
    writer_max_paragraph_sentences: 3,
    writer_max_paragraph_words: 45,
    writer_forbid_body_questions: true,
    writer_forbid_body_exclamations: false,
    writer_opening_summary_enabled: true,
    writer_opening_summary_bullet_count: 3,
    writer_opening_summary_max_words_per_bullet: 35,
    writer_research_posture: 'evergreen',
    writer_constraints_confirmed_at: CONFIRMED_AT,
    writer_constraints_confirmed_by: 'user-1',
    writer_constraints_confirmed_by_name: 'Andre',
  }
}

function legacyConfirmedColumns(): Row {
  return {
    ...confirmedColumns(),
    writer_max_paragraph_words: null,
    writer_opening_summary_enabled: null,
    writer_opening_summary_bullet_count: null,
    writer_opening_summary_max_words_per_bullet: null,
    writer_research_posture: null,
  }
}

beforeEach(() => {
  vi.mocked(reportOpsAlert).mockClear()
  // The partial-row and missing-column fixtures route through loud console.error paths; keep test
  // output clean without changing behaviour.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('the display states', () => {
  it('a confirmed definitive version reads as confirmed, with the row date', async () => {
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow(confirmedColumns())],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'confirmed', confirmedAt: CONFIRMED_AT })
  })

  it('a pre-migration confirmation remains visibly legacy until the new fields are reviewed', async () => {
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow(legacyConfirmedColumns())],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'legacy', confirmedAt: CONFIRMED_AT })
  })

  it('an unconfirmed definitive version reads as house defaults', async () => {
    const { client } = makeClient({ lenses: [lensRow()], lensVersions: [versionRow()] })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'house_defaults' })
  })

  it('no master lens at all (pointer null too) → no_promoted_lens, never house_defaults', async () => {
    // Nothing generates for this workspace — `prepareRun` refuses — so "house defaults" would be
    // a sentence about a writer run that never happens.
    const { client } = makeClient({ lenses: [], lensVersions: [] })
    const states = await loadRosterWriterConstraintStates(client, [ref({ lensId: null })])
    expect(states.get(WS)).toEqual({ status: 'no_promoted_lens' })
  })

  it('a master lens with no definitive version (grandfathered-live) → no_promoted_lens', async () => {
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow({ is_definitive: false, is_current: true, ...confirmedColumns() })],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'no_promoted_lens' })
  })
})

describe('the version whose confirmation counts is the WRITER’s (the #529 lesson)', () => {
  it('a confirmation on the superseded current draft does not count while the definitive is unconfirmed', async () => {
    // The re-generate window: the promoted row (unconfirmed) is no longer current; the new draft
    // (confirmed via the card, which pins is_current) is not promoted. The writer generates from
    // the promoted row → house defaults. Mutation: point the batched arm's version read at
    // `is_current` instead of `is_definitive` and this returns the confirmed draft — red.
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [
        versionRow(), // definitive, unconfirmed
        versionRow({ id: CUR_VERSION, version_number: 4, is_definitive: false, is_current: true, ...confirmedColumns() }),
      ],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'house_defaults' })
  })

  it('a partial confirmation row (timestamp set, values NULL) resolves house, matching the writer', async () => {
    // `resolveWriterConstraints` refuses a half-written record; the roster must not out-claim it.
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow({ writer_constraints_confirmed_at: CONFIRMED_AT })],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'house_defaults' })
  })

  it('a definitive row STARVED of a column resolves unknown — the resolver-throw arm is not house', async () => {
    // The fixture row genuinely lacks `version_number`, so the projection delivers a row without
    // it and `resolveWriterConstraints` throws. The catch arm must say `unknown`: mutating it to
    // `house_defaults` would hide a narrowed-select programming error as a benign state — and
    // turns exactly this test red.
    const row = versionRow(confirmedColumns())
    delete row.version_number
    const { client } = makeClient({ lenses: [lensRow()], lensVersions: [row] })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'unknown' })
  })
})

describe('the lens read carries the repo-wide archived_at convention', () => {
  it('applies .is(archived_at, null) to the lenses read', async () => {
    const { client, capture } = makeClient({ lenses: [lensRow()], lensVersions: [versionRow()] })
    await loadRosterWriterConstraintStates(client, [ref()])
    expect(capture.lensIs).toEqual([['archived_at', null]])
  })

  it('an archived master lens is invisible to the row rule → pointer divergence → unknown', async () => {
    // The workspace's lens_id still names the archived lens, and the AGENT path resolves through
    // that pointer — so the two rules genuinely disagree about this client's voice. The roster
    // must not pick a winner: unknown, plus the divergence alert.
    const { client } = makeClient({
      lenses: [lensRow({ archived_at: '2026-07-01T00:00:00Z' })],
      lensVersions: [versionRow(confirmedColumns())],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'unknown' })
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reportOpsAlert).mock.calls[0][1]).toMatchObject({
      kind: 'roster_lens_pointer_divergence',
      dedupeKey: WS,
    })
  })
})

describe('lens-pointer divergence (the rule the generation path still disagrees on)', () => {
  it('a pointer naming a DIFFERENT lens than the row rule finds → unknown + deduped alert', async () => {
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow(confirmedColumns())],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref({ lensId: 'lens-other' })])
    expect(states.get(WS)).toEqual({ status: 'unknown' })
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reportOpsAlert).mock.calls[0][1]).toMatchObject({
      kind: 'roster_lens_pointer_divergence',
      dedupeKey: WS,
    })
  })

  it('an agreeing pointer raises nothing and resolves normally', async () => {
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow(confirmedColumns())],
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'confirmed', confirmedAt: CONFIRMED_AT })
    expect(vi.mocked(reportOpsAlert)).not.toHaveBeenCalled()
  })
})

describe('a failed read is unknown, never a claim — and never loader-global', () => {
  it('lenses read failure → unknown, with ONE read-failure alert and NO divergence alert', async () => {
    // The missing lens row is a failure to ask, not a disagreement — the divergence check must
    // not fire on a failed chunk's rows.
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow(confirmedColumns())],
      errorOn: 'lenses',
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'unknown' })
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reportOpsAlert).mock.calls[0][1]).toMatchObject({
      kind: 'roster_constraints_read_failed',
      dedupeKey: 'mission-control-roster',
    })
  })

  it('lens_versions read failure → unknown, with the same single deduped alert', async () => {
    const { client } = makeClient({
      lenses: [lensRow()],
      lensVersions: [versionRow(confirmedColumns())],
      errorOn: 'lens_versions',
    })
    const states = await loadRosterWriterConstraintStates(client, [ref()])
    expect(states.get(WS)).toEqual({ status: 'unknown' })
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reportOpsAlert).mock.calls[0][1]).toMatchObject({
      kind: 'roster_constraints_read_failed',
    })
  })

  it('a failed CHUNK degrades only its own rows — healthy chunks keep their answers', async () => {
    // 60 workspaces → two chunks (0–49, 50–59). Failing the chunk that contains ws-55 must leave
    // ws-10's provable answer standing. A loader-global failure flag turns this red.
    const ids = Array.from({ length: 60 }, (_, i) => `ws-${i}`)
    const refs = ids.map((wsId, i) => ({ id: wsId, lensId: `lens-${i}` }))
    const lenses = ids.map((wsId, i) => lensRow({ id: `lens-${i}`, client_workspace_id: wsId }))
    const versions = ids.map((_, i) =>
      versionRow({ lens_id: `lens-${i}`, id: `v-${i}`, ...confirmedColumns() }),
    )
    const { client } = makeClient({
      lenses,
      lensVersions: versions,
      failChunkContaining: { table: 'lenses', id: 'ws-55' },
    })
    const states = await loadRosterWriterConstraintStates(client, refs)
    expect(states.get('ws-10')).toEqual({ status: 'confirmed', confirmedAt: CONFIRMED_AT })
    expect(states.get('ws-55')).toEqual({ status: 'unknown' })
    expect(states.get('ws-59')).toEqual({ status: 'unknown' })
    // One alert for the load, not one per chunk or per row.
    const readFailureCalls = vi
      .mocked(reportOpsAlert)
      .mock.calls.filter(([, r]) => r.kind === 'roster_constraints_read_failed')
    expect(readFailureCalls).toHaveLength(1)
  })

  it('an unexpected throw resolves every row unknown — the never-throws contract is real', async () => {
    // This loader sits in the Mission Control page's Promise.all: a rejection here takes the whole
    // page down over a roster annotation.
    const throwing = { from: () => { throw new Error('explode') } } as never
    const states = await loadRosterWriterConstraintStates(throwing, [ref(), ref({ id: 'ws-2' })])
    expect(states.get(WS)).toEqual({ status: 'unknown' })
    expect(states.get('ws-2')).toEqual({ status: 'unknown' })
  })
})

describe('shape of the answer', () => {
  it('every requested id gets an entry', async () => {
    const { client } = makeClient({ lenses: [lensRow()], lensVersions: [versionRow()] })
    const refs = [ref(), ref({ id: 'ws-2', lensId: null }), ref({ id: 'ws-3', lensId: null })]
    const states = await loadRosterWriterConstraintStates(client, refs)
    for (const r of refs) expect(states.has(r.id), r.id).toBe(true)
  })

  it('empty input issues no query', async () => {
    const { client, capture } = makeClient()
    const states = await loadRosterWriterConstraintStates(client, [])
    expect(states.size).toBe(0)
    expect(capture.calls).toEqual({})
  })

  it('.in() reads chunk at 50 ids per query (queryInChunks)', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `ws-${i}`)
    const refs = ids.map((wsId, i) => ({ id: wsId, lensId: `lens-${i}` }))
    const lenses = ids.map((wsId, i) => lensRow({ id: `lens-${i}`, client_workspace_id: wsId }))
    const versions = ids.map((_, i) => versionRow({ lens_id: `lens-${i}`, id: `v-${i}` }))
    const { client, capture } = makeClient({ lenses, lensVersions: versions })
    const states = await loadRosterWriterConstraintStates(client, refs)
    expect(states.size).toBe(60)
    // 60 workspaces → 2 lens chunks; 60 lenses → 2 version chunks.
    expect(capture.calls).toEqual({ lenses: 2, lens_versions: 2 })
  })
})

describe('the batched select literal is bound, not trusted', () => {
  const literalColumns = DEFINITIVE_BATCH_COLUMNS.split(',').map((c) => c.trim())

  it('names every WRITER_CONSTRAINT_COLUMNS entry, exactly (no substring credit)', () => {
    // Split-and-compare, never toContain on the raw string: 'id' is a substring of half the
    // writer_* names, and a substring match would keep passing after the real column vanished.
    // Iterating the EXPORTED list means a column added to WRITER_CONSTRAINT_COLUMNS without being
    // added to the literal turns this red.
    for (const column of WRITER_CONSTRAINT_COLUMNS) {
      expect(literalColumns, column).toContain(column)
    }
    // The riders the resolver throws without, plus the join key.
    for (const rider of ['lens_id', 'id', 'version_number']) {
      expect(literalColumns, rider).toContain(rider)
    }
  })

  it('is the string the lens_versions query actually sends', async () => {
    const { client, capture } = makeClient({ lenses: [lensRow()], lensVersions: [versionRow()] })
    await loadRosterWriterConstraintStates(client, [ref()])
    const versionSelects = capture.selects.filter(([table]) => table === 'lens_versions')
    expect(versionSelects).toEqual([['lens_versions', DEFINITIVE_BATCH_COLUMNS]])
  })
})

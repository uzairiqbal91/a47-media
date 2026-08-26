/**
 * ENG-316 U1 — the guideline loader's three-state classification, the new deduplicated alert, and
 * the silent classifier.
 *
 * What is actually under test is a DISCRIMINATION. Before this unit, three unrelated situations —
 * a client who never had a guideline, a client whose fully drafted guideline was never approved,
 * and a client whose approved guideline deliberately asserts no rules — all left the loader by the
 * same silent `none` exit. `south asian desk` generated for eight days in the middle state and the
 * only way anyone found out was by reading the table.
 *
 * So every test here pins WHICH of the three a fixture is in, and whether that state is allowed to
 * make noise. The ops core (`reportOpsAlert`) is mocked rather than the wrapper, so the assertions
 * are on the real `kind` and `dedupe_key` strings an operator will see in Mission Control — the
 * dedupe ROW semantics (increment, CAS reopen) belong to `report-ops-alert.ts` and are not re-tested
 * here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const reportOpsAlertMock = vi.fn(async (..._a: unknown[]) => undefined)
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...a: unknown[]) => reportOpsAlertMock(...a),
}))

import {
  loadApprovedEditorialGuideline,
  classifyEditorialGuidelineApproval,
  loadBrandIdentity,
} from '../brand-identity'
import { GUIDELINE_NEVER_APPROVED_KIND } from '@/lib/ops/report-guideline-never-approved'
import { BRAND_VOICE_FAILURE_KIND } from '@/lib/ops/report-brand-voice-failure'

const WS = '11111111-1111-1111-1111-111111111111'
const GUIDELINE_ID = 'guideline-1'

type Row = Record<string, unknown>

/**
 * Which of the two `editorial_guideline_versions` reads a builder is.
 *
 * ENG-404 U9 changed how they are told apart, and the old way silently stopped working. They used to
 * differ by FILTER — the serving read carried `.eq('is_approved', true)` and the classifier did not.
 * Liveness removed that filter, so both reads became filter-identical and every injected
 * `live_version` error started landing on the classifier instead. The tests still passed, against
 * the wrong query.
 *
 * They now differ by SELECT, which is a real and stable difference: the serving read needs the
 * rendered columns (it is about to hand that text to a writer) and the classifier needs the payload
 * (it is deciding whether anything was ever written).
 */
type VersionQuery = 'live_version' | 'classification'

interface ClientScript {
  guidelines?: Row[]
  versions?: Row[]
  workspaces?: Row[]
  /** Inject a PostgREST error. Version-table keys pick which of the two reads fails. */
  errors?: Partial<Record<'editorial_guidelines' | VersionQuery | 'client_workspaces', string>>
}

/**
 * A filter-honouring Supabase double (the scripted-double convention of
 * `src/lib/mission-control/__tests__/exceptions.test.ts`). It must actually apply `.eq`/`.is`
 * rather than replay a canned row: the whole point of the classification query is that it drops
 * the `is_approved = true` filter its sibling carries, and a double that ignored filters would
 * return the same row to both and prove nothing.
 */
function makeClient(script: ClientScript): SupabaseClient {
  const tables: Record<string, Row[]> = {
    editorial_guidelines: script.guidelines ?? [],
    editorial_guideline_versions: script.versions ?? [],
    client_workspaces: script.workspaces ?? [],
  }
  function from(table: string) {
    let rows = [...(tables[table] ?? [])]
    const columns = new Set<string>()
    let selected = ''
    const b: Record<string, unknown> = {}
    b.select = (cols: string) => {
      selected = typeof cols === 'string' ? cols : ''
      return b
    }
    b.eq = (column: string, value: unknown) => {
      columns.add(column)
      rows = rows.filter((row) => row[column] === value)
      return b
    }
    b.is = (column: string, value: unknown) => {
      columns.add(column)
      rows = rows.filter((row) => (row[column] ?? null) === value)
      return b
    }
    // ENG-421 U4's ever-approved lookup asks for one row. The double honours it because a `limit`
    // it silently ignored would let a query that means "any" pass as one that means "the one".
    b.limit = (n: number) => {
      rows = rows.slice(0, n)
      return b
    }
    b.maybeSingle = async () => {
      const key =
        table === 'editorial_guideline_versions'
          ? selected.includes('rendered_markdown')
            ? ('live_version' as const)
            : ('classification' as const)
          : (table as 'editorial_guidelines' | 'client_workspaces')
      const message = script.errors?.[key]
      if (message) return { data: null, error: { message } }
      return { data: rows[0] ?? null, error: null }
    }
    return b
  }
  return { from } as unknown as SupabaseClient
}

const parent: Row = { id: GUIDELINE_ID, client_workspace_id: WS, archived_at: null }

/** A drafted section payload — one field a person actually filled in. */
const draftedPayload = {
  schema_version: 1,
  sections: {
    section_3: { fields: { social_footer: { value: 'Follow the desk on X.', marker: 'confirmed by interview' } } },
  },
}

/** The seeded SKELETON: same shape, nothing written. Non-null, and must NOT count as content. */
const emptyPayload = {
  schema_version: 1,
  sections: {
    section_3: { fields: { social_footer: { value: '', marker: 'NEEDS_INTERVIEW' } } },
    section_4: { fields: { sourcing: { value: [], marker: 'NEEDS_INTERVIEW' } } },
  },
}

/**
 * A saved but unapproved draft.
 *
 * ENG-404 U9 — it now carries a RENDER. The saver renders both markdown columns on every save and
 * fails the save closed if rendering throws, so a saved draft with null renders is no longer a state
 * this system can produce. Modelling it as null would test a shape that cannot occur and would hide
 * the behaviour that actually matters: the writer reads this draft.
 */
const draftVersion = (over: Row = {}): Row => ({
  id: 'v-draft',
  editorial_guideline_id: GUIDELINE_ID,
  is_current: true,
  is_approved: false,
  archived_at: null,
  json_payload: draftedPayload,
  rendered_markdown: '# Guideline\n\nDrafted, never approved.',
  rendered_generation_markdown: '# Guideline\n\nDrafted, never approved.',
  ...over,
})

/**
 * An approved current version.
 *
 * `rendered_generation_markdown` carries the same text as `rendered_markdown` rather than being
 * NULL. NULL is no longer the "just serve the full render" shortcut it was: the loader now COMPUTES
 * the generation view from `json_payload` for a legacy row, so a fixture with a null view and a
 * payload holding no generation-view fields resolves to nothing — which is correct behaviour and a
 * useless fixture for a test about approval STATE. `approved_empty_view` below still pins the blank
 * case explicitly.
 */
const approvedVersion = (over: Row = {}): Row => ({
  id: 'v-approved',
  editorial_guideline_id: GUIDELINE_ID,
  is_current: true,
  is_approved: true,
  archived_at: null,
  json_payload: draftedPayload,
  rendered_markdown: '# Guideline\n\nNo side-picking.',
  rendered_generation_markdown: '# Guideline\n\nNo side-picking.',
  ...over,
})

const alertCalls = (kind: string) =>
  reportOpsAlertMock.mock.calls.filter((call) => (call[1] as { kind?: string })?.kind === kind)

beforeEach(() => {
  reportOpsAlertMock.mockClear()
})

describe('guideline approval state — the three states behind `none`', () => {
  it('never seeded: no guideline parent is an ordinary state, silent everywhere (AE3)', async () => {
    const client = makeClient({ guidelines: [], versions: [] })

    const load = await loadApprovedEditorialGuideline(WS, client)
    const classified = await classifyEditorialGuidelineApproval(WS, client)

    expect(load).toEqual({ outcome: 'none', guideline: null })
    expect(classified.state).toBe('never_seeded')
    expect(classified.guideline).toBeNull()
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })

  it('never approved: the draft IS served, and STILL raises the signal (ENG-404 U9)', async () => {
    // The meaning of this alert changed, and that is the point of the rewrite rather than a
    // relaxation. ENG-316 raised it because an unapproved draft meant the agent ran with NO
    // guideline. After KD7 the guideline is live and steering content; what is missing is the
    // sign-off. So the draft resolves AND the signal still fires — a client's rules governing its
    // output with nobody having approved them is worth a staff member knowing.
    //
    // Left where it was (on the absence of a row) it would have gone silent the day liveness
    // shipped, which is the quietest kind of regression: an alert that stops firing looks exactly
    // like a problem that stopped happening.
    const client = makeClient({ guidelines: [parent], versions: [draftVersion()] })

    const load = await loadApprovedEditorialGuideline(WS, client)

    // matchObject, not toEqual: ENG-404 U11 added `payload` to the snapshot so confirmed company
    // facts resolve from the same version this markdown came from. This test is about WHICH version
    // is served, and should not red every time the snapshot gains a field.
    expect(load.outcome).toBe('resolved')
    expect(load.guideline).toMatchObject({
      versionId: 'v-draft',
      markdown: '# Guideline\n\nDrafted, never approved.',
    })
    const raised = alertCalls(GUIDELINE_NEVER_APPROVED_KIND)
    expect(raised).toHaveLength(1)
    expect((raised[0][1] as { dedupeKey: string }).dedupeKey).toBe(`${WS}:editorial-guideline-never-approved`)
    expect(alertCalls(BRAND_VOICE_FAILURE_KIND)).toHaveLength(0)
  })

  it('approved-but-empty view: a deliberate assertion of no rules stays silent (AE4)', async () => {
    const client = makeClient({
      guidelines: [parent],
      // Post-U16 approval whose GENERATION view is blank — never falls back to the full render.
      versions: [approvedVersion({ rendered_generation_markdown: '   ' })],
    })

    const load = await loadApprovedEditorialGuideline(WS, client)
    const classified = await classifyEditorialGuidelineApproval(WS, client)

    expect(load).toEqual({ outcome: 'none', guideline: null })
    expect(classified.state).toBe('approved_empty_view')
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })

  it('re-drafted after approval: an OLD approved version does not make the live state approved', async () => {
    const client = makeClient({
      guidelines: [parent],
      versions: [
        // The version the client last edited — current, unapproved.
        draftVersion(),
        // A superseded approval. It is no longer current, so the agent never reads it.
        approvedVersion({ id: 'v-old-approved', is_current: false }),
      ],
    })

    const classified = await classifyEditorialGuidelineApproval(WS, client)

    expect(classified.state).toBe('never_approved')
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(0) // the classifier is silent
    // ENG-404 U9 — the CURRENT draft is what the writer reads, not the superseded approval. The old
    // approved version stays unread exactly as before; what changed is that the draft is now read
    // instead of nothing.
    const served = await loadApprovedEditorialGuideline(WS, client)
    expect(served.outcome).toBe('resolved')
    expect(served.guideline).toMatchObject({ versionId: 'v-draft' })
    // ENG-421 U4 / KTD9 — the loader is silent here TOO, and that is the narrowing this ticket
    // exists for. Under U3 every lens save inserts a fresh unapproved version, so this fixture is
    // the steady state of every actively-maintained client: alerting on it would fire for everyone
    // forever and bury the one client the alert is for. A human HAS reviewed this guideline; that
    // they have not reviewed the newest rebuild is the Rules chapter's re-confirm notice (R15), on
    // the screen of the person who can act on it.
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(0)
  })

  it('ENG-421 U4: an ever-approved lookup that FAILS stays silent — it must not invent an alarm', async () => {
    // Fail-closed in the direction that matters. A transient database error must not manufacture
    // "nobody has ever reviewed this client", which is a page-someone-now claim.
    const client = makeClient({
      guidelines: [parent],
      versions: [draftVersion()],
      errors: { classification: 'boom' },
    })

    const served = await loadApprovedEditorialGuideline(WS, client)

    expect(served.outcome).toBe('resolved')
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(0)
  })

  it('an approved guideline resolves as before, and the classifier carries it (superset contract)', async () => {
    const client = makeClient({ guidelines: [parent], versions: [approvedVersion()] })

    const load = await loadApprovedEditorialGuideline(WS, client)
    const classified = await classifyEditorialGuidelineApproval(WS, client)

    expect(load.outcome).toBe('resolved')
    expect(load.guideline).toMatchObject({
      versionId: 'v-approved',
      markdown: '# Guideline\n\nNo side-picking.',
    })
    expect(classified.state).toBe('approved')
    expect(classified.guideline?.markdown).toBe('# Guideline\n\nNo side-picking.')
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })

  it('a seeded but EMPTY draft is not alertable — the skeleton is non-null and is not content', async () => {
    const client = makeClient({
      guidelines: [parent],
      // An untouched skeleton: the payload is the empty shape AND nothing renders from it. Both
      // have to be true — the saver renders on every save, so a payload with no content produces a
      // blank render rather than a null one.
      versions: [
        draftVersion({
          json_payload: emptyPayload,
          rendered_markdown: '',
          rendered_generation_markdown: '',
        }),
      ],
    })

    const classified = await classifyEditorialGuidelineApproval(WS, client)

    expect(classified.state).toBe('never_seeded')
    expect(await loadApprovedEditorialGuideline(WS, client)).toEqual({ outcome: 'none', guideline: null })
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })
})

describe('guideline approval state — failure containment (KTD3)', () => {
  it('a failing PARENT read still reports the read-failure kind, never the new one', async () => {
    const client = makeClient({ errors: { editorial_guidelines: 'boom' } })

    expect(await loadApprovedEditorialGuideline(WS, client)).toEqual({ outcome: 'error', guideline: null })
    expect(alertCalls(BRAND_VOICE_FAILURE_KIND)).toHaveLength(1)
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(0)
  })

  it('a failing VERSION read still reports the read-failure kind, never the new one', async () => {
    const client = makeClient({ guidelines: [parent], errors: { live_version: 'boom' } })

    expect(await loadApprovedEditorialGuideline(WS, client)).toEqual({ outcome: 'error', guideline: null })
    expect(alertCalls(BRAND_VOICE_FAILURE_KIND)).toHaveLength(1)
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(0)
  })

  it('a failing CLASSIFICATION query cannot escalate the outcome, and reports as unknown', async () => {
    const client = makeClient({
      guidelines: [parent],
      // The classifier only runs when NOTHING renders — a resolved draft never reaches it. So the
      // fixture is a blank draft: the serving read succeeds and finds no content, then the
      // classification query fails.
      versions: [
        draftVersion({ rendered_markdown: '', rendered_generation_markdown: '' }),
      ],
      errors: { classification: 'classification exploded' },
    })

    // `none`, NOT `error`: an observability query that fell over must never block a run.
    expect(await loadApprovedEditorialGuideline(WS, client)).toEqual({ outcome: 'none', guideline: null })
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(0)

    const readFailures = alertCalls(BRAND_VOICE_FAILURE_KIND)
    expect(readFailures).toHaveLength(1)
    expect((readFailures[0][1] as { context: { step: string } }).context.step).toBe('approval-classification')

    const classified = await classifyEditorialGuidelineApproval(WS, client)
    expect(classified.state).toBe('unknown')
    expect(classified.guideline).toBeNull()
  })
})

describe('guideline approval state — who is allowed to alert (KTD1)', () => {
  it('the silent classifier never raises the new kind, however broken the workspace is', async () => {
    const client = makeClient({ guidelines: [parent], versions: [draftVersion()] })

    const classified = await classifyEditorialGuidelineApproval(WS, client)

    expect(classified.state).toBe('never_approved')
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })

  it('loadBrandIdentity alerts by default and goes quiet under the suppress option', async () => {
    const script: ClientScript = {
      guidelines: [parent],
      versions: [draftVersion()],
      workspaces: [{ id: WS, name: 'south asian desk', archived_at: null, lenses: null, brand_kits: null }],
    }

    await loadBrandIdentity(WS, makeClient(script))
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(1)

    reportOpsAlertMock.mockClear()
    await loadBrandIdentity(WS, makeClient(script), { suppressGuidelineApprovalAlert: true })
    expect(alertCalls(GUIDELINE_NEVER_APPROVED_KIND)).toHaveLength(0)
  })

  it('every generation-path read in the alertable state reports the SAME row (AE2, unit level)', async () => {
    // Generation reads the guideline several times per run (agent prompt, pipeline prepare, each
    // per-format render) and nothing caches it. Identical kind + dedupe key is what makes those
    // reads one Mission Control row whose count climbs, rather than a stream of rows.
    const client = makeClient({ guidelines: [parent], versions: [draftVersion()] })

    await loadApprovedEditorialGuideline(WS, client)
    await loadApprovedEditorialGuideline(WS, client)

    const raised = alertCalls(GUIDELINE_NEVER_APPROVED_KIND)
    expect(raised).toHaveLength(2)
    const identity = raised.map((call) => {
      const report = call[1] as { kind: string; dedupeKey: string }
      return `${report.kind}|${report.dedupeKey}`
    })
    expect(identity[0]).toBe(identity[1])
  })
})

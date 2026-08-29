/**
 * ENG-371 U2 — the confirmed §9 minimum, and the thirteen workspaces it must stay silent for.
 *
 * The fake client below records the predicates it was handed. A version lookup that dropped
 * `is_approved` would read a DRAFT number as the client's rule, and no assertion on the returned
 * value alone would notice.
 */
import { describe, it, expect, vi } from 'vitest'
import {
  confirmedSourceMinimumFromPayload,
  isConfirmedMarker,
  readConfirmedSourceMinimum,
} from './guideline-source-minimum'

const WS = '11111111-1111-1111-1111-111111111111'

function payloadWith(field: unknown) {
  return {
    schema_version: 1,
    sections: {
      section_9: {
        fields: {
          'section_9.min_independent_sources': field,
          'section_9.anonymous_source_policy': { value: 'Never', marker: 'confirmed by AM' },
        },
      },
    },
  }
}

interface Recorded { table: string; eq: Array<[string, unknown]>; is: Array<[string, unknown]>; select: string }

function makeClient(options: {
  guideline?: { data: unknown; error: unknown }
  version?: { data: unknown; error: unknown }
} = {}) {
  const calls: Recorded[] = []
  const client = {
    from(table: string) {
      const recorded: Recorded = { table, eq: [], is: [], select: '' }
      calls.push(recorded)
      const builder: Record<string, unknown> = {}
      builder.select = (list: string) => { recorded.select = list; return builder }
      builder.eq = (column: string, value: unknown) => { recorded.eq.push([column, value]); return builder }
      builder.is = (column: string, value: unknown) => { recorded.is.push([column, value]); return builder }
      builder.maybeSingle = async () => {
        if (table === 'editorial_guidelines') {
          return options.guideline ?? { data: { id: 'guideline-1' }, error: null }
        }
        return options.version ?? { data: null, error: null }
      }
      return builder
    },
  }
  return { client, calls }
}

describe('isConfirmedMarker (KTD5)', () => {
  it.each([
    ['confirmed by AM', true],
    ['confirmed by interview', true],
    ['DEFAULT_APPLIED', false],
    ['INFERRED', false],
    ['INFERRED_NEEDS_VALIDATION', false],
    ['NEEDS_INTERVIEW', false],
    ['NEEDS_TECH', false],
    // A marker nobody has added yet defaults to NOT confirmed — a new state must never start
    // flagging client work on its own.
    ['CONFIRMED_BY_SOMETHING_NEW', false],
    [null, false],
    [undefined, false],
  ])('%s → %s', (marker, expected) => {
    expect(isConfirmedMarker(marker)).toBe(expected)
  })
})

describe('confirmedSourceMinimumFromPayload', () => {
  it('returns the number for a confirmed marker', () => {
    expect(confirmedSourceMinimumFromPayload(
      payloadWith({ value: 2, marker: 'confirmed by AM' }),
    )).toBe(2)
  })

  it('returns null for the SEEDED default — thirteen of fourteen prod workspaces (KTD5)', () => {
    // Measured on prod 2026-08-21: every workspace but Daman carries exactly this — value 2,
    // marker DEFAULT_APPLIED. Reading it as a rule would flag most articles on every client.
    expect(confirmedSourceMinimumFromPayload(
      payloadWith({ value: 2, marker: 'DEFAULT_APPLIED' }),
    )).toBeNull()
  })

  it.each([
    ['missing field', { schema_version: 1, sections: { section_9: { fields: {} } } }],
    ['missing section', { schema_version: 1, sections: {} }],
    ['missing sections', { schema_version: 1 }],
    ['not an object', 'a rendered markdown string'],
    ['null', null],
    ['fields not an object', { sections: { section_9: { fields: 'nope' } } }],
  ])('returns null for %s', (_label, payload) => {
    expect(confirmedSourceMinimumFromPayload(payload)).toBeNull()
  })

  it.each([
    ['a string', { value: '2', marker: 'confirmed by AM' }],
    ['zero', { value: 0, marker: 'confirmed by AM' }],
    ['negative', { value: -1, marker: 'confirmed by AM' }],
    ['fractional', { value: 1.5, marker: 'confirmed by AM' }],
    ['NaN', { value: Number.NaN, marker: 'confirmed by AM' }],
    ['no marker', { value: 2 }],
  ])('fails to null, never to a default, for %s', (_label, field) => {
    expect(confirmedSourceMinimumFromPayload(payloadWith(field))).toBeNull()
  })
})

describe('readConfirmedSourceMinimum', () => {
  it('reads the CURRENT SAVED unarchived version — approval no longer gates it (ENG-404 U9)', async () => {
    const { client, calls } = makeClient({
      version: { data: { json_payload: payloadWith({ value: 2, marker: 'confirmed by AM' }) }, error: null },
    })

    expect(await readConfirmedSourceMinimum(WS, client as never)).toBe(2)

    const version = calls.find((c) => c.table === 'editorial_guideline_versions')!
    expect(version.select).toBe('json_payload')
    expect(version.eq).toContainEqual(['is_current', true])
    // ENG-404 U9 (KD7): the `is_approved` filter is GONE, and its absence is asserted rather than
    // merely un-asserted. The old rule — "a draft edit is not a confirmation, confirming a number is
    // an approved act" — meant an operator who edited a source minimum and did not re-approve got no
    // effect and no signal. That is the invisible-dead-edit bug wearing a different hat.
    //
    // What still holds: a workspace that has confirmed NO minimum yields none. Liveness moved WHICH
    // version is read, not what counts as confirmed — `confirmedSourceMinimumFromPayload` decides
    // that from the payload's marker, and the tests below still pin it.
    expect(version.eq.map(([col]: [string, unknown]) => col)).not.toContain('is_approved')
    expect(version.is).toContainEqual(['archived_at', null])
    const guideline = calls.find((c) => c.table === 'editorial_guidelines')!
    expect(guideline.eq).toContainEqual(['client_workspace_id', WS])
  })

  it('returns null when the workspace has no guideline at all', async () => {
    const { client } = makeClient({ guideline: { data: null, error: null } })
    expect(await readConfirmedSourceMinimum(WS, client as never)).toBeNull()
  })

  it('returns null when there is no current version at all', async () => {
    const { client } = makeClient({ version: { data: null, error: null } })
    expect(await readConfirmedSourceMinimum(WS, client as never)).toBeNull()
  })

  it.each([
    ['the guideline read', { guideline: { data: null, error: { message: 'connection reset' } } }],
    ['the version read', { version: { data: null, error: { message: 'connection reset' } } }],
  ])('a failure on %s costs the flag, never the article', async (_label, options) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client } = makeClient(options as never)
    await expect(readConfirmedSourceMinimum(WS, client as never)).resolves.toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a throwing client resolves to null rather than failing the generation', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const client = { from() { throw new Error('client exploded') } }
    await expect(readConfirmedSourceMinimum(WS, client as never)).resolves.toBeNull()
    warn.mockRestore()
  })

  it('returns null for a self-serve run with no workspace, without querying', async () => {
    const { client, calls } = makeClient()
    expect(await readConfirmedSourceMinimum('', client as never)).toBeNull()
    expect(calls).toEqual([])
  })
})

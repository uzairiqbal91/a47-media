/**
 * The saver's NEEDS_TECH immutability guard — kept honest after ENG-241.
 *
 * WHY THIS FILE EXISTS SEPARATELY
 * ------------------------------
 * The guard refuses an `am_inline` / `extractor_apply` patch that touches any field the spec marks
 * `alwaysMarker: 'NEEDS_TECH'` — offline-handled fields a human operator must never edit. §13
 * (CMS / social credentials) was the only section that carried them, and ENG-241 deleted it as
 * unread. So against the REAL spec the guard is now unreachable, and the tests that used to prove
 * it would pass for the wrong reason: `section_13.primary_destination` is simply an unknown key
 * now, dropped rather than refused. A guard whose test can only pass vacuously is the "shipped
 * inert" failure this repo keeps re-learning.
 *
 * The mechanism is retained deliberately — re-adding an offline-handled field should be a
 * spec-only edit, not a re-implementation of a persistence-boundary defense. Retaining it obliges
 * us to keep proving it works, so this file mocks the schema module with a spec that DOES carry
 * such a field and drives the guard through it. That is what makes "we kept the machinery" a
 * claim with evidence behind it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

const NEEDS_TECH_KEY = 'section_offline.credential_id'
const EDITABLE_KEY = 'section_offline.label'

vi.mock('@/lib/clients/editorial-guideline-schema', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@/lib/clients/editorial-guideline-schema')
  >()
  return {
    ...actual,
    // One section, two fields: one offline-handled, one ordinary. The ordinary field is the
    // control — it proves the guard rejects because of `alwaysMarker`, not because the whole
    // section is refused.
    EDITORIAL_GUIDELINE_SECTION_SPEC: [
      {
        id: 'section_offline',
        number: '99',
        title: 'Offline-handled (test fixture)',
        kind: 'needs_tech_section' as const,
        fields: [
          {
            key: NEEDS_TECH_KEY,
            label: 'Credential ID',
            control: 'needs_tech_only' as const,
            alwaysMarker: 'NEEDS_TECH' as const,
          },
          {
            key: EDITABLE_KEY,
            label: 'Label',
            control: 'single_line_text' as const,
          },
        ],
      },
    ],
  }
})

const { saveGuidelineInPlace } = await import('@/lib/clients/editorial-guideline-saver')

const VERSION_ID = '11111111-1111-1111-1111-111111111111'
const GUIDELINE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

beforeEach(() => {
  vi.clearAllMocks()
})

/** Minimal client: the guard short-circuits before any query, so `from` is the assertion. */
function buildClient(
  casReturnRows: Array<{ version: number; json_payload: unknown }> = [],
  storedPayload: unknown = { schema_version: 1, sections: {} },
) {
  const readMaybeSingle = vi.fn().mockResolvedValue({
    data: {
      id: VERSION_ID,
      version: 1,
      is_current: true,
      is_approved: false,
      editorial_guideline_id: GUIDELINE_ID,
      json_payload: storedPayload,
    },
    error: null,
  })
  const updateSelect = vi.fn().mockResolvedValue({ data: casReturnRows, error: null })
  const update = vi.fn().mockReturnValue({
    eq: () => ({ eq: () => ({ eq: () => ({ select: updateSelect }) }) }),
  })
  const from = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({ eq: () => ({ maybeSingle: readMaybeSingle }) }),
    update,
  })
  return { client: { from } as never, from, update }
}

function patchOf(key: string, value: unknown, marker: StatusMarker) {
  return { sections: { section_offline: { fields: { [key]: { value, marker } } } } }
}

describe('saveGuidelineInPlace — NEEDS_TECH immutability guard', () => {
  it('rejects an am_inline patch on an offline-handled field WITHOUT touching the DB', async () => {
    const { client, from } = buildClient()

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: patchOf(NEEDS_TECH_KEY, 'vault://x', 'NEEDS_TECH'),
      expectedVersion: 1,
      editSource: 'am_inline',
      actor: null,
    })

    expect(result).toEqual({ status: 'needs_tech_immutable', fieldKey: NEEDS_TECH_KEY })
    // Short-circuits before the read — a forged direct API call costs no round trip.
    expect(from).not.toHaveBeenCalled()
  })

  it('rejects an extractor_apply patch too — the guard is source-agnostic (defense in depth)', async () => {
    // The extractor's per-field shape check already drops NEEDS_TECH-targeted overrides before
    // the merge dialog, so this path should not fire in practice. A forged patch or a future bug
    // in that pipeline must still not reach the persistence boundary.
    const { client, from } = buildClient()

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: patchOf(NEEDS_TECH_KEY, 'vault://x', 'NEEDS_TECH'),
      expectedVersion: 1,
      editSource: 'extractor_apply',
      actor: null,
    })

    expect(result).toEqual({ status: 'needs_tech_immutable', fieldKey: NEEDS_TECH_KEY })
    expect(from).not.toHaveBeenCalled()
  })

  it('lets an ordinary field in the SAME section through — it is the marker that is refused, not the section', async () => {
    // Without this, the two tests above would also pass if the guard crudely refused every patch.
    const { client, from } = buildClient([
      { version: 2, json_payload: { schema_version: 1, sections: {} } },
    ])

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: patchOf(EDITABLE_KEY, 'Primary CMS', 'INFERRED'),
      expectedVersion: 1,
      editSource: 'am_inline',
      actor: null,
    })

    expect(result.status).toBe('ok')
    expect(from).toHaveBeenCalled()
  })

  it("'system' source bypasses the guard — it writes metadata, never claims a human confirmation", async () => {
    // The stored field is ALREADY NEEDS_TECH — that is the marker the write must preserve. With
    // an empty stored payload the assertion would read back whatever the patch carried, proving
    // nothing about the transition.
    const { client, update } = buildClient(
      [{ version: 2, json_payload: { schema_version: 1, sections: {} } }],
      {
        schema_version: 1,
        sections: {
          section_offline: {
            fields: { [NEEDS_TECH_KEY]: { value: 'vault://x', marker: 'NEEDS_TECH' } },
          },
        },
      },
    )

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: patchOf(NEEDS_TECH_KEY, 'vault://y', 'NEEDS_TECH'),
      expectedVersion: 1,
      editSource: 'system',
      actor: null,
    })

    expect(result.status).toBe('ok')
    const written = update.mock.calls[0]?.[0] as {
      json_payload: {
        sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }>
      }
    }
    const field = written.json_payload.sections.section_offline.fields[NEEDS_TECH_KEY]
    // Merged...
    expect(field.value).toBe('vault://y')
    // ...and the marker did NOT transition — a system write is not an AM confirmation.
    expect(field.marker).toBe('NEEDS_TECH')
  })
})

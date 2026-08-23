import { beforeEach, describe, expect, it, vi } from 'vitest'

const callOpenRouter = vi.fn()
vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return { ...actual, callOpenRouter: (...args: unknown[]) => callOpenRouter(...args) }
})

const { generateEditorialGuidelineDraft } = await import('@/lib/clients/editorial-guideline-seeder')
const { EDITORIAL_GUIDELINE_SECTION_SPEC } = await import('@/lib/clients/editorial-guideline-schema')

/**
 * ENG-374 — the Config Seeder drops the `section_<n>.` prefix from its field keys under a long
 * prompt, and every declared field then reads as MISSING (route 422, content perfectly fine).
 * Observed live on the MENA Fintech workspace, 2 of 2 runs.
 *
 * These tests pin the RE-QUALIFICATION, and — equally — its limits: it may only ever rename a key
 * the spec already declares. A normaliser that quietly invented or overwrote fields would turn a
 * loud 422 into a wrong guideline, which is the worse failure.
 */

/** The value shape each control kind accepts, so a fixture can't fail on the wrong axis. */
function blankFor(control: string): unknown {
  if (control === 'multi_string_list' || control === 'multi_select') return []
  if (control === 'number') return null
  return null
}

/**
 * A complete payload built from the REAL spec, with a caller-chosen key spelling.
 * `spell` receives (sectionId, declaredKey) and returns the key the model "emitted".
 */
function payloadFrom(spell: (sectionId: string, key: string) => string) {
  const sections: Record<string, { fields: Record<string, unknown> }> = {}
  for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
    const fields: Record<string, unknown> = {}
    for (const field of section.fields) {
      fields[spell(section.id, field.key)] = {
        value: blankFor(field.control),
        marker: field.alwaysMarker ?? 'NEEDS_INTERVIEW',
      }
    }
    sections[section.id] = { fields }
  }
  return { schema_version: 1, sections, question_set: null, transcript_draft: null, last_extraction_at: null }
}

/** Strip `section_<n>.` — exactly what the model did in production. */
const shortened = (sectionId: string, key: string) => key.replace(`${sectionId}.`, '')
const verbatim = (_sectionId: string, key: string) => key

function runSeeder() {
  return generateEditorialGuidelineDraft({} as never, {
    workspaceId: 'ws',
    masterLensMarkdown: '# lens',
    sampleInputs: [],
    lensInterview: { transcript: null, answers: null },
    clientMetadata: { name: 'Test' },
    createdByUserId: 'user',
    sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
  })
}

beforeEach(() => {
  callOpenRouter.mockReset()
})

describe('Config Seeder field-key qualification', () => {
  it('accepts a payload whose field keys lost their section prefix', async () => {
    callOpenRouter.mockResolvedValue(JSON.stringify(payloadFrom(shortened)))

    const result = await runSeeder()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    // The persisted payload carries the QUALIFIED keys — every reader downstream
    // (renderer, generation view, deep-research merge) looks them up by that name.
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        expect(Object.keys(result.payload.sections[section.id]!.fields)).toContain(field.key)
      }
    }
  })

  it('leaves a correctly-spelled payload untouched', async () => {
    const correct = payloadFrom(verbatim)
    callOpenRouter.mockResolvedValue(JSON.stringify(correct))

    const result = await runSeeder()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.payload.sections).toEqual(correct.sections)
  })

  it('never overwrites a qualified key with a bare duplicate', async () => {
    const payload = payloadFrom(verbatim)
    // The model emitted BOTH spellings for one field. The qualified one is the answer;
    // the bare one must not clobber it.
    const s15 = payload.sections.section_15!.fields as Record<string, unknown>
    s15['section_15.red_lines'] = { value: 'the real one', marker: 'INFERRED' }
    s15['red_lines'] = { value: 'the duplicate', marker: 'INFERRED' }
    callOpenRouter.mockResolvedValue(JSON.stringify(payload))

    const result = await runSeeder()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    const fields = result.payload.sections.section_15!.fields as Record<string, { value: unknown }>
    expect(fields['section_15.red_lines']!.value).toBe('the real one')
    // The bare duplicate survives as an unrecognised key — reported, never merged.
    expect(fields['red_lines']).toBeDefined()
  })

  it('still rejects a payload that is genuinely missing a field', async () => {
    const payload = payloadFrom(shortened)
    // `nonsense` qualifies to `section_15.nonsense`, which the spec does not declare — so it is
    // NOT promoted, and `section_15.red_lines` stays missing. A normaliser that qualified blindly
    // would let this through.
    const s15 = payload.sections.section_15!.fields as Record<string, unknown>
    s15['nonsense'] = s15['red_lines']
    delete s15['red_lines']
    callOpenRouter.mockResolvedValue(JSON.stringify(payload))

    const result = await runSeeder()

    expect(result.status).toBe('validation_error')
    if (result.status !== 'validation_error') return
    expect(result.missing).toEqual(['section_15.red_lines'])
    expect(result.extra).toContain('section_15.fields.nonsense')
  })
})

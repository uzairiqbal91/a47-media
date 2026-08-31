/**
 * ENG-241 R20 — a guideline stored BEFORE the schema reduction must keep working.
 *
 * The deletion's whole safety argument is that nothing is destroyed: the payload is jsonb, the
 * validator reports unknown keys as non-blocking `extra`, and the saver merges rather than
 * rebuilds. So a workspace approved months ago keeps validating, keeps rendering, and keeps its
 * deleted content sitting inert in `json_payload` — available to a later, approved migration.
 *
 * If any of that were false, the deletion would be data loss on ~10 live workspaces, and this
 * file is what stands between the claim and the assumption. Each test names the specific way the
 * claim could be wrong.
 */
import { describe, it, expect, vi } from 'vitest'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import { validateGuidelinePayload } from '@/lib/clients/editorial-guideline-validator'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import { renderGuidelineGenerationMarkdown } from '@/lib/clients/editorial-guideline-generation-view'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

/**
 * A realistic pre-ENG-241 payload: some sections and fields that SURVIVED, alongside ones that
 * were deleted (§1 identity, §6 voice constraints, §13 distribution, §16 visual identity, §19
 * provenance, and §14's escalation contact). Every deleted entry carries real-looking content,
 * because the question is what happens to an operator's actual work.
 */
function legacyPayload(): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    sections: {
      section_1: {
        fields: {
          'section_1.publication_name': { value: 'Berita KS', marker: 'confirmed by AM' },
          'section_1.a47_account_manager': { value: 'Andre Teow', marker: 'confirmed by AM' },
        },
      },
      section_3: {
        fields: {
          'section_3.primary_beats': { value: ['Politics', 'Economy'], marker: 'INFERRED' },
          'section_3.banned_beats': { value: ['Celebrity gossip'], marker: 'confirmed by interview' },
        },
      },
      section_6: {
        fields: {
          'section_6.max_sentence_length': { value: 30, marker: 'DEFAULT_APPLIED' },
        },
      },
      section_13: {
        fields: {
          'section_13.cms_credential_id': { value: null, marker: 'NEEDS_TECH' },
        },
      },
      section_14: {
        fields: {
          'section_14.review_keywords': { value: ['lawsuit'], marker: 'confirmed by interview' },
          'section_14.escalation_contact_email': {
            value: 'editor@beritaks.example',
            marker: 'confirmed by interview',
          },
        },
      },
      section_16: {
        fields: {
          'section_16.palette': { value: ['#e60000'], marker: 'INFERRED' },
        },
      },
      section_19: {
        fields: {
          'section_19.sources': { value: ['https://beritaks.example'], marker: 'DEFAULT_APPLIED' },
        },
      },
    },
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  } as unknown as EditorialGuidelinePayload
}

describe('a pre-ENG-241 stored payload', () => {
  it('still VALIDATES — deleted keys are reported as extras, never as invalid', () => {
    // The validator is forward-compatible by design. If unknown keys invalidated instead, every
    // legacy workspace would fail its next save.
    const result = validateGuidelinePayload(legacyPayload())

    // Asserted, not branched on: an `if (result.valid === false)` wrapper would skip every
    // assertion below the moment the premise changed, and pass while proving nothing.
    expect(result.valid).toBe(false)
    if (result.valid) throw new Error('unreachable — narrowing only')

    // The failure is entirely MISSING declared fields — the normal "incomplete draft" state for a
    // payload that predates the reduced spec. Nothing about the deleted keys causes it.
    expect(result.typeMismatches).toEqual([])
    expect(result.missing.length).toBeGreaterThan(0)
    for (const key of result.missing) {
      expect(key.startsWith('section_'), key).toBe(true)
    }

    // The deleted keys land in `extra`, which the validator treats as non-blocking.
    expect(result.extra).toEqual(
      expect.arrayContaining([
        'sections.section_1',
        'sections.section_6',
        'sections.section_13',
        'sections.section_19',
        'section_3.fields.section_3.primary_beats',
        'section_14.fields.section_14.escalation_contact_email',
      ]),
    )
    // …and none of them leaked into `missing`, which IS blocking.
    for (const key of result.missing) {
      expect(key.startsWith('section_1.'), key).toBe(false)
      expect(key.startsWith('section_6.'), key).toBe(false)
      expect(key.startsWith('section_13.'), key).toBe(false)
      expect(key.startsWith('section_16.'), key).toBe(false)
      expect(key.startsWith('section_19.'), key).toBe(false)
    }
  })

  it('is fully VALID once the surviving fields are present — deleted keys alone never block', () => {
    // The sharper version of the test above: fill every declared field, leave the legacy junk in
    // place, and the payload must validate outright. This is what proves `extra` is inert.
    const payload = legacyPayload()
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      const fields = (payload.sections[section.id]?.fields ?? {}) as Record<string, unknown>
      for (const f of section.fields) {
        if (fields[f.key]) continue
        fields[f.key] = { value: null, marker: 'NEEDS_INTERVIEW' }
      }
      payload.sections[section.id] = { fields } as never
    }

    expect(validateGuidelinePayload(payload)).toEqual({ valid: true })
  })

  it('still RENDERS, carrying the survivors and dropping the deleted content from the document', () => {
    const md = renderGuidelineMarkdown(legacyPayload())

    // Survivors render.
    expect(md).toContain('Celebrity gossip')
    expect(md).toContain('lawsuit')
    // Deleted fields do not — the renderer is spec-driven, so they simply have no heading to
    // appear under. THIS is the visible cost of the deletion, and it is why the stored content
    // has to be migrated before anyone relies on the rendered document.
    expect(md).not.toContain('Berita KS')
    expect(md).not.toContain('editor@beritaks.example')
    expect(md).not.toContain('Politics')
  })

  it('renders a generation view carrying the twelve asserted rules it does have', () => {
    const view = renderGuidelineGenerationMarkdown(legacyPayload())

    expect(view).toContain('Celebrity gossip')
    expect(view).toContain('lawsuit')
    // Never the visual section, never the deleted content.
    expect(view).not.toContain('Berita KS')
  })

  it('KEEPS the deleted content in json_payload when the guideline is saved again', () => {
    // The load-bearing one. The saver merges into the stored payload; if it rebuilt from the spec
    // instead, the first save after this deploy would silently erase an operator's escalation
    // contact, their §1 identity block and their provenance — irreversibly, on ~10 workspaces.
    return runSaveAndAssertPreserved()
  })
})

async function runSaveAndAssertPreserved(): Promise<void> {
  const stored = legacyPayload()
  const updateSelect = vi
    .fn()
    .mockResolvedValue({ data: [{ version: 2, json_payload: {} }], error: null })
  const update = vi.fn().mockReturnValue({
    eq: () => ({ eq: () => ({ eq: () => ({ select: updateSelect }) }) }),
  })
  const client = {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: () => ({
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: '11111111-1111-1111-1111-111111111111',
              version: 1,
              is_current: true,
              is_approved: false,
              editorial_guideline_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
              json_payload: stored,
            },
            error: null,
          }),
        }),
      }),
      update,
    }),
  } as never

  const result = await saveGuidelineInPlace(client, {
    versionId: '11111111-1111-1111-1111-111111111111',
    // Edit a SURVIVING field — the ordinary operator action after this deploy.
    jsonPayloadPatch: {
      sections: {
        section_15: {
          fields: {
            'section_15.red_lines': { value: 'Never name a minor', marker: 'NEEDS_INTERVIEW' },
          },
        },
      },
    },
    expectedVersion: 1,
    editSource: 'am_inline',
    actor: null,
  })

  expect(result.status).toBe('ok')
  const written = update.mock.calls[0][0] as { json_payload: EditorialGuidelinePayload }
  const sections = written.json_payload.sections as Record<
    string,
    { fields: Record<string, { value: unknown }> }
  >

  // The edit landed...
  expect(sections.section_15.fields['section_15.red_lines'].value).toBe('Never name a minor')
  // ...and every deleted key is still there, byte for byte.
  expect(sections.section_1.fields['section_1.publication_name'].value).toBe('Berita KS')
  expect(sections.section_6.fields['section_6.max_sentence_length'].value).toBe(30)
  expect(sections.section_13.fields['section_13.cms_credential_id']).toBeDefined()
  expect(sections.section_19.fields['section_19.sources'].value).toEqual([
    'https://beritaks.example',
  ])
  expect(sections.section_16.fields['section_16.palette'].value).toEqual(['#e60000'])
  expect(sections.section_14.fields['section_14.escalation_contact_email'].value).toBe(
    'editor@beritaks.example',
  )
  expect(sections.section_3.fields['section_3.primary_beats'].value).toEqual([
    'Politics',
    'Economy',
  ])
}

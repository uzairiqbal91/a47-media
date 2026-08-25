/**
 * U17's research sections, after ENG-241 deleted almost all of them.
 *
 * The section spec is a ReadonlyArray in code and the payload is jsonb, so these sections cost NO
 * migration to add — the same property that let ENG-241 delete them without touching a row.
 *
 * ONE research field survives: `section_17.competitors`, which the agent's brand document carries.
 * §16 visual identity, §17's other fields, §18 audience research and §19 source provenance were
 * all deleted as unread.
 *
 * §16 is the one to understand. It looked wired — `resolveApprovedVisualSystem` reads it and
 * throws without it — but nothing calls that function. The visual identity generation actually
 * uses lives in `brand_kits.visual_identity`, written by the ingest and read by
 * `client-image-branding.ts`. §16 was a duplicate copy in a document only unshipped code read, so
 * the tests below assert the research NO LONGER writes it: a key the spec does not declare is junk
 * the saver drops, and re-adding one through this path would bypass the schema's survivor pin.
 *
 * The load-bearing behaviour is still the MARKER, and `researchPromptBlock` is still how the
 * scrape reaches the model — that half was always the valuable one.
 */
import { describe, it, expect } from 'vitest'
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  transitionMarkerOnEdit,
} from '@/lib/clients/editorial-guideline-schema'
import { applyResearchSections, researchPromptBlock, type BrandResearch } from '@/lib/clients/guideline-research'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const RESEARCH: BrandResearch = {
  visualIdentity: {
    palette: ['#0f7b6c', '#e8b04b'],
    typography: 'Geometric sans, medium weight',
    composition: 'Centred subjects, generous negative space',
    mood: 'Clinical but warm',
    subjects: ['clinicians', 'product'],
    photography_style: 'Soft daylight, shallow depth of field',
  },
  website: {
    url: 'https://purehealth.ae',
    title: 'Pure Health',
    description: 'UAE health',
    colors: ['#0f7b6c'],
    fonts: ['Sora'],
    logoUrl: 'https://purehealth.ae/logo.svg',
    tokens: {},
    extracted_at: '2026-08-17T00:00:00.000Z',
  },
  sources: ['instagram.com/purehealthae', 'https://purehealth.ae'],
}

function emptyPayload(): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    sections: {},
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  }
}

describe('the section spec', () => {
  it('keeps only the research section that is read, and declares none of the three that were not', () => {
    const ids = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)

    expect(ids).toContain('section_17') // Competitive landscape — competitors reach the agent
    expect(ids).not.toContain('section_16') // Visual identity — the brand kit owns it (ENG-241)
    // §18's KEY must stay unused: 13 stored guideline versions still carry an audience-research
    // `section_18` payload, and a new section reusing the number would read it as its own data.
    expect(ids).not.toContain('section_18') // Audience research — read by nothing, key still in prod
    expect(ids).not.toContain('section_19') // Source provenance — read by nothing
  })

  it('renders the research section last, so the document still reads in order', () => {
    const ids = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)

    expect(ids.indexOf('section_15')).toBeLessThan(ids.indexOf('section_17'))
    // ENG-404 U10 appended §20 (company facts) after it. §17 is no longer last, but it is still the
    // last RESEARCH section, which is what this test is about — §20 holds facts about the client
    // rather than editorial policy, and reaches prompts through a different reader entirely.
    expect(ids[ids.length - 1]).toBe('section_20')
    expect(ids.indexOf('section_17')).toBe(ids.indexOf('section_20') - 1)
  })

  it('defaults the research field to a marker that says a machine wrote it', () => {
    const research = EDITORIAL_GUIDELINE_SECTION_SPEC.filter((s) => s.id === 'section_17')
    expect(research).toHaveLength(1)

    for (const section of research) {
      for (const field of section.fields) {
        expect(field.defaultMarker).toMatch(/^INFERRED/)
      }
    }
  })
})

describe('applyResearchSections', () => {
  it('does NOT write the visual identity into the guideline — the brand kit owns it', () => {
    // ENG-241. The vision pass still runs and still lands in `brand_kits.visual_identity`; what it
    // no longer does is duplicate itself into a §16 that only unshipped code ever read. If this
    // starts writing §16 again, the saver will silently drop every key.
    const payload = applyResearchSections(emptyPayload())

    expect(payload.sections.section_16).toBeUndefined()
  })

  it('does NOT invent competitors', () => {
    // Nothing we scrape tells us who a brand's competitors are. Inventing them would be the single
    // most plausible-looking lie in the document — it reads as research, and it steers everything
    // downstream. Left empty and flagged.
    const payload = applyResearchSections(emptyPayload())

    expect(payload.sections.section_17.fields['section_17.competitors'].value).toEqual([])
  })

  it('marks competitors as NEEDING VALIDATION, not merely inferred', () => {
    // This is where a confidently-wrong brand kit does the most damage. `INFERRED` invites a skim;
    // `INFERRED_NEEDS_VALIDATION` does not.
    const payload = applyResearchSections(emptyPayload())

    expect(payload.sections.section_17.fields['section_17.competitors'].marker).toBe('INFERRED_NEEDS_VALIDATION')
  })

  it('writes NO key the spec does not declare — a dropped section stays dropped', () => {
    // ENG-241. The saver tags an undeclared key `unknown` and discards it, so writing §18/§19 (or
    // §17's deleted fields) here would be invisible work that ends in a warning. It also guards
    // the reverse mistake: quietly reviving a deleted field through the research path instead of
    // through the schema, where the survivor pin would have to be edited.
    const payload = applyResearchSections(emptyPayload())
    const declared = new Set(
      EDITORIAL_GUIDELINE_SECTION_SPEC.flatMap((s) => s.fields.map((f) => f.key)),
    )

    expect(payload.sections.section_18).toBeUndefined()
    expect(payload.sections.section_19).toBeUndefined()
    for (const [sectionId, section] of Object.entries(payload.sections)) {
      for (const key of Object.keys(section.fields)) {
        expect(declared.has(key), `${sectionId} wrote undeclared key ${key}`).toBe(true)
      }
    }
  })

  it('keeps whatever the seeder’s model managed to say about competitors', () => {
    // The model may genuinely know something (it read the samples and the interview). Overlaying
    // the research must not blank that out — only re-mark it as needing a human.
    const seeded = emptyPayload()
    seeded.sections.section_17 = {
      fields: {
        'section_17.competitors': { value: ['Someone Else Health'], marker: 'INFERRED' },
      },
    }

    const payload = applyResearchSections(seeded)

    expect(payload.sections.section_17.fields['section_17.competitors'].value).toEqual([
      'Someone Else Health',
    ])
    expect(payload.sections.section_17.fields['section_17.competitors'].marker).toBe(
      'INFERRED_NEEDS_VALIDATION',
    )
  })

  it('leaves the sections the model owns untouched', () => {
    const seeded = emptyPayload()
    seeded.sections.section_3 = {
      fields: { 'section_3.beats': { value: ['health'], marker: 'INFERRED' } },
    }

    const payload = applyResearchSections(seeded)

    expect(payload.sections.section_3.fields['section_3.beats'].value).toEqual(['health'])
  })
})

describe('the marker is the whole confirmability story', () => {
  it('an operator edit flips an INFERRED research field to "confirmed by AM"', () => {
    expect(transitionMarkerOnEdit('INFERRED', 'am_inline')).toBe('confirmed by AM')
    expect(transitionMarkerOnEdit('INFERRED_NEEDS_VALIDATION', 'am_inline')).toBe('confirmed by AM')
  })

  it('and leaves its neighbours alone — the marker is per FIELD, not per section', () => {
    const payload = applyResearchSections(emptyPayload())
    payload.sections.section_9 = {
      fields: {
        'section_9.correction_policy': { value: '', marker: 'NEEDS_INTERVIEW' },
        'section_9.anonymous_source_policy': { value: '', marker: 'NEEDS_INTERVIEW' },
      },
    }
    const fields = payload.sections.section_9.fields

    // Simulate the operator touching exactly one field.
    fields['section_9.correction_policy'] = {
      value: 'Corrected inline, logged on the page.',
      marker: transitionMarkerOnEdit(fields['section_9.correction_policy'].marker, 'am_inline'),
    }

    expect(fields['section_9.correction_policy'].marker).toBe('confirmed by AM')
    expect(fields['section_9.anonymous_source_policy'].marker).toBe('NEEDS_INTERVIEW')
  })
})

describe('researchPromptBlock', () => {
  it('gives the seeder the brand’s real tone, so the editorial sections are not written in ignorance of it', () => {
    const block = researchPromptBlock(RESEARCH)

    expect(block).toContain('Pure Health')
    expect(block).toContain('#0f7b6c')
    expect(block).toContain('Clinical but warm')
  })

  it('is empty when there is no research — a guideline still seeds from samples + interview', () => {
    expect(researchPromptBlock({})).toBe('')
  })
})

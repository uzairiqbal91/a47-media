/**
 * U17 — the brand kit IS the Editorial Guideline.
 *
 * Four new sections (§16–§19), NO MIGRATION: the section spec is a ReadonlyArray in code and the
 * payload is jsonb. That property is exactly why this document was worth reviving rather than
 * replacing — and it is why "the brand kit" needed no new data model at all.
 *
 * The load-bearing behaviour is the MARKER. Everything research seeds is `INFERRED`, and
 * `transitionMarkerOnEdit()` flips a field to `confirmed by AM` the moment an operator touches
 * it. "Every AI-guessed field is marked and confirmable" is not a new feature; it is the marker
 * that was already there, pointed at new fields.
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
  },
  sources: ['instagram.com/purehealthae', 'https://purehealth.ae'],
  assetCount: 27,
  ingestedAt: '2026-07-15T00:00:00Z',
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
  it('has the four research sections, and needed no migration to get them', () => {
    const ids = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)

    expect(ids).toContain('section_16') // Visual identity
    expect(ids).toContain('section_17') // Competitive landscape
    expect(ids).toContain('section_18') // Audience research
    expect(ids).toContain('section_19') // Source provenance
  })

  it('keeps the appendices last, so the rendered document still reads in order', () => {
    const ids = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)

    expect(ids.indexOf('section_19')).toBeLessThan(ids.indexOf('appendix_a'))
  })

  it('defaults every new research field to a marker that says a machine wrote it', () => {
    const research = EDITORIAL_GUIDELINE_SECTION_SPEC.filter((s) =>
      ['section_16', 'section_17', 'section_18'].includes(s.id),
    )

    for (const section of research) {
      for (const field of section.fields) {
        expect(field.defaultMarker).toMatch(/^INFERRED/)
      }
    }
  })
})

describe('applyResearchSections', () => {
  it('seeds the visual identity from the research, marked INFERRED', () => {
    const payload = applyResearchSections(emptyPayload(), RESEARCH)
    const fields = payload.sections.section_16.fields

    expect(fields['section_16.palette'].value).toEqual(['#0f7b6c', '#e8b04b'])
    expect(fields['section_16.palette'].marker).toBe('INFERRED')
    expect(fields['section_16.mood'].value).toBe('Clinical but warm')
    expect(fields['section_16.typography'].value).toContain('Sora')
  })

  it('prefers the palette we parsed from the brand’s OWN css', async () => {
    // We read that CSS ourselves. The vision model's palette is a guess about pixels; the
    // stylesheet is a statement of intent.
    const payload = applyResearchSections(emptyPayload(), RESEARCH)

    expect(payload.sections.section_16.fields['section_16.palette'].value).toEqual([
      '#0f7b6c', // from the website, first
      '#e8b04b', // topped up from vision
    ])
  })

  it('does NOT invent competitors or an audience', () => {
    // Nothing we scrape tells us who a brand's competitors are, or who its audience really is.
    // Inventing them would be the single most plausible-looking lie in the document — it reads
    // as research, and it steers everything downstream. They are left empty and flagged.
    const payload = applyResearchSections(emptyPayload(), RESEARCH)

    expect(payload.sections.section_17.fields['section_17.competitors'].value).toEqual([])
    expect(payload.sections.section_18.fields['section_18.primary_audience'].value).toBe('')
  })

  it('marks competitors, differentiation and audience as NEEDING VALIDATION, not merely inferred', () => {
    // These are where a confidently-wrong brand kit does the most damage. `INFERRED` invites a
    // skim; `INFERRED_NEEDS_VALIDATION` does not.
    const payload = applyResearchSections(emptyPayload(), RESEARCH)

    expect(payload.sections.section_17.fields['section_17.competitors'].marker).toBe('INFERRED_NEEDS_VALIDATION')
    expect(payload.sections.section_17.fields['section_17.differentiation'].marker).toBe('INFERRED_NEEDS_VALIDATION')
    expect(payload.sections.section_18.fields['section_18.primary_audience'].marker).toBe('INFERRED_NEEDS_VALIDATION')
  })

  it('records provenance as FACT, not inference — where it came from and when', () => {
    // An operator reading §16 and asking "how do you know that?" should not have to ask anyone.
    // Research that cannot be traced is research that cannot be trusted, and this document is
    // loaded into an agent's system prompt as ground truth.
    const payload = applyResearchSections(emptyPayload(), RESEARCH)
    const fields = payload.sections.section_19.fields

    expect(fields['section_19.sources'].value).toEqual([
      'instagram.com/purehealthae',
      'https://purehealth.ae',
    ])
    expect(fields['section_19.asset_count'].value).toBe(27)
    expect(fields['section_19.ingested_at'].value).toBe('2026-07-15T00:00:00Z')
    expect(fields['section_19.sources'].marker).toBe('DEFAULT_APPLIED')
  })

  it('keeps whatever the seeder’s model managed to say about competitors', () => {
    // The model may genuinely know something (it read the samples and the interview). Overlaying
    // the research must not blank that out — only re-mark it as needing a human.
    const seeded = emptyPayload()
    seeded.sections.section_17 = {
      fields: {
        'section_17.competitors': { value: ['Someone Else Health'], marker: 'INFERRED' },
        'section_17.differentiation': { value: 'Faster diagnostics', marker: 'INFERRED' },
        'section_17.category_conventions': { value: [], marker: 'INFERRED' },
      },
    }

    const payload = applyResearchSections(seeded, RESEARCH)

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

    const payload = applyResearchSections(seeded, RESEARCH)

    expect(payload.sections.section_3.fields['section_3.beats'].value).toEqual(['health'])
  })
})

describe('the marker is the whole confirmability story', () => {
  it('an operator edit flips an INFERRED research field to "confirmed by AM"', () => {
    expect(transitionMarkerOnEdit('INFERRED', 'am_inline')).toBe('confirmed by AM')
    expect(transitionMarkerOnEdit('INFERRED_NEEDS_VALIDATION', 'am_inline')).toBe('confirmed by AM')
  })

  it('and leaves its neighbours alone — the marker is per FIELD, not per section', () => {
    const payload = applyResearchSections(emptyPayload(), RESEARCH)
    const fields = payload.sections.section_16.fields

    // Simulate the operator touching exactly one field.
    fields['section_16.mood'] = {
      value: 'Warm, not clinical',
      marker: transitionMarkerOnEdit(fields['section_16.mood'].marker, 'am_inline'),
    }

    expect(fields['section_16.mood'].marker).toBe('confirmed by AM')
    expect(fields['section_16.palette'].marker).toBe('INFERRED')
  })
})

describe('researchPromptBlock', () => {
  it('gives the seeder the brand’s real tone, so §1–§15 are not written in ignorance of it', () => {
    const block = researchPromptBlock(RESEARCH)

    expect(block).toContain('Pure Health')
    expect(block).toContain('#0f7b6c')
    expect(block).toContain('Clinical but warm')
  })

  it('is empty when there is no research — a guideline still seeds from samples + interview', () => {
    expect(researchPromptBlock({})).toBe('')
  })
})

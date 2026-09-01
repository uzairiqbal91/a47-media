/**
 * ENG-471 — the WIRING, not the helper.
 *
 * `guideline-merge.test.ts` proves `mergeGuidelineOntoStored` behaves. This proves
 * `regenerateEditorialGuideline` actually calls it, by asserting on the payload that reaches
 * `insertGuidelineVersion`. A merge helper nothing routes through would have been a fix on paper.
 *
 * The fixture is the real 2026-08-31 shape: a stored guideline carrying fields across §6, §7, §11,
 * §14, §16 and the appendices meeting a draft that only covers §15 and §17. Before this change the
 * regeneration inserted the draft as the whole document, so everything else was deleted — on seven
 * live workspaces, silently, because a shorter guideline still renders and still validates.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  generateEditorialGuidelineDraft: vi.fn(),
  buildBrandResearchForWorkspace: vi.fn(),
  getCurrentGuidelineVersion: vi.fn(),
  upsertEditorialGuideline: vi.fn(),
  insertGuidelineVersion: vi.fn(),
  writeAuditLog: vi.fn(),
}))

vi.mock('@/lib/clients/editorial-guideline-seeder', () => ({
  generateEditorialGuidelineDraft: mocks.generateEditorialGuidelineDraft,
}))
vi.mock('@/lib/clients/build-brand-research', () => ({
  buildBrandResearchForWorkspace: mocks.buildBrandResearchForWorkspace,
}))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentGuidelineVersion: mocks.getCurrentGuidelineVersion,
  upsertEditorialGuideline: mocks.upsertEditorialGuideline,
  insertGuidelineVersion: mocks.insertGuidelineVersion,
}))
vi.mock('@/lib/clients/audit-log', () => ({ writeAuditLog: mocks.writeAuditLog }))

import { regenerateEditorialGuideline } from '@/lib/clients/guideline-regeneration'

const field = (value: unknown, marker = 'INFERRED') => ({ value, marker })

/** Shaped from a real pre-2026-08-09 guideline: the sections a slimmed draft no longer covers. */
const STORED = {
  schema_version: 1,
  question_set: { questions: [{ id: 'q1' }] },
  transcript_draft: null,
  last_extraction_at: '2026-08-04T00:00:00Z',
  slop_filter: { disabled: false, declared_patterns: ['em_dash'] },
  sections: {
    section_6: {
      fields: {
        'section_6.max_sentence_length': field('20 words'),
        'section_6.max_paragraph_length': field('48 words'),
      },
    },
    section_7: { fields: { 'section_7.peak_publishing_windows': field('7-9am GST') } },
    section_11: { fields: { 'section_11.alt_text_rules': field('Describe the subject.') } },
    section_14: { fields: { 'section_14.escalation_contact_email': field('ops@example.com') } },
    section_16: { fields: { 'section_16.palette': field('#0A2540') } },
    appendix_a: { fields: { 'appendix_a.story_production_sla': field('4 hours') } },
    section_15: { fields: { 'section_15.red_lines': field('Never guarantee returns.', 'confirmed by AM') } },
    section_17: { fields: { 'section_17.competitors': field(['Abyan Capital'], 'INFERRED_NEEDS_VALIDATION') } },
  },
}

/** What today's slimmed generator returns. */
const DRAFT = {
  schema_version: 1,
  question_set: null,
  transcript_draft: null,
  last_extraction_at: '2026-08-31T00:00:00Z',
  sections: {
    section_15: { fields: { 'section_15.red_lines': field('Avoid promising returns.') } },
    // Empty because this workspace has no stored brand research for the drafter to work from.
    section_17: { fields: { 'section_17.competitors': field([]) } },
  },
}

const client = {
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: null }),
        is: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
      }),
    }),
  }),
} as unknown as SupabaseClient

const PARAMS = {
  workspaceId: 'ws-1',
  masterLensMarkdown: '# Lens',
  createdByUserId: 'u-1',
  clientMetadata: {
    name: 'Legacy Client',
    am_user_id: null,
    editorial_owner_name: null,
    interview_date: null,
    primary_beats: [],
  },
  carryConfirmedResearch: true,
  trigger: 'lens_save' as const,
}

const insertedPayload = () =>
  mocks.insertGuidelineVersion.mock.calls[0][1].jsonPayload as {
    sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }>
  } & Record<string, unknown>

const fieldKeys = (p: ReturnType<typeof insertedPayload>) =>
  Object.values(p.sections).flatMap((s) => Object.keys(s.fields)).sort()

beforeEach(() => {
  vi.clearAllMocks()
  mocks.buildBrandResearchForWorkspace.mockResolvedValue(undefined)
  mocks.getCurrentGuidelineVersion.mockResolvedValue({ json_payload: STORED })
  mocks.generateEditorialGuidelineDraft.mockResolvedValue({ status: 'ok', payload: DRAFT })
  mocks.upsertEditorialGuideline.mockResolvedValue({ id: 'g-1', created: false })
  mocks.insertGuidelineVersion.mockResolvedValue({ id: 'gv-2', version_number: 2 })
  mocks.writeAuditLog.mockResolvedValue(undefined)
})

describe('ENG-471 · regenerating never shrinks a stored guideline', () => {
  it('writes every stored field the draft did not cover', async () => {
    const result = await regenerateEditorialGuideline(client, PARAMS)
    expect(result.status).toBe('ok')

    const written = fieldKeys(insertedPayload())

    // Six fields across five sections the slimmed draft says nothing about. Every one of these was
    // deleted before this change.
    for (const key of [
      'section_6.max_sentence_length',
      'section_6.max_paragraph_length',
      'section_7.peak_publishing_windows',
      'section_11.alt_text_rules',
      'section_14.escalation_contact_email',
      'section_16.palette',
      'appendix_a.story_production_sla',
    ]) {
      expect(written, key).toContain(key)
    }

    // Field count must not fall. That is the single assertion the incident reduces to.
    const storedCount = Object.values(STORED.sections).flatMap((s) => Object.keys(s.fields)).length
    expect(written.length).toBeGreaterThanOrEqual(storedCount)
  })

  it('still refreshes the field the draft DOES cover', async () => {
    await regenerateEditorialGuideline(client, PARAMS)
    expect(
      insertedPayload().sections.section_15.fields['section_15.red_lines'].value,
    ).toBe('Avoid promising returns.')
  })

  it('refuses to let the draft empty a populated research list', async () => {
    await regenerateEditorialGuideline(client, PARAMS)
    expect(
      insertedPayload().sections.section_17.fields['section_17.competitors'].value,
    ).toEqual(['Abyan Capital'])
  })

  it('keeps top-level keys the drafter does not own', async () => {
    await regenerateEditorialGuideline(client, PARAMS)
    const written = insertedPayload()
    expect(written.slop_filter).toEqual({ disabled: false, declared_patterns: ['em_dash'] })
    expect(written.question_set).toEqual({ questions: [{ id: 'q1' }] })
  })

  it('records what it preserved in the audit row', async () => {
    await regenerateEditorialGuideline(client, PARAMS)
    const audit = mocks.writeAuditLog.mock.calls[0][1].newValue as {
      kept_fields: string[]
      refused_empty_overwrites: string[]
    }
    expect(audit.kept_fields).toContain('section_6.max_sentence_length')
    expect(audit.refused_empty_overwrites).toContain('section_17.competitors')
  })

  it('a FIRST seed still writes the draft alone', async () => {
    // `carryConfirmedResearch: false` is the first-seed path: nothing stored, nothing to preserve,
    // and the merge must not invent a previous document to keep.
    mocks.getCurrentGuidelineVersion.mockResolvedValue(null)
    await regenerateEditorialGuideline(client, { ...PARAMS, carryConfirmedResearch: false })
    expect(fieldKeys(insertedPayload())).toEqual(
      ['section_15.red_lines', 'section_17.competitors'].sort(),
    )
  })
})

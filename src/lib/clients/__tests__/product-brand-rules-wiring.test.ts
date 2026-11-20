/**
 * ENG-2209 — the wiring: a rebuild picks the rules from the workspace's origin, and approval and
 * saving keep a product rulebook a product rulebook.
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
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import { renderGuidelineGenerationMarkdown } from '@/lib/clients/editorial-guideline-generation-view'
import {
  applyProductRuleDefaults,
  asProductRulesPayload,
  PRODUCT_CLAIMS_RULE,
  PRODUCT_RULES_SECTION_SPEC,
} from '@/lib/clients/product-brand-rules'
import type { EditorialGuidelinePayload, StatusMarker } from '@/lib/clients/editorial-guideline-types'

const field = (value: unknown, marker: StatusMarker = 'INFERRED') => ({ value, marker })

/** What Fish's chat brands store today: newsroom-template rules. */
const STORED_NEWSROOM = {
  schema_version: 1,
  question_set: null,
  transcript_draft: null,
  last_extraction_at: null,
  slop_filter: { disabled: false, declared_patterns: [] },
  sections: {
    section_4: { fields: { 'section_4.ignore_regions': field(['Antarctica']) } },
    section_9: {
      fields: {
        'section_9.min_independent_sources': field(2, 'DEFAULT_APPLIED'),
        'section_9.region_specific_tier1_sources': field('Reuters', 'confirmed by AM'),
      },
    },
    section_10: { fields: { 'section_10.political_alignment': field('none', 'NEEDS_INTERVIEW') } },
    section_14: { fields: { 'section_14.review_keywords': field(['recall'], 'confirmed by AM') } },
    section_15: { fields: { 'section_15.red_lines': field('Defer to the master lens.') } },
    section_20: { fields: { 'section_20.products': field([], 'INFERRED_NEEDS_VALIDATION') } },
  },
}

const NEWSROOM_DRAFT = {
  schema_version: 1,
  question_set: null,
  transcript_draft: null,
  last_extraction_at: null,
  sections: {
    section_9: { fields: { 'section_9.min_independent_sources': field(2, 'DEFAULT_APPLIED') } },
    section_15: { fields: { 'section_15.red_lines': field('') } },
  },
}

function productDraft(): EditorialGuidelinePayload {
  const sections: Record<string, { fields: Record<string, unknown> }> = {}
  for (const section of PRODUCT_RULES_SECTION_SPEC) {
    const fields: Record<string, unknown> = {}
    for (const f of section.fields) {
      fields[f.key] = { value: f.control === 'free_text' ? '' : [], marker: f.defaultMarker ?? 'NEEDS_INTERVIEW' }
    }
    sections[section.id] = { fields }
  }
  sections.product_words.fields['product_words.words_to_avoid'] = field(['cheap'])
  return applyProductRuleDefaults({
    schema_version: 1,
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
    sections,
  } as unknown as EditorialGuidelinePayload)
}

function regenClient(origin: string | null | 'error'): SupabaseClient {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => (
            table === 'client_workspaces' && origin === 'error'
              ? { data: null, error: { message: 'connection reset' } }
              : { data: table === 'client_workspaces' ? { sample_inputs: [], origin } : null, error: null }
          ),
          is: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
        }),
      }),
    }),
  } as unknown as SupabaseClient
}

const PARAMS = {
  workspaceId: 'ws-1',
  masterLensMarkdown: '## Voice\nWarm.\n## Never say\ncheap',
  createdByUserId: 'u-1',
  clientMetadata: { name: 'Kettle & Co', am_user_id: null, editorial_owner_name: null, interview_date: null, primary_beats: [] },
  carryConfirmedResearch: true,
  trigger: 'lens_save' as const,
}

const inserted = () =>
  mocks.insertGuidelineVersion.mock.calls[0][1].jsonPayload as EditorialGuidelinePayload & Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  mocks.buildBrandResearchForWorkspace.mockResolvedValue(undefined)
  mocks.getCurrentGuidelineVersion.mockResolvedValue({ json_payload: STORED_NEWSROOM })
  mocks.upsertEditorialGuideline.mockResolvedValue({ id: 'g-1', created: false })
  mocks.insertGuidelineVersion.mockResolvedValue({ id: 'gv-2', version_number: 2 })
  mocks.writeAuditLog.mockResolvedValue(undefined)
})

describe('ENG-2209 · a rebuild picks the rules from the workspace origin', () => {
  it('a brand made in chat is rebuilt into product rules, dropping every newsroom section', async () => {
    mocks.generateEditorialGuidelineDraft.mockResolvedValue({ status: 'ok', payload: productDraft() })

    const result = await regenerateEditorialGuideline(regenClient('chat'), PARAMS)
    expect(result.status).toBe('ok')

    const seeded = mocks.generateEditorialGuidelineDraft.mock.calls[0][1]
    expect(seeded.sections).toBe(PRODUCT_RULES_SECTION_SPEC)
    expect(seeded.rulesTemplate).toBe('product')

    const payload = inserted()
    expect(payload.rules_template).toBe('product')
    expect(payload.sections.section_4).toBeUndefined()
    expect(payload.sections.section_9).toBeUndefined()
    expect(payload.sections.section_10).toBeUndefined()
    // The old newsroom red line does not survive under "an empty draft never overwrites".
    expect(payload.sections.section_15.fields['section_15.red_lines'].value).toBe('')
    // A confirmed research field and the company facts are kept; so are top-level keys.
    expect(payload.sections.section_14.fields['section_14.review_keywords']).toEqual(field(['recall'], 'confirmed by AM'))
    expect(payload.sections.section_20).toBeDefined()
    expect(payload.slop_filter).toEqual(STORED_NEWSROOM.slop_filter)

    const md = renderGuidelineMarkdown(payload)
    expect(md).toContain(PRODUCT_CLAIMS_RULE)
    expect(md).not.toMatch(/independent sources|Political alignment|master lens/i)

    if (result.status !== 'ok') throw new Error('unreachable')
    expect(result.carriedFields).not.toContain('section_9.region_specific_tier1_sources')
    expect(mocks.writeAuditLog.mock.calls[0][1].newValue.rules_template).toBe('product')
  })

  it('the switch keeps confirmed §3/§15 values and drops competitor patterns, carried or not', async () => {
    const stored = structuredClone(STORED_NEWSROOM) as unknown as EditorialGuidelinePayload
    stored.sections.section_15.fields['section_15.things_we_always_do'] = field('Say it ships free.', 'confirmed by AM')
    stored.sections.section_3 = { fields: { 'section_3.banned_beats': field(['Diet culture'], 'confirmed by AM') } }
    stored.sections.section_17 = {
      fields: {
        'section_17.competitors': field(['Rival Co'], 'confirmed by AM'),
        'section_17.competitor_patterns': field(['Two posts a week'], 'confirmed by AM'),
      },
    }
    mocks.getCurrentGuidelineVersion.mockResolvedValue({ json_payload: stored })
    mocks.generateEditorialGuidelineDraft.mockResolvedValue({ status: 'ok', payload: productDraft() })

    const result = await regenerateEditorialGuideline(regenClient('chat'), PARAMS)
    if (result.status !== 'ok') throw new Error(`unexpected ${result.status}`)

    const payload = inserted()
    expect(payload.sections.section_15.fields['section_15.things_we_always_do']).toEqual(field('Say it ships free.', 'confirmed by AM'))
    expect(payload.sections.section_3.fields['section_3.banned_beats']).toEqual(field(['Diet culture'], 'confirmed by AM'))
    expect(payload.sections.section_17.fields).toEqual({ 'section_17.competitors': field(['Rival Co'], 'confirmed by AM') })
    expect(result.carriedFields).toEqual(expect.arrayContaining([
      'section_17.competitors', 'section_14.review_keywords', 'section_15.things_we_always_do', 'section_3.banned_beats',
    ]))
    expect(result.carriedFields).not.toContain('section_17.competitor_patterns')
  })

  it('a failed origin read keeps product rules product rules', async () => {
    mocks.getCurrentGuidelineVersion.mockResolvedValue({ json_payload: asProductRulesPayload(productDraft()) })
    mocks.generateEditorialGuidelineDraft.mockResolvedValue({ status: 'ok', payload: productDraft() })

    const result = await regenerateEditorialGuideline(regenClient('error'), PARAMS)
    expect(result.status).toBe('ok')
    expect(mocks.generateEditorialGuidelineDraft.mock.calls[0][1].rulesTemplate).toBe('product')
    expect(inserted().rules_template).toBe('product')
  })

  it('a failed origin read over untagged rules stops the rebuild rather than guess newsroom', async () => {
    const result = await regenerateEditorialGuideline(regenClient('error'), PARAMS)
    expect(result.status).toBe('persist_error')
    expect(mocks.generateEditorialGuidelineDraft).not.toHaveBeenCalled()
    expect(mocks.insertGuidelineVersion).not.toHaveBeenCalled()

    mocks.getCurrentGuidelineVersion.mockRejectedValue(new Error('down'))
    expect((await regenerateEditorialGuideline(regenClient('error'), PARAMS)).status).toBe('persist_error')
  })

  it('a second product rebuild merges onto the stored product rules as usual', async () => {
    const stored = asProductRulesPayload(productDraft())
    stored.sections.section_15.fields['section_15.red_lines'] = field('Never promise same-day delivery.')
    mocks.getCurrentGuidelineVersion.mockResolvedValue({ json_payload: stored })
    mocks.generateEditorialGuidelineDraft.mockResolvedValue({ status: 'ok', payload: productDraft() })

    await regenerateEditorialGuideline(regenClient('chat'), PARAMS)
    expect(inserted().sections.section_15.fields['section_15.red_lines'].value).toBe('Never promise same-day delivery.')
  })

  for (const origin of ['mission_control', null]) {
    it(`a ${origin ?? 'unreadable'} workspace keeps the newsroom rules, exactly as before`, async () => {
      mocks.generateEditorialGuidelineDraft.mockResolvedValue({ status: 'ok', payload: NEWSROOM_DRAFT })

      await regenerateEditorialGuideline(regenClient(origin), PARAMS)

      const seeded = mocks.generateEditorialGuidelineDraft.mock.calls[0][1]
      expect(seeded.sections).toBe(EDITORIAL_GUIDELINE_SECTION_SPEC)
      expect('rulesTemplate' in seeded).toBe(false)

      const payload = inserted()
      expect('rules_template' in payload).toBe(false)
      expect(payload.sections.section_9.fields['section_9.min_independent_sources']).toEqual(field(2, 'DEFAULT_APPLIED'))
      expect(payload.sections.section_10).toEqual(STORED_NEWSROOM.sections.section_10)
      expect(payload.sections.section_4).toEqual(STORED_NEWSROOM.sections.section_4)
      // ENG-471 unchanged: the empty draft red line does not overwrite the stored one.
      expect(payload.sections.section_15.fields['section_15.red_lines'].value).toBe('Defer to the master lens.')
      expect('rules_template' in mocks.writeAuditLog.mock.calls[0][1].newValue).toBe(false)
    })
  }
})

/** A Supabase stand-in for approve and save: one version row, and the update it receives. */
function versionClient(row: Record<string, unknown>) {
  const updates: Array<Record<string, unknown>> = []
  const client = {
    from: (table: string) => {
      if (table === 'editorial_guideline_versions') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
          update: (u: Record<string, unknown>) => {
            updates.push(u)
            Object.assign(row, u)
            const result = { select: async () => ({ data: [{ ...row }], error: null }) }
            return { eq: () => ({ eq: () => ({ ...result, eq: () => result }) }) }
          },
        }
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { client_workspace_id: 'ws-1' }, error: null }) }) }),
        insert: async () => ({ error: null }),
      }
    },
  } as unknown as SupabaseClient
  return { client, updates }
}

describe('ENG-2209 · approving and saving a product rulebook', () => {
  it('approval renders the product rules even though callers pass the newsroom spec', async () => {
    const payload = asProductRulesPayload(productDraft())
    const { client, updates } = versionClient({
      id: 'gv-2', editorial_guideline_id: 'g-1', version: 1, json_payload: payload,
      is_current: true, is_approved: false, version_at_approval: null, rendered_generation_markdown: null,
    })

    const result = await approveCurrentVersion(client, {
      versionId: 'gv-2', approverUserId: 'u-1', approverDisplayName: 'Fish', expectedVersion: 1,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result.status).toBe('ok')
    expect(updates[0].rendered_markdown).toBe(renderGuidelineMarkdown(payload, PRODUCT_RULES_SECTION_SPEC))
    expect(updates[0].rendered_generation_markdown).toBe(renderGuidelineGenerationMarkdown(payload, PRODUCT_RULES_SECTION_SPEC))
    expect(updates[0].rendered_generation_markdown).toContain(PRODUCT_CLAIMS_RULE)
    expect(updates[0].is_approved).toBe(true)
  })

  it('approval of a newsroom rulebook still uses the spec it is given', async () => {
    const payload = { ...NEWSROOM_DRAFT, sections: STORED_NEWSROOM.sections } as unknown as EditorialGuidelinePayload
    const { client, updates } = versionClient({
      id: 'gv-2', editorial_guideline_id: 'g-1', version: 1, json_payload: payload,
      is_current: true, is_approved: false, version_at_approval: null, rendered_generation_markdown: null,
    })

    await approveCurrentVersion(client, {
      versionId: 'gv-2', approverUserId: 'u-1', approverDisplayName: 'AM', expectedVersion: 1,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(updates[0].rendered_markdown).toBe(renderGuidelineMarkdown(payload, EDITORIAL_GUIDELINE_SECTION_SPEC))
    expect(updates[0].rendered_markdown).toContain('Minimum independent sources per story')
  })

  it('a product field saves on a product rulebook; a newsroom field is dropped as unknown', async () => {
    const payload = asProductRulesPayload(productDraft())
    const { client, updates } = versionClient({
      id: 'gv-2', version: 3, json_payload: payload, is_current: true, is_approved: false, editorial_guideline_id: 'g-1',
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: 'gv-2',
      expectedVersion: 3,
      editSource: 'am_inline',
      actor: null,
      jsonPayloadPatch: {
        sections: {
          product_offers: { fields: { 'product_offers.known_offers': { value: ['Free shipping over $40'] } } },
          section_9: { fields: { 'section_9.min_independent_sources': { value: 3 } } },
        },
      } as never,
    })

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') throw new Error('unreachable')
    expect(result.droppedKeys).toEqual([{ key: 'section_9.fields.section_9.min_independent_sources', reason: 'unknown' }])
    const saved = updates[0].json_payload as EditorialGuidelinePayload
    expect(saved.rules_template).toBe('product')
    expect(saved.sections.product_offers.fields['product_offers.known_offers']).toEqual({
      value: ['Free shipping over $40'],
      marker: 'confirmed by AM',
    })
    expect(saved.sections.section_9).toBeUndefined()
    expect(updates[0].rendered_markdown).toContain('Free shipping over $40')
  })

  it('a product field saves with no dropped-keys warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client } = versionClient({
      id: 'gv-2', version: 3, json_payload: asProductRulesPayload(productDraft()), is_current: true, is_approved: false, editorial_guideline_id: 'g-1',
    })
    const result = await saveGuidelineInPlace(client, {
      versionId: 'gv-2',
      expectedVersion: 3,
      editSource: 'am_inline',
      actor: null,
      jsonPayloadPatch: {
        sections: { product_words: { fields: { 'product_words.words_to_avoid': { value: ['cheap', 'hack'] } } } },
      } as never,
    })
    expect(result.status).toBe('ok')
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('dropping unknown field keys'))).toEqual([])
    warn.mockRestore()
  })

  it('a product field is still unknown on a newsroom rulebook', async () => {
    const payload = { ...NEWSROOM_DRAFT, sections: STORED_NEWSROOM.sections } as unknown as EditorialGuidelinePayload
    const { client } = versionClient({
      id: 'gv-2', version: 3, json_payload: payload, is_current: true, is_approved: false, editorial_guideline_id: 'g-1',
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: 'gv-2',
      expectedVersion: 3,
      editSource: 'am_inline',
      actor: null,
      jsonPayloadPatch: {
        sections: { product_offers: { fields: { 'product_offers.known_offers': { value: ['x'] } } } },
      } as never,
    })

    if (result.status !== 'ok') throw new Error(`unexpected ${result.status}`)
    expect(result.droppedKeys).toEqual([{ key: 'product_offers.fields.product_offers.known_offers', reason: 'unknown' }])
  })
})

describe('ENG-2209 · a chat check confirms the product claims and offers of the version checked', () => {
  function productWithLists(): EditorialGuidelinePayload {
    const payload = asProductRulesPayload(applyProductRuleDefaults(productDraft()))
    payload.sections.product_claims.fields['product_claims.supported_claims'] = field(['Hand-poured soy wax'], 'INFERRED_NEEDS_VALIDATION')
    payload.sections.product_offers.fields['product_offers.known_offers'] = field(['10% off with code GLOW'], 'NEEDS_INTERVIEW')
    return payload
  }

  function checkedRow(payload: EditorialGuidelinePayload, over: Record<string, unknown> = {}) {
    return {
      id: 'gv-2', editorial_guideline_id: 'g-1', version: 12, json_payload: payload,
      is_current: true, is_approved: false, version_at_approval: null, rendered_generation_markdown: null,
      rendered_markdown: renderGuidelineMarkdown(payload),
      ...over,
    }
  }

  const check = (client: SupabaseClient) => approveCurrentVersion(client, {
    versionId: 'gv-2', approverUserId: 'u-1', approverDisplayName: 'Fish', expectedVersion: 12,
    sections: EDITORIAL_GUIDELINE_SECTION_SPEC, confirmProductLists: true,
  })

  it('confirms both lists and approves in ONE write, and the writer markdown carries them', async () => {
    const before = productWithLists()
    expect(renderGuidelineGenerationMarkdown(before)).not.toContain('Hand-poured soy wax')
    const { client, updates } = versionClient(checkedRow(before))

    const result = await check(client)
    expect(result).toMatchObject({ status: 'ok', productLists: { confirmed: ['product_claims.supported_claims', 'product_offers.known_offers'], notConfirmed: [] } })
    expect(updates).toHaveLength(1)
    const write = updates[0]
    expect(write.is_approved).toBe(true)
    expect(write.version).toBe(13)
    const claims = (write.json_payload as EditorialGuidelinePayload).sections.product_claims.fields['product_claims.supported_claims']
    expect(claims.marker).toBe('confirmed by chat check')
    expect(claims.marker_history).toEqual([{ marker: 'confirmed by chat check', at: write.approved_at }])
    expect(write.rendered_generation_markdown).toContain('Hand-poured soy wax')
    expect(write.rendered_generation_markdown).toContain('10% off with code GLOW')
    // Who and when, on the approval's own audit row.
    const audit = mocks.writeAuditLog.mock.calls[0][1]
    expect(audit.changedByUserId).toBe('u-1')
    expect(audit.newValue.confirmed_product_lists).toEqual(['product_claims.supported_claims', 'product_offers.known_offers'])
  })

  it('an already-approved version still confirms its lists, in that one write', async () => {
    const before = productWithLists()
    const { client, updates } = versionClient(checkedRow(before, { is_approved: true, version_at_approval: 12, rendered_generation_markdown: renderGuidelineGenerationMarkdown(before) }))
    expect((await check(client)).status).toBe('ok')
    expect(updates).toHaveLength(1)
    expect(updates[0].rendered_generation_markdown).toContain('Hand-poured soy wax')
  })

  it('a lost compare-and-set writes nothing: no confirmed lists without the approval', async () => {
    const row = checkedRow(productWithLists())
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: row, error: null }),
            eq: () => ({ maybeSingle: async () => ({ data: { id: 'gv-2', version: 14 }, error: null }) }),
          }),
        }),
        // Another edit moved the version: the CAS matches no row, so nothing is applied.
        update: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) }),
      }),
    } as unknown as SupabaseClient

    expect((await check(client)).status).toBe('stale')
    expect(row.json_payload.sections.product_claims.fields['product_claims.supported_claims'].marker).toBe('INFERRED_NEEDS_VALIDATION')
    expect(mocks.writeAuditLog).not.toHaveBeenCalled()
  })

  it('confirms only what the stored rules text shows, and reports a list that is not a list', async () => {
    const payload = productWithLists()
    payload.sections.product_offers.fields['product_offers.known_offers'] = field('10% off', 'NEEDS_INTERVIEW')
    const { client, updates } = versionClient(checkedRow(payload, { rendered_markdown: null }))

    const result = await check(client)
    expect(result).toMatchObject({
      status: 'ok',
      productLists: {
        confirmed: [],
        notConfirmed: [
          { key: 'product_claims.supported_claims', reason: 'not_shown' },
          { key: 'product_offers.known_offers', reason: 'invalid_value' },
        ],
      },
    })
    expect('json_payload' in updates[0]).toBe(false)
    expect(updates[0].rendered_generation_markdown).not.toContain('Hand-poured soy wax')

    // A stale render that lacks an item does not count as shown either.
    const stale = versionClient(checkedRow(productWithLists(), { rendered_markdown: '## §1 Claims about the product' }))
    expect((await check(stale.client) as { productLists?: unknown }).productLists).toMatchObject({ confirmed: [] })
  })

  it('newsroom rules are approved exactly as before', async () => {
    const newsroom = { ...NEWSROOM_DRAFT, sections: STORED_NEWSROOM.sections } as unknown as EditorialGuidelinePayload
    const { client, updates } = versionClient(checkedRow(newsroom))
    const result = await check(client)
    expect(result).toMatchObject({ status: 'ok', productLists: { confirmed: [], notConfirmed: [] } })
    expect('json_payload' in updates[0]).toBe(false)
    expect(updates[0].rendered_markdown).toBe(renderGuidelineMarkdown(newsroom, EDITORIAL_GUIDELINE_SECTION_SPEC))
    expect('confirmed_product_lists' in mocks.writeAuditLog.mock.calls[0][1].newValue).toBe(false)
  })

  it('a save keeps the chat-check marker only while the list is unchanged', async () => {
    const payload = productWithLists()
    payload.sections.product_claims.fields['product_claims.supported_claims'] = field(['Hand-poured soy wax'], 'confirmed by chat check')
    const save = async (value: unknown) => {
      const { client, updates } = versionClient({ id: 'gv-2', version: 3, json_payload: structuredClone(payload), is_current: true, is_approved: false, editorial_guideline_id: 'g-1' })
      await saveGuidelineInPlace(client, {
        versionId: 'gv-2', expectedVersion: 3, editSource: 'am_inline', actor: null,
        jsonPayloadPatch: { sections: { product_claims: { fields: { 'product_claims.supported_claims': { value } } } } } as never,
      })
      return (updates[0].json_payload as EditorialGuidelinePayload).sections.product_claims.fields['product_claims.supported_claims'].marker
    }
    expect(await save(['Hand-poured soy wax'])).toBe('confirmed by chat check')
    expect(await save(['Hand-poured soy wax', 'Vegan'])).toBe('confirmed by AM')
  })

  it('a rebuild resets a chat-check confirmation, even where the draft left the list empty', async () => {
    const stored = productWithLists()
    stored.sections.product_claims.fields['product_claims.supported_claims'] = field(['Hand-poured soy wax'], 'confirmed by chat check')
    mocks.getCurrentGuidelineVersion.mockResolvedValue({ json_payload: stored })
    mocks.generateEditorialGuidelineDraft.mockResolvedValue({ status: 'ok', payload: productDraft() })

    await regenerateEditorialGuideline(regenClient('chat'), PARAMS)
    const claims = inserted().sections.product_claims.fields['product_claims.supported_claims']
    expect(claims).toEqual(field(['Hand-poured soy wax'], 'INFERRED_NEEDS_VALIDATION'))
    expect(renderGuidelineGenerationMarkdown(inserted())).not.toContain('Hand-poured soy wax')
  })
})

/**
 * ENG-2209 — a brand made in chat gets product rules; a Mission Control client keeps its newsroom
 * rules, byte for byte.
 */
import { describe, it, expect } from 'vitest'
import { EDITORIAL_GUIDELINE_SECTION_SPEC, type SectionDescriptor } from '@/lib/clients/editorial-guideline-schema'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import {
  buildGenerationViewSpec,
  GENERATION_VIEW_FIELD_KEYS,
  renderGuidelineGenerationMarkdown,
} from '@/lib/clients/editorial-guideline-generation-view'
import { validateGuidelinePayload } from '@/lib/clients/editorial-guideline-validator'
import { confirmedSourceMinimumFromPayload } from '@/lib/brand/guideline-source-minimum'
import { mergeDeepResearchIntoGuideline, mergeEditorialContextIntoGuideline } from '@/lib/clients/guideline-research'
import { summarizeGuidelineMarkers } from '@/lib/clients/editorial-guideline-markers'
import type { EditorialGuidelinePayload, StatusMarker } from '@/lib/clients/editorial-guideline-types'
import {
  applyProductRuleDefaults,
  asProductRulesPayload,
  carryConfirmedSharedFields,
  isDroppedFromProductRules,
  productRulesForWriter,
  isProductBrandOrigin,
  PRODUCT_CLAIMS_RULE,
  PRODUCT_COMPETITOR_RULE,
  PRODUCT_OFFERS_RULE,
  PRODUCT_RULES_GENERATION_VIEW_FIELD_KEYS,
  PRODUCT_RULES_SECTION_SPEC,
  rulesSpecForPayload,
} from '@/lib/clients/product-brand-rules'
import { PRODUCT_RULES_SEEDER_PROMPT } from '@/lib/ai/product-rules-seeder-prompt'

const field = (value: unknown, marker: StatusMarker = 'INFERRED') => ({ value, marker })

const NEWS_ONLY_KEYS = [
  'section_4.ignore_regions',
  'section_9.min_independent_sources',
  'section_9.region_specific_tier1_sources',
  'section_9.anonymous_source_policy',
  'section_9.correction_policy',
  'section_10.sponsor_sensitive_topics',
  'section_10.political_alignment',
  'section_10.coi_disclosures',
]

/** A newsroom rulebook as Fish's chat brands carry it today. */
function newsroomPayload(): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
    sections: {
      section_3: { fields: { 'section_3.banned_beats': field(['Celebrity gossip']) } },
      section_4: { fields: { 'section_4.ignore_regions': field(['Antarctica']) } },
      section_9: {
        fields: {
          'section_9.min_independent_sources': field(3, 'confirmed by AM'),
          'section_9.region_specific_tier1_sources': field('Reuters', 'confirmed by AM'),
        },
      },
      section_10: { fields: { 'section_10.political_alignment': field('none', 'DEFAULT_APPLIED') } },
      section_15: { fields: { 'section_15.red_lines': field('Never see master lens.') } },
      section_17: { fields: { 'section_17.competitors': field(['Rival Co'], 'INFERRED_NEEDS_VALIDATION') } },
    },
  } as unknown as EditorialGuidelinePayload
}

/** A product draft as the product prompt returns it. */
function productDraft(): EditorialGuidelinePayload {
  const sections: Record<string, { fields: Record<string, unknown> }> = {}
  for (const section of PRODUCT_RULES_SECTION_SPEC) {
    const fields: Record<string, unknown> = {}
    for (const f of section.fields) {
      const value = f.control === 'multi_string_list' || f.control === 'fact_list' ? [] : ''
      fields[f.key] = { value, marker: f.defaultMarker ?? 'NEEDS_INTERVIEW' }
    }
    sections[section.id] = { fields }
  }
  sections.product_claims.fields['product_claims.supported_claims'] = field(['Hand-poured soy wax'])
  sections.product_offers.fields['product_offers.known_offers'] = field(['10% off with code GLOW until 1 Dec'])
  sections.product_words.fields['product_words.words_to_avoid'] = field(['cheap', 'miracle'])
  return { schema_version: 1, question_set: null, transcript_draft: null, last_extraction_at: null, sections } as unknown as EditorialGuidelinePayload
}

const allKeys = (spec: ReadonlyArray<SectionDescriptor>) => spec.flatMap((s) => s.fields.map((f) => f.key))

describe('ENG-2209 · the signal', () => {
  it('only a brand made in chat is a product brand', () => {
    expect(isProductBrandOrigin('chat')).toBe(true)
    for (const origin of ['mission_control', null, undefined, '', 'CHAT']) {
      expect(isProductBrandOrigin(origin)).toBe(false)
    }
  })

  it('an untagged payload keeps the newsroom list (or the one the caller passed)', () => {
    expect(rulesSpecForPayload(newsroomPayload())).toBe(EDITORIAL_GUIDELINE_SECTION_SPEC)
    const custom: SectionDescriptor[] = []
    expect(rulesSpecForPayload(newsroomPayload(), custom)).toBe(custom)
    expect(rulesSpecForPayload(null)).toBe(EDITORIAL_GUIDELINE_SECTION_SPEC)
    expect(rulesSpecForPayload(asProductRulesPayload(productDraft()), custom)).toBe(PRODUCT_RULES_SECTION_SPEC)
  })
})

describe('ENG-2209 · the product rules', () => {
  it('carry the product sections and none of the newsroom-only fields', () => {
    const keys = allKeys(PRODUCT_RULES_SECTION_SPEC)
    for (const key of [
      'product_claims.rule',
      'product_claims.supported_claims',
      'product_offers.rule',
      'product_offers.known_offers',
      'product_competitors.rule',
      'product_words.words_to_avoid',
      'section_15.things_we_always_do',
    ]) {
      expect(keys).toContain(key)
    }
    for (const key of NEWS_ONLY_KEYS) expect(keys).not.toContain(key)
  })

  it('use no newsroom wording in their titles, labels or help', () => {
    const text = PRODUCT_RULES_SECTION_SPEC.filter((s) => s.id !== 'section_20')
      .flatMap((s) => [s.title, ...s.fields.flatMap((f) => [f.label, f.helperText ?? ''])])
      .join(' ')
      .toLowerCase()
    for (const word of ['lens', 'newsroom', 'editorial', 'beat', 'publication', 'story', 'source', 'political']) {
      expect(text).not.toContain(word)
    }
  })

  it('have unique field keys, each prefixed by its section id', () => {
    const keys = allKeys(PRODUCT_RULES_SECTION_SPEC)
    expect(new Set(keys).size).toBe(keys.length)
    for (const section of PRODUCT_RULES_SECTION_SPEC) {
      for (const f of section.fields) expect(f.key.startsWith(`${section.id}.`)).toBe(true)
    }
  })

  it('a rebuilt product rulebook renders the product rules and never the newsroom ones', () => {
    // Merged onto a stored newsroom rulebook, as a rebuild of an existing chat brand is.
    const rebuilt = asProductRulesPayload({
      ...newsroomPayload(),
      sections: { ...newsroomPayload().sections, ...applyProductRuleDefaults(productDraft()).sections },
    })
    const md = renderGuidelineMarkdown(rebuilt)

    expect(md).toContain('## §1 Claims about the product')
    expect(md).toContain(PRODUCT_CLAIMS_RULE)
    expect(md).toContain('Hand-poured soy wax')
    expect(md).toContain('## §2 Prices, offers and discounts')
    expect(md).toContain(PRODUCT_OFFERS_RULE)
    expect(md).toContain('10% off with code GLOW until 1 Dec')
    expect(md).toContain(PRODUCT_COMPETITOR_RULE)
    expect(md).toContain('## §5 Words to avoid')
    expect(md).toContain('miracle')
    for (const gone of ['Minimum independent sources', 'Political alignment', 'Ignore regions', 'Sourcing', 'Tier-1', 'Antarctica', 'memory bootstrap', 'Banned beats']) {
      expect(md).not.toContain(gone)
    }

    // The writer's copy: every product rule, never the unconfirmed company facts.
    const generation = renderGuidelineGenerationMarkdown(rebuilt)
    expect(generation).toContain(PRODUCT_CLAIMS_RULE)
    expect(generation).toContain('miracle')
    // Unconfirmed claims are for the person checking the rules, not the writer.
    expect(generation).not.toContain('Hand-poured soy wax')
    expect(generation).not.toContain('Minimum independent sources')
    expect(PRODUCT_RULES_GENERATION_VIEW_FIELD_KEYS.some((k) => k.startsWith('section_20.'))).toBe(false)
  })

  it('a rebuild removes §4, §9 and §10, so no confirmed source minimum survives in the payload', () => {
    const before = newsroomPayload()
    expect(confirmedSourceMinimumFromPayload(before)).toBe(3)

    const rebuilt = asProductRulesPayload(before)
    expect(rebuilt.rules_template).toBe('product')
    expect(Object.keys(rebuilt.sections).sort()).toEqual(['section_15', 'section_17', 'section_3'])
    expect(confirmedSourceMinimumFromPayload(rebuilt)).toBeNull()
  })

  it('the three default rules are written in whatever the model returned', () => {
    const draft = productDraft()
    draft.sections.product_claims.fields['product_claims.rule'] = field('Say it cures colds.')
    delete (draft.sections.product_offers.fields as Record<string, unknown>)['product_offers.rule']

    const out = applyProductRuleDefaults(draft)
    expect(out.sections.product_claims.fields['product_claims.rule']).toEqual({ value: PRODUCT_CLAIMS_RULE, marker: 'DEFAULT_APPLIED' })
    expect(out.sections.product_offers.fields['product_offers.rule']).toEqual({ value: PRODUCT_OFFERS_RULE, marker: 'DEFAULT_APPLIED' })
    expect(out.sections.product_claims.fields['product_claims.supported_claims']).toEqual(field(['Hand-poured soy wax']))
    expect(validateGuidelinePayload(out, PRODUCT_RULES_SECTION_SPEC).valid).toBe(true)
  })

  it('research refreshes write no newsroom research into product rules', () => {
    const product = asProductRulesPayload(productDraft())
    const context = mergeEditorialContextIntoGuideline(
      product,
      { tierOneSources: [{ outlet: 'Reuters' }], reviewNamedEntities: ['Founder'], reviewKeywords: ['recall'] } as never,
    )
    expect(context.wroteFields).toEqual([])
    expect(context.payload).toBe(product)

    // Competitor names still land; how competitors publish does not — and alone it writes nothing.
    const deep = mergeDeepResearchIntoGuideline(product, { competitors: ['Rival Co'], competitorPatterns: ['Two posts a week'] } as never)
    expect(deep.wroteFields).toEqual(['section_17.competitors'])
    expect(deep.payload.sections.section_17.fields['section_17.competitor_patterns']).toBeUndefined()
    expect(mergeDeepResearchIntoGuideline(product, { competitors: [], competitorPatterns: ['x'] } as never).wroteFields).toEqual([])

    // Newsroom rules are unchanged.
    const news = mergeDeepResearchIntoGuideline(newsroomPayload(), { competitors: [], competitorPatterns: ['x'] } as never)
    expect(news.wroteFields).toEqual(['section_17.competitor_patterns'])
    expect(mergeEditorialContextIntoGuideline(newsroomPayload(), { tierOneSources: [], reviewNamedEntities: ['A'], reviewKeywords: [] } as never).wroteFields)
      .toEqual(['section_14.review_named_entities'])
  })

  it('a rebuild strips competitor patterns', () => {
    const payload = newsroomPayload()
    payload.sections.section_17.fields['section_17.competitor_patterns'] = field(['Two posts a week'], 'confirmed by AM')
    const rebuilt = asProductRulesPayload(payload)
    expect(Object.keys(rebuilt.sections.section_17.fields)).toEqual(['section_17.competitors'])
    expect(isDroppedFromProductRules('section_17.competitor_patterns')).toBe(true)
    expect(isDroppedFromProductRules('section_9.region_specific_tier1_sources')).toBe(true)
    expect(isDroppedFromProductRules('section_17.competitors')).toBe(false)
  })

  it('the writer gets the fixed rules and words to avoid, and claims or offers only once confirmed', () => {
    const inferred = asProductRulesPayload(applyProductRuleDefaults(productDraft()))
    const forWriter = renderGuidelineGenerationMarkdown(inferred)
    expect(forWriter).toContain(PRODUCT_CLAIMS_RULE)
    expect(forWriter).toContain(PRODUCT_OFFERS_RULE)
    expect(forWriter).toContain(PRODUCT_COMPETITOR_RULE)
    expect(forWriter).toContain('miracle')
    expect(forWriter).not.toContain('Hand-poured soy wax')
    expect(forWriter).not.toContain('GLOW')
    // The person reading the rules still sees them, to check them.
    expect(renderGuidelineMarkdown(inferred)).toContain('Hand-poured soy wax')

    const confirmed = asProductRulesPayload(productDraft())
    confirmed.sections.product_claims.fields['product_claims.supported_claims'] = field(['Hand-poured soy wax'], 'confirmed by AM')
    confirmed.sections.product_offers.fields['product_offers.known_offers'] = field(['10% off with code GLOW'], 'confirmed by interview')
    const confirmedView = renderGuidelineGenerationMarkdown(confirmed)
    expect(confirmedView).toContain('Hand-poured soy wax')
    expect(confirmedView).toContain('GLOW')

    // Newsroom payloads pass through untouched.
    expect(productRulesForWriter(newsroomPayload())).toEqual(newsroomPayload())
  })

  it('the approve dialog counts a product rulebook against its own fields', () => {
    const payload = asProductRulesPayload(applyProductRuleDefaults(productDraft()))
    const summary = summarizeGuidelineMarkers(payload, rulesSpecForPayload(payload))
    expect(summary.total).toBe(allKeys(PRODUCT_RULES_SECTION_SPEC).length)
    expect(summary.defaultApplied).toBe(3)
    // The default (no list passed) reads the payload's own list too.
    expect(summarizeGuidelineMarkers(payload)).toEqual(summary)
    expect(summarizeGuidelineMarkers(newsroomPayload()).total).toBe(allKeys(EDITORIAL_GUIDELINE_SECTION_SPEC).length)
  })

  it('switching to product rules keeps confirmed §3 and §15 values, and nothing unconfirmed', () => {
    const stored = newsroomPayload()
    stored.sections.section_3.fields['section_3.banned_beats'] = field(['Politics'], 'confirmed by AM')
    stored.sections.section_15.fields['section_15.things_we_always_do'] = field('Mention free returns.', 'confirmed by interview')
    const { payload, carriedFields } = carryConfirmedSharedFields(stored, productDraft())
    expect(carriedFields.sort()).toEqual(['section_15.things_we_always_do', 'section_3.banned_beats'])
    expect(payload.sections.section_3.fields['section_3.banned_beats']).toEqual(field(['Politics'], 'confirmed by AM'))
    // The unconfirmed newsroom red line is not carried.
    expect(payload.sections.section_15.fields['section_15.red_lines']).toEqual({ value: '', marker: 'NEEDS_INTERVIEW' })
    // Rules already on the product template are not carried over a fresh draft.
    expect(carryConfirmedSharedFields(asProductRulesPayload(stored), productDraft()).carriedFields).toEqual([])
  })

  it('the product prompt asks for no newsroom rule and states the three defaults', () => {
    expect(PRODUCT_RULES_SEEDER_PROMPT).toContain(PRODUCT_CLAIMS_RULE)
    expect(PRODUCT_RULES_SEEDER_PROMPT).toContain(PRODUCT_OFFERS_RULE)
    expect(PRODUCT_RULES_SEEDER_PROMPT).toContain(PRODUCT_COMPETITOR_RULE)
    expect(PRODUCT_RULES_SEEDER_PROMPT).not.toMatch(/Minimum independent sources|DEFAULT MINIMUM/)
    // It shares the seeder's JSON contract.
    expect(PRODUCT_RULES_SEEDER_PROMPT).toContain('OUTPUT_OVERRIDE — RUNTIME CONTRACT')
  })
})

describe('ENG-2209 · newsroom rules are unchanged', () => {
  it('render byte-identically with and without the default list', () => {
    const payload = newsroomPayload()
    expect(renderGuidelineMarkdown(payload)).toBe(renderGuidelineMarkdown(payload, EDITORIAL_GUIDELINE_SECTION_SPEC))
    expect(renderGuidelineGenerationMarkdown(payload)).toBe(
      renderGuidelineGenerationMarkdown(payload, EDITORIAL_GUIDELINE_SECTION_SPEC),
    )
    const md = renderGuidelineMarkdown(payload)
    expect(md).toContain('Minimum independent sources per story')
    expect(md).toContain('Political alignment')
  })

  it('the generation view of the newsroom spec is still exactly its own key list', () => {
    expect(allKeys(buildGenerationViewSpec(EDITORIAL_GUIDELINE_SECTION_SPEC))).toEqual(
      allKeys(EDITORIAL_GUIDELINE_SECTION_SPEC).filter((k) => GENERATION_VIEW_FIELD_KEYS.includes(k)),
    )
  })
})

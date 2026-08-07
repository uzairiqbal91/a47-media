/**
 * The editorial guideline's GENERATION VIEW (U16 · ENG-258 · R46, KD19, KTD19).
 *
 * The chat agent's brand document is the only generation surface the guideline reaches, via the
 * approval-time snapshot. Rendering ALL ~117 fields there put §6 voice/style entries (e.g.
 * `max_sentence_length`, default 30) into the same system prompt as the lens constraints block
 * (house default 20 words) — two contradictory instructions about one dimension of voice. Voice
 * guidance must reach the agent through the LENS only; what the guideline legitimately contributes
 * to generation is its twelve asserted business rules.
 *
 * This module is the ONE source of truth for which fields those are. The approve path renders a
 * second snapshot (`rendered_generation_markdown`) from this list, and
 * `loadApprovedEditorialGuideline` prefers that snapshot. The schema, the editor, the research
 * panel, and stored payloads are all untouched — this is a render-for-generation change, not a
 * schema reduction (that follow-up is deferred until rejection-harvesting exists; see the v2 plan).
 *
 * Every key below is verified against `EDITORIAL_GUIDELINE_SECTION_SPEC` by
 * `__tests__/lib/clients/editorial-guideline-generation-view.test.ts`, which also pins the list
 * against an independent copy so a deleted or added key turns a test red.
 */
import type { SectionDescriptor } from './editorial-guideline-schema'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from './editorial-guideline-schema'
import { renderGuidelineMarkdown } from './editorial-guideline-markdown-renderer'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'

/**
 * The twelve asserted business rules (the v1 R1 twelve). Grouped by section:
 * §3 beats, §4 geography, §9 sourcing, §10 guardrails, §14 review, §15 red lines, §17 competitors.
 *
 * Deliberately EXCLUDED: everything in §6 (voice operational constraints — the lens owns voice),
 * §2 (lens audit trail), §5/§7/§8 (format/cadence/breaking ops), §11/§16 (visual), §12
 * (translation), §13 (NEEDS_TECH), §18/§19 (research), and the appendices.
 */
export const GENERATION_VIEW_FIELD_KEYS: ReadonlyArray<string> = [
  'section_3.banned_beats',
  'section_4.ignore_regions',
  'section_9.min_independent_sources',
  'section_9.anonymous_source_policy',
  'section_9.correction_policy',
  'section_10.sponsor_sensitive_topics',
  'section_10.political_alignment',
  'section_10.coi_disclosures',
  'section_14.review_named_entities',
  'section_14.review_keywords',
  'section_15.red_lines',
  'section_17.competitors',
]

/**
 * Filter a section spec down to the generation-view fields. Sections left with zero fields are
 * dropped entirely (the renderer would skip their headings anyway, but an empty descriptor is
 * noise). Derives from the spec rather than hand-copying section definitions, so a label or
 * control change in the schema flows through automatically.
 */
export function buildGenerationViewSpec(
  sections: ReadonlyArray<SectionDescriptor> = EDITORIAL_GUIDELINE_SECTION_SPEC,
): SectionDescriptor[] {
  const keep = new Set<string>(GENERATION_VIEW_FIELD_KEYS)
  const out: SectionDescriptor[] = []
  for (const section of sections) {
    const fields = section.fields.filter((f) => keep.has(f.key))
    if (fields.length === 0) continue
    out.push({ ...section, fields })
  }
  return out
}

/**
 * Render the generation view for a payload — the exact string the approve path persists to
 * `rendered_generation_markdown`. Same renderer, filtered spec: the twelve fields keep the byte
 * formatting the full render gives them, so a diff between the two documents is purely subtractive.
 */
export function renderGuidelineGenerationMarkdown(
  payload: EditorialGuidelinePayload,
  sections: ReadonlyArray<SectionDescriptor> = EDITORIAL_GUIDELINE_SECTION_SPEC,
): string {
  return renderGuidelineMarkdown(payload, buildGenerationViewSpec(sections))
}

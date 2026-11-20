/**
 * The editorial guideline's GENERATION VIEW (U16 · ENG-258 · R46, KD19, KTD19).
 *
 * The chat agent's brand document is the only generation surface the guideline reaches AS PROSE,
 * via the approval-time snapshot. Rendering ALL ~117 fields there put §6 voice/style entries (e.g.
 * `max_sentence_length`, default 30) into the same system prompt as the lens constraints block
 * (house default 20 words) — two contradictory instructions about one dimension of voice. Voice
 * guidance must reach the agent through the LENS only; what the guideline legitimately contributes
 * to generation is its asserted business rules.
 *
 * This module is the ONE source of truth for which fields those are. The approve path renders a
 * second snapshot (`rendered_generation_markdown`) from this list, and
 * `loadApprovedEditorialGuideline` prefers that snapshot.
 *
 * THIS LIST IS NOW THE WHOLE SPEC (ENG-241, revised 2026-08-10)
 * -------------------------------------------------------------
 * ENG-241 deleted every guideline field nothing reads. Andre then tightened the rule: a field
 * survives only if the AGENT reads it. So the spec and this list carry the same keys, and
 * `buildGenerationViewSpec` currently filters nothing.
 *
 * Keeping the filter anyway is deliberate. It is the only thing that could hold back a field that
 * must not reach the agent — §6's `max_sentence_length` was exactly that, contradicting the lens
 * constraints block inside one prompt. The mechanism stays; the schema test pins the two lists
 * equal so an exception has to be written on purpose.
 *
 * Every key below is verified against `EDITORIAL_GUIDELINE_SECTION_SPEC` by
 * `__tests__/lib/clients/editorial-guideline-generation-view.test.ts`, which also pins the list
 * against an independent copy so a deleted or added key turns a test red.
 */
import type { SectionDescriptor } from './editorial-guideline-schema'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from './editorial-guideline-schema'
import { renderGuidelineMarkdown } from './editorial-guideline-markdown-renderer'
import {
  PRODUCT_RULES_GENERATION_VIEW_FIELD_KEYS,
  productRulesForWriter,
  rulesSpecForPayload,
} from './product-brand-rules'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'

/**
 * Every field the guideline contributes to the writer agent's context. Grouped by section:
 * §3 beats, §4 geography, §9 sourcing, §10 guardrails, §14 review, §15 standing guidance (ALL
 * four fields), §17 competitors.
 *
 * As of 2026-08-10 this is the WHOLE spec — a guideline field survives only if the agent reads it,
 * so `editorial-guideline-schema.test.ts` pins this list equal to `EDITORIAL_GUIDELINE_SECTION_SPEC`.
 * The list stays separate from the spec (rather than derived) so that a future field which must NOT
 * reach the agent is still expressible; it just can never happen by accident.
 *
 * Nothing is excluded any more. Every section ENG-258 held back here (§2, §5, §6, §7, §8, §11,
 * §12, §13, §16, §18, §19, appendices) was deleted outright by ENG-241 — the exclusion list and
 * the deletion list agreed, which is what made the cut safe.
 *
 * §15 is the one that came BACK. It was cut to `red_lines` alone, then restored in full when a
 * smoke test found `things_we_always_do` carrying real production standards (Daman Markets'
 * citation format, Myco's FAQ close, A47's source allowlist) that had never reached the writer.
 * It is operations, not voice, so it cannot contradict the lens — see §15's comment in the schema.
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
  'section_15.things_we_always_do',
  'section_15.things_we_never_do',
  'section_15.recurring_operational_rules',
  'section_15.red_lines',
  'section_17.competitors',
  // ─── §18 (company facts) is DELIBERATELY ABSENT, and this note is the exception KTD8 forces ───
  //
  // Adding `section_20.*` here would look like completing the list. It would put every researched
  // claim about the client — products, people, history, milestones — into the writer's prompt the
  // moment research finished, confirmed or not. This view is MARKER-BLIND: it renders what a field
  // holds and cannot tell a human-confirmed fact from an unverified one.
  //
  // Facts reach prompts through `resolveConfirmedFacts` instead, which filters on each fact's own
  // marker and wraps the text in the untrusted-content delimiters. KD8: a wrong fact about a client
  // is worse than a missing one.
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
  // ENG-2209: the product rules' writer fields too. None of them is a newsroom key the newsroom list
  // holds back (§17 patterns, §20 facts), so a newsroom spec filters exactly as before.
  const keep = new Set<string>([...GENERATION_VIEW_FIELD_KEYS, ...PRODUCT_RULES_GENERATION_VIEW_FIELD_KEYS])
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
 * `rendered_generation_markdown`. Same renderer, filtered spec: the kept fields keep the byte
 * formatting the full render gives them, so a diff between the two documents is purely subtractive.
 */
export function renderGuidelineGenerationMarkdown(
  payload: EditorialGuidelinePayload,
  sections: ReadonlyArray<SectionDescriptor> = rulesSpecForPayload(payload),
): string {
  // ENG-2209: product rules hold back an unconfirmed claims or offers list. Newsroom payloads are
  // returned unchanged.
  return renderGuidelineMarkdown(productRulesForWriter(payload), buildGenerationViewSpec(sections))
}

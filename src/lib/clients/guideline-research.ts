import {
  isConfirmedMarker,
  type EditorialGuidelinePayload,
  type EditorialGuidelineSectionValue,
  type StatusMarker,
} from './editorial-guideline-types'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import type { WebsiteBrandSignal } from '@/lib/ingest/website'
// Type-only — no runtime coupling to the engine's AI/search deps.
import type { BrandResearchFindings } from './brand-research-engine'
import type { EditorialContextFindings } from './editorial-context-engine'
import { isProductRulesPayload } from './product-brand-rules'

/**
 * Brand research → the guideline's §17.competitors, and the seeder's prompt.
 *
 * ─── ENG-241 shrank this to almost nothing, and that is the correct outcome ───
 *
 * This module used to write §16–§19: the vision pass's palette, typography, composition,
 * photography style, mood and subjects into §16, plus differentiation, category conventions,
 * audience, platform mix and source provenance. Every one of those fields was deleted, because
 * nothing read them.
 *
 * §16 looked wired, but its only reader was an unused prototype that has since been removed.
 * The visual identity that generation actually uses has always come from
 * `brand_kits.visual_identity`: written by `store-visual-identity.ts`, read by
 * `client-image-branding.ts` and `brand-brief.ts`. §16 was a duplicate in a document only an
 * unwired module consulted, and the brand kit is where visual references belong.
 *
 * So nothing about the client's visual identity is lost here. What is lost is the second copy.
 *
 * ─── The research still reaches the model ───
 *
 * `researchPromptBlock` puts the whole scrape — palette, tone, sources — into the seeder's PROMPT,
 * so the editorial sections are written by a model that has seen the brand. That was always the
 * more valuable half; a voice section written in ignorance of a brand's actual tone is worse than
 * useless.
 *
 * ─── Every seeded field is marked ───
 *
 * `INFERRED_NEEDS_VALIDATION` on competitors — a human must confirm it. `transitionMarkerOnEdit()`
 * flips a field to `confirmed by AM` the instant an operator touches it. That is the whole "every
 * AI-guessed field is marked and confirmable" requirement, and it needed no new machinery.
 */

export interface BrandResearch {
  visualIdentity?: VisualIdentity | null
  website?: WebsiteBrandSignal | null
  /**
   * Every account, channel and URL this research was drawn from — the ONLY provenance with a
   * reader (`researchPromptBlock`). `assetCount` and `ingestedAt` used to sit here for §19; ENG-241
   * deleted that section and they were removed with it rather than left as unread payload.
   */
  sources?: string[]
}

/**
 * A comma-joined list, or '' — for a value the TYPE says is an array and the ROW may not have.
 *
 * Returns '' for undefined, null, a non-array, and an empty array alike: all four mean "nothing to
 * say about this", and the caller's `? :` drops the line either way.
 */
function list(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value.filter((entry) => typeof entry === 'string' && entry.trim()).join(', ')
}

/** Human-readable research context for the seeder's prompt. UNTRUSTED — the caller wraps it. */
export function researchPromptBlock(research: BrandResearch): string {
  const parts: string[] = []

  // ⚠ Every array below is read through `list()`, NOT as `x.length`.
  //
  // Both of these objects originate as jsonb columns. The types say the arrays are always present;
  // the rows disagree. Measured on prod 2026-09-01: 4 of 14 stored visual identities have neither
  // `palette` nor `subjects`, and each one threw "Cannot read properties of undefined (reading
  // 'length')" from here. That throw propagated to the guideline workflow's catch, which writes the
  // message to `guideline_regen_runs.failure_reason`, which the onboarding board renders verbatim —
  // so a client sat stuck at the rules step looking at a JavaScript error.
  //
  // `build-brand-research.ts` now parses the blob through its schema, which fixes the live path.
  // This stays defensive anyway: this function is pure and exported, and the next caller will not
  // know that the object it was handed had to be parsed first.
  if (research.website) {
    const w = research.website
    parts.push(
      `WEBSITE (${w.url})`,
      w.title ? `  Name: ${w.title}` : '',
      w.description ? `  Description: ${w.description}` : '',
      list(w.colors) ? `  Declared colours: ${list(w.colors)}` : '',
      list(w.fonts) ? `  Declared typefaces: ${list(w.fonts)}` : '',
    )
  }

  if (research.visualIdentity) {
    const v = research.visualIdentity
    parts.push(
      'VISUAL IDENTITY (from the brand’s own posts)',
      list(v.palette) ? `  Palette: ${list(v.palette)}` : '',
      v.typography ? `  Typography: ${v.typography}` : '',
      v.composition ? `  Composition: ${v.composition}` : '',
      v.photography_style ? `  Photography: ${v.photography_style}` : '',
      v.mood ? `  Mood: ${v.mood}` : '',
      list(v.subjects) ? `  Recurring subjects: ${list(v.subjects)}` : '',
    )
  }

  if (research.sources?.length) {
    parts.push(`SOURCES: ${research.sources.join(', ')}`)
  }

  return parts.filter(Boolean).join('\n')
}

/**
 * Overlay the research-owned section onto a seeded payload.
 *
 * Runs AFTER the model and BEFORE validation, so the validator sees a complete payload.
 *
 * ENG-241: this used to write §16 as well — palette, typography, composition, photography style,
 * mood, recurring subjects, all from the vision pass. §16 was deleted because nothing read it.
 * The visual identity itself is NOT lost and never lived here in the first place: the ingest
 * writes `brand_kits.visual_identity` (`store-visual-identity.ts`), which is what
 * `client-image-branding.ts` and `brand-brief.ts` actually generate from. §16 was a second copy
 * in a document that only an unwired module consulted.
 *
 * So the vision output still reaches the seeder's PROMPT through `researchPromptBlock` above, and
 * still reaches generation through the brand kit. It just no longer gets duplicated into a
 * guideline field for nobody.
 *
 * What remains is normalising §17.competitors to "confirm me" whatever the model emitted — which
 * is why this takes no `research` argument any more. The seeder still gates the call on research
 * having run, deliberately unchanged: making it unconditional would re-mark competitors on
 * research-less seeds too, and that is a behaviour change this ticket has no business making.
 */
export function applyResearchSections(
  payload: EditorialGuidelinePayload,
): EditorialGuidelinePayload {
  const sections: Record<string, EditorialGuidelineSectionValue> = {
    ...payload.sections,

    // §17 is NOT seeded from ingestion — nothing we scrape tells us who a brand's competitors
    // are. The agent's own research fills this later; until then it is empty and flagged as
    // needing a human, which is honest. Inventing it from a vision call would be the single most
    // plausible-looking lie in this document.
    section_17: {
      fields: {
        'section_17.competitors': needsValidation(existingList(payload, 'section_17.competitors')),
        // ENG-421 U11 (R17a). Normalised alongside its sibling for the same reason: nothing we
        // scrape tells us how a client's competitors publish, so at seed time it is empty and
        // flagged, and the deep-research Refresh is the only thing that fills it.
        'section_17.competitor_patterns': needsValidation(
          existingList(payload, 'section_17.competitor_patterns'),
        ),
      },
    },
  }

  return { ...payload, sections }
}

/**
 * Merge a DEEP-RESEARCH pass (O5) into an EXISTING guideline's §17.competitors.
 *
 * Unlike `applyResearchSections` (which OVERWRITES the research-owned sections at seed time, when
 * nothing is confirmed yet), this runs against a live guideline a human may already have
 * corrected. So it DIFFS ON THE STATUS MARKER: a field a human has confirmed (`confirmed by AM` /
 * `confirmed by interview`) is NEVER overwritten — the research can only fill or refresh
 * INFERRED / default / empty fields. What it writes lands as `INFERRED_NEEDS_VALIDATION`, so it
 * reads as "research — confirm me", not fact.
 *
 * Empty findings never blank a field: a field is only touched when the research has something for
 * it. This is safe to run repeatedly.
 *
 * ENG-241 narrowed this from five findings to one: differentiation, category conventions,
 * audience and platform mix lost their fields, because the HOUSE LENS already owns all four and is
 * written from the client's own words rather than inferred from search results about them. The
 * ENGINE was then narrowed to match (Andre, 2026-08-10) — it no longer produces them at all, so
 * there is nothing left to discard and the `reportHomelessFindings` warning that stood watch here
 * is gone with them.
 *
 * THE RETURN CARRIES `wroteFields`, AND THE CALLER MUST BRANCH ON IT
 * ------------------------------------------------------------------
 * Before ENG-241 this function had an UNCONDITIONAL write: §19 provenance was stamped on every run
 * that had sources, which is every successful run. So "the merge returned" and "the payload
 * changed" were the same statement, and the route could bump `version` on the strength of a
 * successful CAS alone. Narrowing to one finding broke that equivalence and nothing noticed: both
 * remaining guards can decline (`findings.competitors.length` is 0 on a sweep that found none, and
 * `isConfirmed` is TRUE for every workspace whose operator has already reviewed §17 once — the
 * normal steady state). The merge then returns content identical to its input, the CAS still
 * succeeds, `version` still increments past `version_at_approval`, and the guideline lights the
 * "Recent changes are awaiting approval" banner over a zero-byte diff. A human
 * then re-approves nothing, which is exactly the false "completed" this route's own comment says
 * it exists to prevent.
 *
 * So the write set is returned explicitly rather than inferred. An empty `wroteFields` means the
 * caller must not touch the row at all.
 */

export interface DeepResearchMergeResult {
  payload: EditorialGuidelinePayload
  /** Field keys this merge actually wrote. Empty = the payload is unchanged; do not persist it. */
  wroteFields: string[]
}

export function mergeDeepResearchIntoGuideline(
  payload: EditorialGuidelinePayload,
  findings: BrandResearchFindings,
): DeepResearchMergeResult {
  const sections: Record<string, EditorialGuidelineSectionValue> = { ...payload.sections }
  const wroteFields: string[] = []

  const currentMarker = (key: string): StatusMarker | undefined =>
    sections[sectionOf(key)]?.fields?.[key]?.marker as StatusMarker | undefined

  const isConfirmed = (key: string): boolean => {
    const m = currentMarker(key)
    return isConfirmedMarker(m)
  }

  const setField = (key: string, value: unknown, marker: StatusMarker) => {
    if (isConfirmed(key)) return // never clobber a human-confirmed field
    const sec = sectionOf(key)
    const existingFields = sections[sec]?.fields ?? {}
    sections[sec] = { fields: { ...existingFields, [key]: { value, marker } } }
    wroteFields.push(key)
  }

  // §17 — competitors need a human's eye (NEEDS_VALIDATION).
  if (findings.competitors.length)
    setField('section_17.competitors', findings.competitors, 'INFERRED_NEEDS_VALIDATION')
  // ENG-421 U11 (R17a) — how those competitors publish. Same section, same marker, same rule: a
  // human-confirmed list is never clobbered, and an empty sweep never blanks one.
  // ENG-2209: product rules have no competitor-patterns field, so nothing is written (and, when
  // that is all there was, `wroteFields` stays empty and the row is not touched).
  if (findings.competitorPatterns.length && !isProductRulesPayload(payload))
    setField('section_17.competitor_patterns', findings.competitorPatterns, 'INFERRED_NEEDS_VALIDATION')

  return { payload: { ...payload, sections }, wroteFields }
}

// ─── field builders ───

/**
 * A human must confirm this one.
 *
 * Competitors is where a confidently-wrong brand kit does the most damage: it reads as research
 * and it steers everything downstream. `INFERRED` invites a skim; `INFERRED_NEEDS_VALIDATION`
 * does not.
 */
function needsValidation(value: unknown) {
  return { value, marker: 'INFERRED_NEEDS_VALIDATION' as const }
}

/**
 * Keep whatever the seeder's model managed to say, rather than blanking it.
 *
 * A non-array value is the one case that must not pass silently. `multi_string_list` fields are
 * validated as arrays, so a model that answered `competitors: "Gulf News, The National"` would be
 * caught and reported as a type mismatch on the research-LESS path — but this overlay runs BEFORE
 * the validator, so coercing it to `[]` here deletes the model's answer and hands the validator a
 * well-formed empty list to approve. The two paths would then disagree about the same payload, and
 * the silent one is the default for seeded clients. Coerce (the field must be an array downstream)
 * but say so, so the loss is greppable instead of invisible.
 */
function existingList(payload: EditorialGuidelinePayload, key: string): string[] {
  const value = payload.sections?.[sectionOf(key)]?.fields?.[key]?.value
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string')
  if (value !== null && value !== undefined && value !== '') {
    console.warn(
      '[guideline-research] seeder returned a non-list value for a list field — dropping it',
      { key, valueType: typeof value },
    )
  }
  return []
}

function sectionOf(fieldKey: string): string {
  return fieldKey.split('.')[0]
}

/**
 * ENG-421 U3 / KTD5 — carry a human's confirmed research across a FULL regeneration.
 *
 * A lens save regenerates the whole guideline from the lens that was just saved (R14/KD4), so the
 * voice prose is rewritten from scratch and hand-edits to it do not survive — that is the decision,
 * and it is what keeps voice and rules from drifting apart.
 *
 * Research findings are different. `brand_research_runs` stores sources and cost, NOT findings, so
 * a competitor list an operator spent a paid deep-research pass producing and then read, corrected
 * and confirmed exists in exactly one place: the previous guideline version. Regenerating over it
 * destroys it with nothing to restore it from.
 *
 * So the carry is a MARKER DIFF against the previous version, using the same confirmed-marker rule
 * `mergeDeepResearchIntoGuideline` already uses. Only fields a human actually confirmed move; an
 * `INFERRED_NEEDS_VALIDATION` field is the model's guess and is replaced by the new model's guess,
 * as it should be.
 *
 * Scope is deliberately the two research-owned areas — competitors (§17) and company facts (§20).
 * Widening it to every confirmed field would quietly turn "a lens save regenerates the rulebook"
 * into "a lens save regenerates the parts nobody has looked at", which is a different product.
 */
export const CARRIED_RESEARCH_FIELDS = [
  'section_17.competitors',
  'section_17.competitor_patterns',
  'section_20.products',
  'section_20.key_people',
  'section_20.history',
  'section_20.milestones',
  // ENG-477 — the third sweep's fields. They MUST be carried for the same reason the six above are:
  // leg 1 of the Refresh rebuilds the rulebook from the lens BEFORE the research runs, so a field
  // missing from this list is silently blanked on every subsequent click, discarding a confirmation
  // an operator made by hand. A researched field that is not carried is a field that cannot be kept.
  'section_9.region_specific_tier1_sources',
  'section_14.review_named_entities',
  'section_14.review_keywords',
] as const

export interface ConfirmedResearchCarryResult {
  payload: EditorialGuidelinePayload
  /** Field keys carried across. Empty means the previous version had nothing confirmed. */
  carriedFields: string[]
}

export function carryConfirmedResearchFields(
  previous: EditorialGuidelinePayload | null | undefined,
  fresh: EditorialGuidelinePayload,
): ConfirmedResearchCarryResult {
  if (!previous) return { payload: fresh, carriedFields: [] }

  const sections: Record<string, EditorialGuidelineSectionValue> = { ...fresh.sections }
  const carriedFields: string[] = []

  for (const key of CARRIED_RESEARCH_FIELDS) {
    const section = sectionOf(key)
    const priorField = previous.sections?.[section]?.fields?.[key]
    if (!priorField || !isConfirmedMarker(priorField.marker)) continue
    const priorMarker = priorField.marker

    const existingFields = sections[section]?.fields ?? {}
    sections[section] = {
      ...sections[section],
      // The MARKER travels with the value. A confirmed fact that arrived carrying
      // `INFERRED_NEEDS_VALIDATION` would ask the operator to re-confirm work they already did,
      // every single time they edit the lens.
      fields: { ...existingFields, [key]: { value: priorField.value, marker: priorMarker } },
    }
    carriedFields.push(key)
  }

  return { payload: { ...fresh, sections }, carriedFields }
}


/**
 * ENG-477 — merge the editorial-context sweep into §9 and §14.
 *
 * Same discipline as {@link mergeDeepResearchIntoGuideline}, and deliberately the same shape: a
 * human-confirmed field is NEVER clobbered, an empty sweep NEVER blanks an existing value, and
 * everything written lands `INFERRED_NEEDS_VALIDATION` so it reaches no writer until someone says
 * otherwise. Andre chose exactly this rule for the button — *"only fill blanks and re-fill its own
 * guesses"* — which means it is safe to press twice.
 *
 * ─── §9 is free text, and that is why the outlets are rendered as a list ───
 *
 * `region_specific_tier1_sources` is a `free_text` control, so this writes a newline-separated list
 * of outlet names rather than an array. The schema's own helper text tells the operator to CUT what
 * does not belong before saving, and a plain list is the shape that invites cutting.
 *
 * The citation does not survive into the field — free text has nowhere to put it. It did its work
 * upstream: an outlet the engine could not cite never reached this function.
 */
export function mergeEditorialContextIntoGuideline(
  payload: EditorialGuidelinePayload,
  findings: EditorialContextFindings,
): DeepResearchMergeResult {
  // ENG-2209: this sweep is newsroom research (tier-1 outlets, review triggers for a beat). Product
  // rules take nothing from it; the brand-research route does not run it for a product brand.
  if (isProductRulesPayload(payload)) return { payload, wroteFields: [] }

  const sections: Record<string, EditorialGuidelineSectionValue> = { ...payload.sections }
  const wroteFields: string[] = []

  const isConfirmed = (key: string): boolean => {
    const marker = sections[sectionOf(key)]?.fields?.[key]?.marker as StatusMarker | undefined
    return isConfirmedMarker(marker)
  }

  const setField = (key: string, value: unknown) => {
    if (isConfirmed(key)) return
    const sec = sectionOf(key)
    const existingFields = sections[sec]?.fields ?? {}
    sections[sec] = {
      ...sections[sec],
      fields: { ...existingFields, [key]: { value, marker: 'INFERRED_NEEDS_VALIDATION' } },
    }
    wroteFields.push(key)
  }

  if (findings.tierOneSources.length) {
    setField(
      'section_9.region_specific_tier1_sources',
      findings.tierOneSources.map((s) => s.outlet).join('\n'),
    )
  }
  if (findings.reviewNamedEntities.length) {
    setField('section_14.review_named_entities', findings.reviewNamedEntities)
  }
  if (findings.reviewKeywords.length) {
    setField('section_14.review_keywords', findings.reviewKeywords)
  }

  return { payload: { ...payload, sections }, wroteFields }
}

import type {
  EditorialGuidelinePayload,
  EditorialGuidelineSectionValue,
  StatusMarker,
} from './editorial-guideline-types'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import type { WebsiteBrandSignal } from '@/lib/ingest/website'
// Type-only — no runtime coupling to the engine's AI/search deps.
import type { BrandResearchFindings, BrandResearchSource } from './brand-research-engine'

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
 * §16 is the one worth understanding, because it LOOKED wired. `resolveApprovedVisualSystem`
 * reads it and throws without it — but nothing calls that function, so the read was inside
 * unshipped code. The visual identity that generation actually uses has always come from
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

/** Human-readable research context for the seeder's prompt. UNTRUSTED — the caller wraps it. */
export function researchPromptBlock(research: BrandResearch): string {
  const parts: string[] = []

  if (research.website) {
    const w = research.website
    parts.push(
      `WEBSITE (${w.url})`,
      w.title ? `  Name: ${w.title}` : '',
      w.description ? `  Description: ${w.description}` : '',
      w.colors.length ? `  Declared colours: ${w.colors.join(', ')}` : '',
      w.fonts.length ? `  Declared typefaces: ${w.fonts.join(', ')}` : '',
    )
  }

  if (research.visualIdentity) {
    const v = research.visualIdentity
    parts.push(
      'VISUAL IDENTITY (from the brand’s own posts)',
      v.palette.length ? `  Palette: ${v.palette.join(', ')}` : '',
      v.typography ? `  Typography: ${v.typography}` : '',
      v.composition ? `  Composition: ${v.composition}` : '',
      v.photography_style ? `  Photography: ${v.photography_style}` : '',
      v.mood ? `  Mood: ${v.mood}` : '',
      v.subjects.length ? `  Recurring subjects: ${v.subjects.join(', ')}` : '',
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
 * audience and platform mix lost their fields. The set of dropped findings is a CONSTANT, so it
 * is stated here and in the panel copy rather than computed and threaded back; what is logged is
 * the dynamic part — whether this particular sweep actually paid for content that went nowhere.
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
 * "Edited since approval — re-approve to update the agent" banner over a zero-byte diff. A human
 * then re-approves nothing, which is exactly the false "completed" this route's own comment says
 * it exists to prevent.
 *
 * So the write set is returned explicitly rather than inferred. An empty `wroteFields` means the
 * caller must not touch the row at all.
 */
const CONFIRMED_MARKERS: ReadonlySet<StatusMarker> = new Set([
  'confirmed by AM',
  'confirmed by interview',
])

export interface DeepResearchMergeResult {
  payload: EditorialGuidelinePayload
  /** Field keys this merge actually wrote. Empty = the payload is unchanged; do not persist it. */
  wroteFields: string[]
}

export function mergeDeepResearchIntoGuideline(
  payload: EditorialGuidelinePayload,
  findings: BrandResearchFindings,
  sources: BrandResearchSource[],
): DeepResearchMergeResult {
  const sections: Record<string, EditorialGuidelineSectionValue> = { ...payload.sections }
  const wroteFields: string[] = []

  const currentMarker = (key: string): StatusMarker | undefined =>
    sections[sectionOf(key)]?.fields?.[key]?.marker as StatusMarker | undefined

  const isConfirmed = (key: string): boolean => {
    const m = currentMarker(key)
    return m !== undefined && CONFIRMED_MARKERS.has(m)
  }

  const setField = (key: string, value: unknown, marker: StatusMarker) => {
    if (isConfirmed(key)) return // never clobber a human-confirmed field
    const sec = sectionOf(key)
    const existingFields = sections[sec]?.fields ?? {}
    sections[sec] = { fields: { ...existingFields, [key]: { value, marker } } }
    wroteFields.push(key)
  }

  // §17 — competitors need a human's eye (NEEDS_VALIDATION). The only finding with a field left.
  if (findings.competitors.length)
    setField('section_17.competitors', findings.competitors, 'INFERRED_NEEDS_VALIDATION')

  reportHomelessFindings(findings, sources)

  return { payload: { ...payload, sections }, wroteFields }
}

/**
 * ENG-241: name what this sweep produced and then discarded.
 *
 * The engine still asks for — and pays for — differentiation, category conventions, audience and
 * platform mix. Their fields are gone. Writing them anyway would put keys in the payload that the
 * saver tags `unknown` and drops, so they are discarded here, deliberately and out loud: a sweep
 * that silently throws away four of its five findings is exactly the kind of "completed
 * successfully" this repo has been bitten by.
 *
 * This log is the standing evidence for the follow-up decision — either re-home these findings or
 * stop paying the model to produce them. That is also why `sources` is NOT counted as a discarded
 * finding even though §19 held it: every successful sweep returns sources, so including it made
 * this warning fire on essentially every run, which turns the one signal that is supposed to mean
 * "you paid for content that went nowhere" into a constant. A real loss then reads exactly like the
 * baseline. Sources are still an input to the run row (`brand_research_runs.sources`) and to the
 * seeder's prompt block, so losing §19 did not make them homeless — it made them non-guideline.
 */
function reportHomelessFindings(
  findings: BrandResearchFindings,
  sources: BrandResearchSource[],
): void {
  const homeless: string[] = []
  if (findings.differentiation) homeless.push('differentiation')
  if (findings.categoryConventions.length) homeless.push('categoryConventions')
  if (findings.primaryAudience) homeless.push('primaryAudience')
  if (findings.audienceSignals.length) homeless.push('audienceSignals')
  if (findings.platformMix.length) homeless.push('platformMix')
  if (!homeless.length) return
  console.warn(
    '[guideline-research] deep-research findings discarded — ENG-241 deleted their fields',
    { discarded: homeless, sourceCount: sources.length },
  )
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

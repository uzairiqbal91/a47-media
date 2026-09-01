import type {
  EditorialGuidelinePayload,
  EditorialGuidelineSectionValue,
} from './editorial-guideline-types'

/**
 * ENG-471 — a regeneration may ADD and REFRESH. It may never DELETE.
 *
 * ─── The bug this closes ───
 *
 * `regenerateEditorialGuideline` inserted the freshly drafted payload as the WHOLE document,
 * carrying forward only `CARRIED_RESEARCH_FIELDS`. Anything the draft did not cover was therefore
 * dropped — invisibly, because a shorter guideline still renders and still validates.
 *
 * That was harmless while every stored guideline matched the draft's shape. It stopped being
 * harmless when the generator was slimmed around 2026-08-09. Measured across every workspace on
 * 2026-08-31: guidelines built on or before that date carry ~122 fields across 23 sections; ones
 * built after carry 15-20 across 7-8. Today's draft returns ~23.
 *
 * So on any pre-08-09 guideline a regeneration deleted about a HUNDRED fields — §6's headline and
 * sentence/paragraph limits, §7 publishing windows, §11 image rules, §12 translation, §13 social,
 * §14 escalation contacts, §16 visual identity, the appendix SLAs. Seven live workspaces were on
 * that shape, and the product's own Refresh button runs this path as its first leg.
 *
 * ─── Two rules, and the reason each exists ───
 *
 * 1. NOTHING IS EVER REMOVED. A field the draft does not mention keeps its stored value. This
 *    applies to top-level payload keys too, not just `sections`: `question_set`, `slop_filter`,
 *    `transcript_draft` and `last_extraction_at` are all written by surfaces OTHER than the drafter,
 *    and a draft that omits them must not erase them. `slop_filter` in particular carries a
 *    workspace's anti-slop declaration.
 *
 * 2. AN EMPTY DRAFT VALUE NEVER OVERWRITES A FULL STORED ONE. `section_17.competitors` is the case
 *    that proves it: it holds names from a paid deep-research pass, and where a workspace has no
 *    stored brand research the drafter returns `[]`. `guideline-research.ts` states that research
 *    findings live in exactly one place — the previous guideline version — and regenerating over
 *    them destroys them with nothing to restore from. "The model had nothing to say" and "the
 *    answer is nothing" are different claims, and only the second may overwrite.
 *
 * ─── What this deliberately does NOT do ───
 *
 * It does not preserve human-confirmed fields beyond the existing `CARRIED_RESEARCH_FIELDS` carry.
 * A lens save is SUPPOSED to rewrite the rulebook from the lens, confirmed §15 wording included;
 * `guideline-research.ts` argues that scope is narrow on purpose, because widening it would turn
 * "a lens save regenerates the rulebook" into "a lens save regenerates the parts nobody has looked
 * at". That is a product decision and not this fix's to make. The bug here is DELETION, which
 * nobody chose.
 */

/** Null, absent, an empty/whitespace string, an empty array, or an object with no keys. */
export function isEmptyGuidelineValue(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value as object).length === 0
  return false
}

export interface GuidelineMergeResult {
  payload: EditorialGuidelinePayload
  /** Field keys the draft never mentioned, kept from the stored version. */
  keptFields: string[]
  /** Field keys where the draft's value was empty and the stored one was not. */
  refusedEmptyOverwrites: string[]
}

type FieldValue = { value?: unknown; marker?: unknown }

/**
 * Overlay a freshly drafted payload onto the stored one.
 *
 * With no stored payload this returns `fresh` untouched — that is the first seed, where the draft
 * IS the whole truth and there is nothing to preserve.
 */
export function mergeGuidelineOntoStored(
  stored: EditorialGuidelinePayload | null | undefined,
  fresh: EditorialGuidelinePayload,
): GuidelineMergeResult {
  if (!stored) return { payload: fresh, keptFields: [], refusedEmptyOverwrites: [] }

  const keptFields: string[] = []
  const refusedEmptyOverwrites: string[] = []

  // Start from the stored sections, cloned one level deeper than a spread so writing into
  // `sections[id].fields` cannot mutate the row we were handed.
  const sections: Record<string, EditorialGuidelineSectionValue> = {}
  for (const [id, section] of Object.entries(stored.sections ?? {})) {
    sections[id] = { ...section, fields: { ...(section?.fields ?? {}) } }
  }

  const storedFieldKeys = new Set<string>()
  for (const section of Object.values(stored.sections ?? {})) {
    for (const key of Object.keys(section?.fields ?? {})) storedFieldKeys.add(key)
  }

  const draftedFieldKeys = new Set<string>()
  for (const [id, freshSection] of Object.entries(fresh.sections ?? {})) {
    const target = sections[id] ?? { ...freshSection, fields: {} }
    const fields = { ...(target.fields ?? {}) }

    for (const [key, freshField] of Object.entries(freshSection?.fields ?? {})) {
      draftedFieldKeys.add(key)
      const storedField = fields[key] as FieldValue | undefined

      if (
        storedField !== undefined &&
        isEmptyGuidelineValue((freshField as FieldValue)?.value) &&
        !isEmptyGuidelineValue(storedField.value)
      ) {
        refusedEmptyOverwrites.push(key)
        continue
      }

      fields[key] = freshField
    }

    // Section-level metadata (title and the like) comes from the fresh spec where the draft
    // supplied it, so a renamed section is not frozen by the merge.
    sections[id] = { ...target, ...freshSection, fields }
  }

  for (const key of storedFieldKeys) {
    if (!draftedFieldKeys.has(key)) keptFields.push(key)
  }

  // Top-level keys: the draft wins where it says something, the stored value survives where it does
  // not. `sections` is assembled above and must not be taken from either side wholesale.
  const merged: Record<string, unknown> = { ...stored }
  for (const [key, freshValue] of Object.entries(fresh)) {
    if (key === 'sections') continue
    if (
      key in merged &&
      isEmptyGuidelineValue(freshValue) &&
      !isEmptyGuidelineValue((merged as Record<string, unknown>)[key])
    ) {
      refusedEmptyOverwrites.push(key)
      continue
    }
    merged[key] = freshValue
  }
  merged.sections = sections

  return {
    payload: merged as unknown as EditorialGuidelinePayload,
    keptFields,
    refusedEmptyOverwrites,
  }
}

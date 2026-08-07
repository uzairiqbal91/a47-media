/**
 * ONE assembly that turns a lens version into the text a model reads (U2 · R9, R10, R24).
 *
 * ─── What was wrong ───
 *
 * An instrumented trace of 73 model calls across five live generations found the writer reading
 * 59% of the approved Master Lens. Every generation path rendered the lens through
 * `lensDataToMarkdown` — a reconstruction from six structured fields — while the approved
 * document sat unread in the same row, in `json_payload.master_lens_md`. Across the ten
 * workspaces with a Definitive lens, 33.7%–43.0% of approved voice guidance reached no model at
 * all, including the Voice Fidelity Sample: the paragraph written specifically so a client can
 * confirm the lens sounds like them.
 *
 * The reconstruction is not a summary of the document. It is six of its sections, and the
 * document has more.
 *
 * ─── Why one helper and not five edited call sites ───
 *
 * There were five: `orchestrator.prepareRun`, three sites in `pipeline.ts` (angles, storyboard,
 * writer), and `brand-identity.loadBrandIdentity` (the agent's brand document). Each held its own
 * copy of `payload ? lensDataToMarkdown(payload) : sentinel`. This repository has a recorded case
 * of one transformation copy-pasted across three sites that had to stay identical and did not
 * (KTD10), so the fix is a helper the call sites USE, not five sites edited in the same way and
 * hoped to stay that way.
 *
 * ─── The fallback is keyed on ABSENCE (R10) ───
 *
 * A lens version with no full document falls back to the six-field reconstruction. "No full
 * document" means exactly three things: the key is missing, the value is not a string, or the
 * string holds no non-whitespace character. It is NOT a length test and NOT a quality test.
 *
 * That distinction is the one ENG-170 paid for on the source corpus: a "thin excerpt" threshold
 * there meant the writer and the gate read different strings, and the fix was to delete the
 * threshold rather than tune it. A short lens document is what that client's lens IS. A
 * thinness rule would silently swap it for a reconstruction of itself, and — because the
 * reconstruction always renders something — nothing downstream could tell.
 *
 * ─── Why the budget is derived and throws (KTD3, KTD12, AE7) ───
 *
 * See {@link LENS_DOCUMENT_MAX_CHARS}. Two things are deliberately NOT done here: the document is
 * never passed through `sanitizeForPrompt` (it slices at a fixed 10,000 every live lens already
 * exceeds, and collapses runs of whitespace — which flattens indented lists, paragraph breaks and
 * table padding in a markdown document; both silently), and it is never truncated. Over budget is
 * a thrown error, because a lens that outgrows its budget is a thing to fix, not a thing to trim
 * the end off in silence.
 */

import { containFidelitySample, FIDELITY_SAMPLE_FRAMING_CHARS } from '@/lib/lens/fidelity-sample'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import type { LensData } from '@/types/lens'

/**
 * The longest lens document in production, in characters.
 *
 * Measured 2026-08-05 across every `is_current` or `is_definitive` version:
 * master 19,392 · sample 18,120 · qa 14,477 (15 documents of each type). Re-measure with:
 *
 *   SELECT lens_type, max(length(json_payload ->> (lens_type || '_lens_md')))
 *     FROM lens_versions WHERE is_current OR is_definitive GROUP BY 1;
 */
export const LONGEST_LIVE_LENS_DOCUMENT_CHARS = 19_392

/**
 * Growth headroom over the longest live document.
 *
 * The two explicit caps this material used to carry (`MASTER_LENS_MAX_CHARS` in
 * `editorial-guideline-seeder.ts` and `editorial-guideline-question-generator.ts` — both deleted
 * by U13, which moved those callers onto `wrapDocumentContent` under THIS budget) were a flat
 * 20,000 — three percent above the longest live document. That was close enough that the next lens
 * to grow would have crossed it, and because those two callers handed the number to
 * `sanitizeForPrompt`, the crossing would have been a silent slice off the end rather than an
 * error. This is the same number of measurements with a different failure mode: 50% headroom, and
 * a throw at the edge.
 */
export const LENS_DOCUMENT_HEADROOM = 1.5

/**
 * What one lens document may spend, in characters. DERIVED — never write the number (KTD3).
 *
 * Deriving it is the point. A literal is right on the day it is typed and wrong the first time a
 * lens outgrows it, and — as the seeder's flat 20,000 shows — the wrongness arrives as a quiet
 * truncation rather than a failure. Moving either input above moves this, and
 * `lens-assembly.test.ts` asserts the relationship rather than the value, so a future measurement
 * cannot leave the cap behind.
 *
 * U6a wraps the fidelity sample in a delimiter; U6 will prepend the projection. That framing is
 * budget the document CANNOT spend, so it is measured and ADDED (see {@link LENS_BLOCK_MAX_CHARS}),
 * never absorbed into this cap — otherwise the delimiter silently shrinks what a lens is allowed to
 * be. Same rule as `buildSynthesisInput`'s computed wrap cap in ENG-170.
 */
export const LENS_DOCUMENT_MAX_CHARS = Math.ceil(
  LONGEST_LIVE_LENS_DOCUMENT_CHARS * LENS_DOCUMENT_HEADROOM,
)

/**
 * The ceiling on what this module EMITS, as opposed to what a lens may BE.
 *
 * The two differ by exactly the containment framing, which is why they are two constants and not
 * one. `LENS_DOCUMENT_MAX_CHARS` is the budget checked against the stored document — the number an
 * operator's lens has to fit inside. This is that plus the delimiter and instruction the assembly
 * adds on the way out, so growing the framing can never quietly reduce the former.
 *
 * Nothing asserts the emitted text against this at runtime: stripping only shortens and the framing
 * is derived, so such a check could not fail and would be the tautology
 * `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md` names.
 * The relationship is proven by mutation in `fidelity-sample.test.ts` instead.
 *
 * This bounds a document carrying ONE sample section, which is the only shape the synthesiser
 * emits. A document with N sections costs N framings; `assembleLens` warns on that rather than
 * widening the constant, because the second section is a defect to fix, not a budget to fund.
 */
export const LENS_BLOCK_MAX_CHARS = LENS_DOCUMENT_MAX_CHARS + FIDELITY_SAMPLE_FRAMING_CHARS

/** Where the assembled text came from. `absent` means the version carries no payload at all. */
export type LensTextSource = 'document' | 'reconstruction' | 'absent'

export interface AssembledLens {
  /** The text a model reads. Empty string when `source` is `absent`. */
  text: string
  source: LensTextSource
  /**
   * Whether a Voice Fidelity Sample section was found and wrapped (U6a / R13).
   *
   * Always false on the reconstruction path, which builds six sections and has never had one.
   * False on the `document` path means the document carried no such heading — see
   * `containFidelitySample` for why that is a no-op rather than a throw.
   */
  fidelitySampleContained: boolean
}

/**
 * The subset of a `lens_versions` row this helper reads.
 *
 * `lens_type` is REQUIRED and must be present on the row, because the full-document key is
 * `<lens_type>_lens_md`. Three of the five converged reads did not select it; see
 * {@link assembleLens} for why a missing column throws instead of quietly degrading.
 */
export interface LensVersionForAssembly {
  lens_type?: string | null
  json_payload?: Record<string, unknown> | null
}

/** The six fields `lensDataToMarkdown` reconstructs from. Used only to duck-type a payload. */
const LENS_DATA_FIELDS: ReadonlyArray<keyof LensData> = [
  'brand_voice',
  'target_audience',
  'topics_covered',
  'tone_style',
  'editorial_perspective',
  'content_goals',
]

/**
 * The approved full document for this version, or null when the version carries none.
 *
 * ABSENCE ONLY (R10). A one-character document is a document.
 */
export function readLensDocument(version: LensVersionForAssembly): string | null {
  const payload = version.json_payload
  if (!payload || typeof payload !== 'object') return null
  const lensType = version.lens_type
  if (typeof lensType !== 'string' || lensType.length === 0) return null

  const doc = payload[`${lensType}_lens_md`]
  if (typeof doc !== 'string') return null
  // Whitespace-only is absence, not a short document: it would otherwise deliver a prompt whose
  // entire brand-voice section is blank lines, with the reconstruction sitting right there. This
  // is the ONE normalisation — there is no minimum length below it.
  return doc.trim().length > 0 ? doc : null
}

/** Raised when a lens document exceeds {@link LENS_DOCUMENT_MAX_CHARS}. */
export class LensBudgetExceededError extends Error {
  constructor(
    readonly actualChars: number,
    readonly maxChars: number,
  ) {
    super(
      `Lens document is ${actualChars} chars, over the ${maxChars}-char budget. ` +
        `Raise LENS_DOCUMENT_HEADROOM (or re-measure LONGEST_LIVE_LENS_DOCUMENT_CHARS) in ` +
        `src/lib/lens/lens-assembly.ts — do not truncate the lens.`,
    )
    this.name = 'LensBudgetExceededError'
  }
}

/**
 * Turn a lens version into the text every generation consumer sends (R9, R24).
 *
 * Prefers the whole approved document; falls back to the six-field reconstruction on the
 * document's ABSENCE only (R10, AE2). Throws above the derived budget rather than truncating
 * (AE7).
 *
 * ─── Why a missing `lens_type` throws ───
 *
 * `lens_versions.lens_type` is `NOT NULL DEFAULT 'qa'`, so a row always has one — but a SELECT
 * that does not ask for it hands this function `undefined`, and the honest reading of `undefined`
 * would be "no document key to look for", i.e. fall back to the reconstruction. That is precisely
 * the failure this unit exists to end, arriving through its own fix: the call site would look
 * converged, the tests would pass, and the writer would carry on reading 59% of the lens with
 * nothing anywhere to say so. So a row that omits the column is a programming error and is
 * treated as one. A row whose `lens_type` is genuinely null (legacy data the column's NOT NULL
 * says cannot exist) falls back quietly, since there is no key to read.
 */
export interface AssembleLensOptions {
  /**
   * Wrap the Voice Fidelity Sample (U6a / R13). Default true.
   *
   * `false` is for HUMAN surfaces. The containment exists to stop a model reading a mock paragraph
   * as fact; shown to the client whose document it is, the wrapper markup and the "STYLE
   * DEMONSTRATION ONLY" instruction are noise at best, and at worst they bury the "does this sound
   * like the publication?" line the section exists to ask. One flag, not a second assembly
   * function, so the budget check and the reconstruction fallback cannot drift between the two.
   */
  contain?: boolean
}

export function assembleLens(
  version: LensVersionForAssembly,
  { contain = true }: AssembleLensOptions = {},
): AssembledLens {
  if (!('lens_type' in version)) {
    throw new Error(
      'assembleLens received a lens version row without `lens_type`. The full-document key is ' +
        '`<lens_type>_lens_md`, so a read that omits the column silently falls back to the ' +
        'six-field reconstruction — the exact defect U2 closes. Widen the SELECT.',
    )
  }

  const payload = version.json_payload
  if (!payload) return { text: '', source: 'absent', fidelitySampleContained: false }

  const doc = readLensDocument(version)
  if (doc !== null) {
    // Budget is checked against the STORED document, before the framing goes on. Checking the
    // emitted block instead would make the delimiter eat into what a lens is allowed to be, and a
    // lens would start failing its budget because we edited an instruction.
    if (doc.length > LENS_DOCUMENT_MAX_CHARS) {
      throw new LensBudgetExceededError(doc.length, LENS_DOCUMENT_MAX_CHARS)
    }
    // U6a / R13. Applied HERE rather than at the writer call site, which is where the plan's U6
    // places it. The plan was written before U2 shipped alone: with one shared assembly feeding the
    // writer, the angle stages, the storyboard AND the agent's brand document, containing it at one
    // consumer would leave the sample raw in the other four.
    //
    // This text is MODEL-FACING. It is not what a human should be shown: the wrapper markup and the
    // "STYLE DEMONSTRATION ONLY" instruction are prompt scaffolding. An earlier version of this
    // comment claimed the assembly had no human-facing consumer; that was wrong — the workspace
    // Brand tab reads it through `loadBrandIdentity`. Human surfaces now take `readLensDocument`
    // directly (see `assembleLensForDisplay`), which is why that claim is gone rather than merely
    // corrected.
    if (!contain) return { text: doc, source: 'document', fidelitySampleContained: false }

    const contained = containFidelitySample(doc)

    if (contained.fenceStructureDistrusted) {
      console.warn(
        '[assembleLens] lens document leaves a code fence unclosed. Section boundaries are ' +
          'unreliable: a section may run to end-of-document (over-capturing real guidance into ' +
          'the sample wrapper), or a heading may have been recovered by ignoring fences.',
      )
    }

    // The containment cannot tell a reworded heading from a lens type that never had the section,
    // so a miss on a MASTER document is the one case worth saying out loud. Without this the guard
    // fails silently in exactly the direction it exists to prevent, and `fidelitySampleContained`
    // reaches no caller that could notice.
    if (version.lens_type === 'master' && contained.sections !== 1) {
      console.warn(
        `[assembleLens] master lens document yielded ${contained.sections} Voice Fidelity Sample ` +
          `section(s), expected 1. 0 means the sample is reaching the model uncontained (U6a/R13); ` +
          `>1 means the document carries a shape LENS_BLOCK_MAX_CHARS does not budget for.`,
      )
    }

    return {
      text: contained.text,
      source: 'document',
      fidelitySampleContained: contained.contained,
    }
  }

  // The six-field reconstruction, byte-identical to the pre-U2 expression at all five converged
  // sites: `lensDataToMarkdown` applied to the whole payload, with no duck-typing and no guard.
  // `__tests__/lib/lens/lens-assembly.test.ts` holds a frozen replica of the old builder and
  // asserts equality on that path — a reconstruction that changed shape would alter every
  // document-less lens's output while looking like a pure refactor.
  return {
    text: lensDataToMarkdown(payload as unknown as LensData),
    source: 'reconstruction',
    fidelitySampleContained: false,
  }
}

/**
 * `assembleLens(...).text`, with the caller's own no-lens sentinel for a version that carries no
 * payload at all.
 *
 * The five converged sites disagreed on that sentinel — `pipeline.ts` and `orchestrator.ts` used
 * `'(No creator lens defined)'`, `brand-identity.ts` used `null` — and U2 is not the unit that
 * reconciles them, so each keeps its own.
 */
export function assembleLensText<T extends string | null>(
  version: LensVersionForAssembly | null | undefined,
  absentSentinel: T,
): string | T {
  if (!version) return absentSentinel
  const assembled = assembleLens(version)
  return assembled.source === 'absent' ? absentSentinel : assembled.text
}

/**
 * `assembleLensText` for a surface a PERSON reads — same text, without the containment.
 *
 * The workspace Brand tab renders this through `GuideRenderer`. It is the client's own approved
 * document, so it must arrive as authored: no `<voice_fidelity_sample>` markup, and no "STYLE
 * DEMONSTRATION ONLY" instruction written at a model. Everything else — the budget throw, the
 * six-field reconstruction fallback, the absent sentinel — is shared with the model-facing path
 * through {@link assembleLens}, so the two cannot drift.
 */
export function assembleLensForDisplay<T extends string | null>(
  version: LensVersionForAssembly | null | undefined,
  absentSentinel: T,
): string | T {
  if (!version) return absentSentinel
  const assembled = assembleLens(version, { contain: false })
  return assembled.source === 'absent' ? absentSentinel : assembled.text
}

/**
 * True when the payload is SHAPED like the six `LensData` fields — PRESENCE-typed: any string
 * value counts, INCLUDING an empty one. This answers "is this payload lens-shaped", never "does
 * it carry any guidance": a payload of six empty strings passes, and its reconstruction renders
 * six "(Not yet defined)" scaffold headings. A caller gating OUTPUT on it ships that scaffold as
 * a brand voice — `buildLensVoiceBrief` did exactly that until it moved to
 * {@link hasSubstantiveLensData}, the content-typed sibling below.
 */
export function looksLikeLensData(payload: Record<string, unknown> | null | undefined): boolean {
  if (!payload) return false
  return LENS_DATA_FIELDS.some((f) => typeof payload[f] === 'string')
}

/**
 * True when the payload carries at least one of the six `LensData` fields with a NON-EMPTY
 * (post-trim) string value — i.e. the six-field reconstruction would render actual guidance,
 * not just scaffold headings. The content-typed sibling of {@link looksLikeLensData}; use THIS
 * one to decide whether reconstruction output is worth shipping.
 */
export function hasSubstantiveLensData(
  payload: Record<string, unknown> | null | undefined,
): boolean {
  if (!payload) return false
  return LENS_DATA_FIELDS.some(
    (f) => typeof payload[f] === 'string' && (payload[f] as string).trim().length > 0,
  )
}

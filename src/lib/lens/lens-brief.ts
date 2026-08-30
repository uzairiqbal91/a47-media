/**
 * A BOUNDED brand-voice brief for prompt slots too small to carry the lens document
 * (U13 · ENG-257, closes v1 R12/KTD12's non-text tail — audit §3.2 D6/D7).
 *
 * ─── What was wrong ───
 *
 * Two non-text surfaces were still assembling their own idea of the client's voice:
 *
 *   1. The carousel/graphic imagery path (`render-native-graphic.ts`, since DELETED) hand-rolled a four-field
 *      reconstruction (`tone_style`/`brand_voice`/`target_audience`/`editorial_perspective`)
 *      straight off the pinned `lens_versions.json_payload` — the exact pre-U2 defect the shared
 *      assembly exists to end, surviving on the imagery path. A lens whose voice lives in the
 *      approved DOCUMENT rather than those four payload keys sent no voice at all.
 *   2. The agent video storyboard's `<BRAND_VOICE>` slot sliced its brief to a flat 800 chars
 *      (`build-storyboard.ts`) — the fixed-length truncation shape KTD12 forbids on lens material.
 *
 * This module is the one sanctioned shape for both: the brief is derived FROM the shared assembly
 * (`assembleLens` — so the R10 six-field fallback still yields a non-empty voice for a lens with
 * no full document), preferred sources first, bounded by a DERIVED budget, and cut only at a
 * structure boundary (line / sentence / word — never mid-token).
 *
 * ─── Preference order (most compact and purpose-built first) ───
 *
 *   1. `card_summary` — written by the Master Lens synthesiser as a deliberately compact one-screen
 *      summary of the masthead, built for exactly this job.
 *   2. The head of the ASSEMBLED lens text — the same corpus the writer reads (document when the
 *      version carries one, the six-field reconstruction otherwise), clamped at a boundary.
 *   3. `brand_kits.guidelines` — the legacy free-text column, kept as the last resort so a
 *      workspace that actually filled it in is not regressed.
 *
 * Returns `null` when the workspace has none of them — callers omit their block entirely. An empty
 * string is never returned.
 */

import {
  assembleLens,
  hasSubstantiveLensData,
  type LensVersionForAssembly,
} from '@/lib/lens/lens-assembly'
import { FIDELITY_SAMPLE_HEADING, FIDELITY_SAMPLE_TAG } from '@/lib/lens/fidelity-sample'
import { clampToBoundary, str } from '@/lib/brand/brand-brief'

/**
 * The longest `card_summary` on a live lens version, in characters (raw column value; the
 * rendered form trades JSON syntax for `Tone:`-style labels, which the headroom absorbs).
 *
 * Measured 2026-08-07 across every `is_current` or `is_definitive` version carrying the field:
 * master 632 · qa 424 (67 versions). Re-measure with:
 *
 *   SELECT lens_type, max(length(json_payload ->> 'card_summary'))
 *     FROM lens_versions WHERE is_current OR is_definitive GROUP BY 1;
 */
export const LONGEST_LIVE_CARD_SUMMARY_CHARS = 632

/** Growth headroom over the longest live card summary — same convention as the assembly's. */
export const LENS_BRIEF_HEADROOM = 1.5

/**
 * What one brand-voice BRIEF may spend, in characters. DERIVED — never write the number (KTD3,
 * same rule as `LENS_DOCUMENT_MAX_CHARS`).
 *
 * The anchor is the synthesiser's own compact summary: the artifact PURPOSE-BUILT for a small
 * brand slot defines the scale of "small", and every live one must fit whole — a budget that
 * truncates the thing built to fit it would be self-defeating. The fallback (the head of the
 * assembled document) then spends the same budget, cut at a structure boundary by
 * `clampToBoundary` rather than thrown over: a brief is definitionally an excerpt, so unlike the
 * document paths, over-length here is expected and bounded, not an error. The flat 800 this
 * replaces was a bare literal nothing would move when the measured inputs did;
 * `lens-brief.test.ts` asserts the relationship rather than the value.
 */
export const LENS_BRIEF_MAX_CHARS = Math.ceil(
  LONGEST_LIVE_CARD_SUMMARY_CHARS * LENS_BRIEF_HEADROOM,
)

/**
 * Render `card_summary` as readable lines rather than raw JSON.
 *
 * (Moved verbatim from `brand-brief.ts` when the brief builders consolidated here — the lessons
 * below are that module's, kept because they are still live.)
 *
 * ─── IT IS STORED IN TWO DIFFERENT SHAPES AND BOTH ARE LIVE ───
 *
 * Production carries `card_summary` as a jsonb OBJECT on some lens versions and as a JSON
 * *string* on others (`jsonb_typeof` returns `object` for xyz-2's definitive version and
 * `string` for South Era Network's). Handling only one shape is not a hypothetical: a
 * string-only reader returns empty for every object row, falls silently through to the prose
 * fallback, and the only symptom is a slightly worse prompt — the exact silent-degradation
 * class this whole change exists to remove. A live smoke run caught it; the unit test, written
 * against the string shape, did not.
 *
 * A value that is neither shape (or malformed JSON) falls back to its raw string form — a lens
 * whose summary the parser could not structure still carries usable prose.
 */
function renderCardSummary(raw: unknown): string {
  let o: Record<string, unknown>
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    o = raw as Record<string, unknown>
  } else {
    const s = str(raw)
    if (!s) return ''
    let parsed: unknown
    try {
      parsed = JSON.parse(s)
    } catch {
      return s
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return s
    o = parsed as Record<string, unknown>
  }
  const line = (label: string, v: unknown): string => {
    if (Array.isArray(v)) {
      const items = v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
      return items.length ? `${label}: ${items.join(', ')}` : ''
    }
    const t = str(v)
    return t ? `${label}: ${t}` : ''
  }
  const lines = [
    line('Tone', o.tone),
    line('Audience', o.audience),
    line('Topics', o.topics),
    line('In short', o.summary),
  ].filter(Boolean)
  return lines.length ? lines.join('\n') : ''
}

const WRAPPER_OPEN_TAG = `<${FIDELITY_SAMPLE_TAG}>`
const WRAPPER_CLOSE_TAG = `</${FIDELITY_SAMPLE_TAG}>`

/**
 * Clamp lens text to the brief budget WITHOUT ever shipping a torn fidelity-sample containment.
 *
 * The assembly wraps the Voice Fidelity Sample in `<voice_fidelity_sample>` markup with a
 * "STYLE DEMONSTRATION ONLY" instruction above it (U6a/R13). A boundary cut that lands inside
 * that block would emit an OPENED wrapper that never closes — worse than either whole state,
 * because the instruction then governs everything after it and the boundary it promises does not
 * exist.
 *
 * ─── TAG-aware and verified after every cut (round 2) ───
 *
 * The first version backed off on one pass keyed on `lastIndexOf` of the section HEADING. That
 * key is wrong in exactly one shape, and the shape exists: a heading LITERAL inside the sample
 * body (e.g. in a fenced example — the assembly's fence-aware scan deliberately leaves it there
 * as content) sits AFTER the open tag, so the heading-keyed cut landed in-body and shipped the
 * open tag + instruction with no close. So the hazard check is now keyed on the WRAPPER TAGS
 * themselves — an open tag with no matching close after it — and the cut moves to the wrapper's
 * actual start (the section heading directly above it when present, else the open tag itself).
 * Each cut is RE-VERIFIED before the head ships, so "no opened-but-unclosed wrapper in the
 * shipped head" holds by construction, not by an argument about where cuts can land. The loop
 * terminates because every cut strictly shortens the head.
 *
 * The heading-without-wrapper check below it keeps the older guarantee: a head that ends inside
 * the instruction (heading present, block never reached) drops the fragment too — scaffolding
 * with no demonstration under it is noise. A document short enough that the whole contained
 * block fits keeps it intact, wrapper and all.
 *
 * Exported for `build-storyboard.ts`'s defensive `<BRAND_VOICE>` clamp — the callers that are
 * NOT `buildLensVoiceBrief` are exactly the ones that might hand it assembled lens text, so they
 * must get the same back-off, not a plain `clampToBoundary`.
 */
export function clampAssembledLensHead(text: string): string | null {
  let out = clampToBoundary(text, LENS_BRIEF_MAX_CHARS)

  for (;;) {
    // (a) An opened wrapper with no close after it — cut before the WRAPPER's start, found by
    // the tag, then re-verify. `lastIndexOf(heading, lastOpen)` searches BACKWARDS from the open
    // tag, so an in-body heading literal (always after the open tag) can never be the cut point.
    const lastOpen = out.lastIndexOf(WRAPPER_OPEN_TAG)
    if (lastOpen !== -1 && !out.includes(WRAPPER_CLOSE_TAG, lastOpen)) {
      const headingIdx = out.lastIndexOf(FIDELITY_SAMPLE_HEADING, lastOpen)
      out = out.slice(0, headingIdx === -1 ? lastOpen : headingIdx).trimEnd()
      continue
    }
    // (b) The section heading (± instruction) with no complete wrapper after it — the cut landed
    // before the block opened; drop the scaffolding fragment.
    const headingIdx = out.lastIndexOf(FIDELITY_SAMPLE_HEADING)
    if (headingIdx !== -1 && !out.includes(WRAPPER_CLOSE_TAG, headingIdx)) {
      out = out.slice(0, headingIdx).trimEnd()
      continue
    }
    break
  }

  const trimmed = out.trim()
  return trimmed.length > 0 ? trimmed : null
}

export interface LensVoiceBriefOptions {
  /** `brand_kits.guidelines` — legacy free text, the last resort in the preference ladder. */
  legacyGuidelines?: unknown
}

/**
 * The one brand-voice brief builder for small prompt slots (graphic imagery, video storyboard).
 *
 * Takes the lens VERSION ROW (`lens_type` + `json_payload` — the same subset `assembleLens`
 * reads), not a payload: the assembly is called unconditionally, so its two loud failures fire
 * here exactly as they do on the text paths — a row whose SELECT omitted `lens_type` THROWS
 * (a narrowed select must fail loud, never quietly degrade to the reconstruction), and a
 * document over `LENS_DOCUMENT_MAX_CHARS` throws `LensBudgetExceededError`.
 *
 * The reconstruction fallback is used only when the payload carries at least one lens field with
 * a NON-EMPTY (post-trim) value (`hasSubstantiveLensData` — content-typed, NOT the presence-typed
 * `looksLikeLensData`, which counts an empty string): an empty or blank-fielded payload
 * reconstructs to six "(Not yet defined)" headings, and shipping that scaffold as a brand voice
 * would be a worse prompt than no block at all — the same judgement `statesNoGuidance` makes for
 * the writer's constraints block. Scaffold-only falls THROUGH, to the legacy-guidelines rung or
 * null, rather than shadowing them.
 *
 * ─── Perf note: the assembly runs more than once per identity load, deliberately ───
 *
 * `loadBrandIdentity` runs the shared assembly three times per call (`assembleLensText`,
 * `assembleLensForDisplay`, and this builder's internal `assembleLens`); the graphic path pays a
 * fourth on the run's pinned version. That is accepted, not overlooked: the assembly is pure,
 * synchronous string work bounded by `LENS_DOCUMENT_MAX_CHARS` (~29k chars — microseconds next
 * to the queries around it), and accepting a caller-supplied pre-assembled result would let a
 * caller skip the row-shape and budget throws this builder exists to run UNCONDITIONALLY (see
 * "the assembly runs first" below and its tests). If profiling ever puts this on a hot path,
 * memoise inside `assembleLens` (keyed on the version row), never by threading results between
 * callers.
 */
export function buildLensVoiceBrief(
  version: LensVersionForAssembly | null | undefined,
  opts: LensVoiceBriefOptions = {},
): string | null {
  const legacy = (): string | null => {
    const g = str(opts.legacyGuidelines)
    return g ? clampToBoundary(g, LENS_BRIEF_MAX_CHARS) : null
  }

  if (!version) return legacy()

  // Unconditional, and FIRST: this is the row-shape check and the document budget check. Reading
  // `card_summary` before it would let a narrowed select ship briefs forever without anything
  // noticing the assembly could not run.
  const assembled = assembleLens(version)

  const card = renderCardSummary(version.json_payload?.['card_summary'])
  if (card) return clampToBoundary(card, LENS_BRIEF_MAX_CHARS)

  if (
    assembled.source === 'document' ||
    (assembled.source === 'reconstruction' && hasSubstantiveLensData(version.json_payload))
  ) {
    const head = clampAssembledLensHead(assembled.text)
    if (head) return head
  }

  return legacy()
}

/**
 * ENG-708 — do the words painted on a Graphic match the words the brief committed to?
 *
 * The image model paints the text itself (that is what makes a diagram or an infographic possible),
 * and it misspells. Nothing in the carousel path checks WHAT was painted — the ENG-712 OCR gate
 * measures WHERE text sits — so this is new: a vision yes/no on the same model family as the figure
 * check, handed the finished picture and the brief's exact strings. It reads any script and
 * stylised type, which tesseract (`eng` only, confidence ≥ 55) does not.
 *
 * Verdicts and what the renderer does with them:
 *   match        → the picture ships as painted.
 *   mismatch     → ONE redraw with the misspelled words named in the prompt; a second mismatch is
 *                  `painted_text_mismatch` on the variant — `needs_review`, never a hard block.
 *   unavailable  → the check did not run (no time, a cap, bad JSON). NEVER a pass: recorded as
 *                  `word_check_unavailable` so a human looks, and the picture is not redrawn — an
 *                  unknown is not a defect.
 *
 * A wordless brief is checked too: any readable text beyond the brand mark is a mismatch.
 */
import sharp from 'sharp'
import { z } from 'zod'

import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'

export const GRAPHIC_WORD_CHECK_MODEL = GEMINI_FLASH_MODEL
export const WORD_CHECK_TIMEOUT_MS = 30_000
export const WORD_CHECK_MIN_TIMEOUT_MS = 10_000
export const WORD_CHECK_MAX_RETRIES = 1
/** Gemini spends reasoning tokens before the JSON; the answer is small, the cap is a ceiling. */
export const WORD_CHECK_MAX_TOKENS = 4096
const WORD_CHECK_LONG_EDGE_PX = 1024

/** Reason codes the renderer writes; registered in the QA vocabulary, NOT in the hard-block set. */
export const PAINTED_TEXT_MISMATCH_CODE = 'painted_text_mismatch'
export const WORD_CHECK_UNAVAILABLE_CODE = 'word_check_unavailable'
/** ENG-733 — a line the judge saw touching or cut by the picture's edge; a review note, never a block. */
export const PAINTED_TEXT_CUT_AT_EDGE_CODE = 'painted_text_cut_at_edge'
/** ENG-1822 — a line the judge saw spilling out of the panel or shape it is set in; a review note, never a block. */
export const PAINTED_TEXT_OUTSIDE_SHAPE_CODE = 'painted_text_outside_shape'
/** ENG-1950 — the paint that ships still has a letter drawn wrong (after its one repaint): review. */
export const PAINTED_LETTERS_MALFORMED_CODE = 'painted_letters_malformed'

const stringList = z.preprocess(
  (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []),
  z.array(z.string().trim().max(200)).max(50),
)

const replySchema = z.object({
  verdict: z.enum(['match', 'mismatch']),
  misspelled: stringList.optional(),
  missing: stringList.optional(),
  unexpected_text: stringList.optional(),
  cut_at_edge: stringList.optional(),
  outside_shape: stringList.optional(),
  repeated: stringList.optional(),
  malformed_letters: stringList.optional(),
})

/**
 * `cutAtEdge` — lines the judge saw touching, clipped by or running off an edge of the picture.
 * ENG-733: the ENG-712 OCR gate reads only what tesseract can (`eng`, confidence ≥ 55) and passed a
 * Graphic whose brush-lettered title was cut off at the top (Myco 8c61fe98, `text_inside_safe_area`).
 * The judge already reads that lettering for the spelling check, so it answers the edge question in
 * the same call. It rides beside the verdict: a clipped line is still the right words, so it never
 * turns a match into a mismatch — the renderer records it as its own review note.
 *
 * `outsideShape` — ENG-1822 (Metrocon, 2 Nov: a slide's body ran out of its panel onto the photo).
 * Lines set in a panel, box, pill or shape whose letters cross that shape's border. It rides beside
 * the verdict like `cutAtEdge`: the words are right, so the renderer buys a repaint for it and, still
 * spilling, ships it with a review note.
 */
export type GraphicWordCheck =
  | { status: 'match'; cutAtEdge: string[]; outsideShape?: string[] }
  | {
    status: 'mismatch'
    misspelled: string[]
    missing: string[]
    unexpectedText: string[]
    cutAtEdge: string[]
    outsideShape?: string[]
    /** ENG-1366 — expected lines painted more than once, whole (a headline set twice). */
    repeated?: string[]
    /**
     * ENG-1950 — expected lines that read right but carry a letter drawn wrong: smaller, squashed,
     * broken or in another face than its neighbours (berita ks 850bb5a4: the H of "JUMLAH" and
     * "KESALAHAN"; "pe nandu" for "pemandu"). Also listed in `misspelled`, so the repaint paints them.
     */
    malformedLetters?: string[]
  }
  | { status: 'unavailable'; reason: string }

const SYSTEM_PROMPT = `You proofread the text painted on one finished social graphic against the exact list of words it was supposed to carry.
Read every piece of text visible in the picture. Then answer:
- "misspelled": expected lines that appear but with any wrong, garbled, doubled, missing or extra character (compare character by character; case and line breaks do not matter; a number must match exactly).
- "missing": expected lines that do not appear at all.
- "unexpected_text": readable text in the picture that is not on the expected list and is not the allowed brand mark — invented labels, stray letters, gibberish, watermarks, or a copied fragment of two or more words (a leftover caption), even if it is not a full sentence.
- "repeated": expected lines that appear MORE THAN ONCE in the picture as a whole line — the same headline or sentence set twice, in two places or two styles. A single word reused inside other text is not repeated.
- "cut_at_edge": any line of text (expected or not) that touches an edge of the picture or is partly cut off by it — the top of the letters missing, a word running off the right edge, a line clipped at the bottom. Text that sits well inside the picture is not listed.
- "outside_shape": any line of text set inside a panel, box, card, pill, banner or other shape that is not contained by it — letters crossing the shape's border or spilling onto the background or photo behind it. Text set straight on the background, with no shape behind it, is never listed.
- "malformed_letters": expected lines that are spelled right but where a single letter is visibly drawn wrong compared with the other letters of the same line — noticeably smaller or shorter, squashed, thinner or bolder, in a different typeface, broken into pieces, melted, or leaving a gap that splits a word in two (for example an "H" half the height of the letters beside it, or "pe nandu" painted for "pemandu"). Look at each letter's shape, not just whether the word can be read. Normal kerning, a highlighted word in another colour, and deliberate styling of a whole word are not malformed.
The verdict is "match" only when every expected line appears exactly once, spelled exactly, with no malformed letters and no unexpected text; a cut-off or spilling line does not change the verdict, it is reported in "cut_at_edge" or "outside_shape".
Answer ONLY valid JSON: {"verdict": "match"|"mismatch", "misspelled": [...], "missing": [...], "unexpected_text": [...], "repeated": [...], "malformed_letters": [...], "cut_at_edge": [...], "outside_shape": [...]}`

/** A line compared as words: case, punctuation and spacing aside. PURE. */
function normaliseLine(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
}

export async function checkGraphicWords(
  picture: Buffer,
  params: {
    /** The exact strings the brief committed to, in reading order. Empty for a wordless picture. */
    expected: string[]
    /** Text the brand mark legitimately carries (the brand name); never counted as unexpected. */
    allowed: string[]
    wordless: boolean
    timeoutMs?: number
    vision?: typeof callOpenRouterVisionWithFinishReason
    /** ENG-1141 — the run and workspace the check is spent on. */
    attribution?: CostAttribution
  },
): Promise<GraphicWordCheck> {
  const vision = params.vision ?? callOpenRouterVisionWithFinishReason
  const timeoutMs = Math.min(WORD_CHECK_TIMEOUT_MS, params.timeoutMs ?? WORD_CHECK_TIMEOUT_MS)
  if (timeoutMs < WORD_CHECK_MIN_TIMEOUT_MS) {
    return { status: 'unavailable', reason: `no time left for the word check (${Math.max(0, Math.round(timeoutMs / 1000))} s)` }
  }
  const expectedBlock = params.wordless
    ? 'EXPECTED TEXT: none. This picture must carry no words at all.'
    : `EXPECTED TEXT (${params.expected.length} lines):\n${params.expected.map((line, index) => `${index + 1}. ${line}`).join('\n')}`
  const allowedBlock = params.allowed.length > 0
    ? `ALLOWED BRAND MARK TEXT (never unexpected): ${params.allowed.join(' / ')}`
    : 'ALLOWED BRAND MARK TEXT: none.'
  try {
    const jpeg = await sharp(picture)
      .resize(WORD_CHECK_LONG_EDGE_PX, WORD_CHECK_LONG_EDGE_PX, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer()
    const completion = await vision(
      SYSTEM_PROMPT,
      [{ base64: jpeg.toString('base64'), mimeType: 'image/jpeg', label: 'Graphic' }],
      `${expectedBlock}\n${allowedBlock}\nProofread the picture.`,
      {
        model: GRAPHIC_WORD_CHECK_MODEL,
        temperature: 0,
        maxTokens: WORD_CHECK_MAX_TOKENS,
        timeout: timeoutMs,
        maxRetries: WORD_CHECK_MAX_RETRIES,
        responseFormat: { type: 'json_object' },
        tag: 'graphic.word-check',
        attribution: params.attribution,
      },
    )
    if (completion.finishReason === 'length') {
      return { status: 'unavailable', reason: `word check hit the token cap (${WORD_CHECK_MAX_TOKENS})` }
    }
    const parsed = replySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) return { status: 'unavailable', reason: 'word check returned invalid JSON' }
    const misspelled = parsed.data.misspelled ?? []
    const missing = parsed.data.missing ?? []
    // A word the brief committed to cannot be "unexpected", even painted twice: staging `04a26a38`
    // painted "Accra → European banks → Lagos" as three map labels and reused "Accra"/"Lagos" on the
    // next row, and the judge reported the repeats as stray text — two mismatches on a clean picture.
    const expectedLower = params.expected.map((line) => line.toLowerCase())
    const unexpectedText = (parsed.data.unexpected_text ?? []).filter((text) => {
      const lower = text.trim().toLowerCase()
      if (!lower) return false
      if (params.allowed.some((allowed) => allowed && lower.includes(allowed.toLowerCase()))) return false
      return !expectedLower.some((line) => line.includes(lower))
    })
    const cutAtEdge = parsed.data.cut_at_edge ?? []
    const outsideShape = (parsed.data.outside_shape ?? []).filter((line) => line.trim().length > 0)
    const spill = outsideShape.length ? { outsideShape } : {}
    // ENG-1366 (staging, 16 Oct: Torchlight 10 slide 6 set "Public lot permits" twice, and the check
    // said match) — a WHOLE expected line painted twice is a defect. Only whole lines of two or more
    // words count, so a single word reused as a label (the 04a26a38 map) never does.
    const repeated = (parsed.data.repeated ?? []).filter((text) => {
      const lower = normaliseLine(text)
      return lower.split(' ').length >= 2 && params.expected.some((line) => normaliseLine(line) === lower)
    })
    // ENG-1950 — a letter drawn wrong in an expected line: the line is named as misspelled too, so
    // the one repaint is told to paint it exactly, and a second failure ships flagged for review.
    // Only lines that are (part of) the copy count, so a judge's note about a logo never does.
    const malformedLetters = (parsed.data.malformed_letters ?? []).filter((text) => {
      const lower = normaliseLine(text)
      return lower.length > 0 && params.expected.some((line) => {
        const expected = normaliseLine(line)
        return expected.includes(lower) || lower.includes(expected)
      })
    })
    for (const line of malformedLetters) if (!misspelled.includes(line)) misspelled.push(line)
    const malformed = malformedLetters.length ? { malformedLetters } : {}
    // A "match" that still names a defect contradicts itself; the safe reading is mismatch.
    if (parsed.data.verdict === 'match' && misspelled.length === 0 && missing.length === 0 && unexpectedText.length === 0 && repeated.length === 0) {
      return { status: 'match', cutAtEdge, ...spill }
    }
    return { status: 'mismatch', misspelled, missing, unexpectedText, cutAtEdge, ...spill, ...(repeated.length ? { repeated } : {}), ...malformed }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

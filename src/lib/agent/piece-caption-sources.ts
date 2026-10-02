/**
 * ENG-1003 — the piece's saved caption and its cited sources, as fields the chat can read.
 *
 * The audit caught the agent telling an operator "the generation result does not show the finished
 * caption text, so I cannot confirm that both links appear in it". True: no field carried it. So the
 * caption rides the result, and so do the sources — the STORED `content_outputs.sources` rows, the
 * same list the publish-time claim check reads, never re-derived from the research call.
 *
 * ⚠ Same wiring rule as `cover-picture-notice.ts`: TWO producers of the `generate_full_pipeline`
 * result (`executeGenerateFullPipeline` in `agent-tools.ts` and the durable `finalize` in
 * `effects/handlers/content.ts`, which is what live chat runs) and TWO output-contract layers
 * (`TOOL_OUTPUT_SCHEMAS` and `TOOL_SAFE_OUTPUT_CONTRACTS`), both of which strip undeclared keys.
 * `list_content_feed` emits the same fields, because chat history carries only TEXT between turns:
 * a later "what does the caption say?" has no other way to reach the piece.
 */
import { carouselCaption } from '@/lib/compliance/graphic-caption'
import { hostnameOf, normalizeSources } from '@/lib/content/sources'

/**
 * Instagram's caption limit, the longest a carousel/graphic caption can ship at. Production captions
 * (30 days to 2026-10-03) max out at 984 characters, so this clips nothing real; it bounds the field.
 */
export const PIECE_CAPTION_MAX_CHARS = 2_200
/** A source URL longer than this is left out rather than cut (a cut link is a wrong link). */
export const PIECE_SOURCE_URL_MAX_CHARS = 1_000
export const PIECE_SOURCE_NAME_MAX_CHARS = 120

export type PieceSource = { name: string, url: string }

export type PieceCaptionSourcesFields = {
  caption?: string
  captionTruncated?: true
  sources: PieceSource[]
}

/**
 * The fields to merge into a tool result. `caption` is the post caption as saved on
 * `carousel_copy.caption` (a carousel's or a graphic's); a written piece has none — its text IS the
 * piece — so the key is absent. `sources` is always present, `[]` when the piece cited nothing, so
 * "no sources" is a fact the model reads rather than a gap it fills in.
 */
export function pieceCaptionSourcesFields(input: {
  /** `carousel_copy` (an object) or the caption string already projected out of it. */
  carouselCopy?: unknown
  caption?: unknown
  sources: unknown
}): PieceCaptionSourcesFields {
  const rawCaption = typeof input.caption === 'string' && input.caption.trim()
    ? input.caption
    : carouselCaption(input.carouselCopy)
  const sources: PieceSource[] = []
  for (const source of normalizeSources(input.sources)) {
    if (source.url.length > PIECE_SOURCE_URL_MAX_CHARS) continue
    const name = (source.source_name?.trim() || hostnameOf(source.url)).slice(0, PIECE_SOURCE_NAME_MAX_CHARS)
    sources.push({ name, url: source.url })
  }
  if (!rawCaption) return { sources }
  if (rawCaption.length <= PIECE_CAPTION_MAX_CHARS) return { caption: rawCaption, sources }
  // Never cut between the two halves of an emoji: a lone surrogate is refused by jsonb, which would
  // fail the durable ledger write AFTER the piece was paid for.
  const end = /[\uD800-\uDBFF]/.test(rawCaption[PIECE_CAPTION_MAX_CHARS - 1] ?? '')
    ? PIECE_CAPTION_MAX_CHARS - 1
    : PIECE_CAPTION_MAX_CHARS
  return { caption: rawCaption.slice(0, end), captionTruncated: true, sources }
}

/**
 * `list_content_feed` carries the fields on up to ten rows, and a tool result over the 32 KB safe
 * cap is refused WHOLE. Rows past this many bytes of caption + sources carry neither field (the
 * newest rows come first); the tool description says what a row without them means.
 * In production (60 days to 2026-10-03) the WHOLE ten-row result peaks at about 16 KB, so this trims nothing real.
 */
export const FEED_CAPTION_SOURCES_BUDGET_BYTES = 16_000

/** One feed listing's budget: hands back each row's fields until the bytes run out, then `{}`. */
export function feedCaptionSourcesBudget(): (fields: PieceCaptionSourcesFields) => PieceCaptionSourcesFields | Record<string, never> {
  let spent = 0
  return (fields) => {
    spent += new TextEncoder().encode(JSON.stringify(fields)).length
    return spent <= FEED_CAPTION_SOURCES_BUDGET_BYTES ? fields : {}
  }
}

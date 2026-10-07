import { PIECE_CENTS } from '@/lib/usage/prices'

/**
 * ENG-1142: usage of a finished piece, in US cents (price list). Not charged until pricing step 5;
 * help content quotes it. AI Video and AI Image generation are priced in `@/lib/usage/prices`.
 */

type ContentFormatType = 'text' | 'graphic' | 'audio' | 'video'

export const CONTENT_CREDIT_COSTS: Record<ContentFormatType, number> = {
  text: PIECE_CENTS.text,
  graphic: PIECE_CENTS.graphic,
  audio: PIECE_CENTS.audio,
  video: PIECE_CENTS.video,
}

/**
 * Usage cents for a content output based on its format type.
 * Normalizes to lowercase. Unknown types are priced as a text piece.
 */
export function getContentCreditCost(formatType: string): number {
  return CONTENT_CREDIT_COSTS[formatType.toLowerCase() as ContentFormatType] ?? PIECE_CENTS.text
}

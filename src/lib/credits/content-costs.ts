/**
 * Credit costs for content outputs from the /create workflow.
 * AI Video and AI Image generation have separate pricing
 * (see ai-videos/route.ts and ai-images/route.ts).
 */

type ContentFormatType = 'text' | 'graphic' | 'audio' | 'video'

export const CONTENT_CREDIT_COSTS: Record<ContentFormatType, number> = {
  text: 1,
  graphic: 5,
  audio: 10,
  video: 30,
}

/**
 * Get the credit cost for a content output based on its format type.
 * Normalizes to lowercase. Falls back to 1 credit for unknown types.
 */
export function getContentCreditCost(formatType: string): number {
  return CONTENT_CREDIT_COSTS[formatType.toLowerCase() as ContentFormatType] ?? 1
}

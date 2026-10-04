import 'server-only'

import type { AutoVideoPlan } from '@/lib/ai/ai-video-auto-contracts'

export interface AutoVideoRouterImage {
  base64: string
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
}
import {
  deterministicAutoVideoPlan,
  type AutoVideoModelAvailability,
} from '@/lib/ai/ai-video-auto-plan'

/** Files pick the job. The preference list picks the model. Gemini is not asked. */
export async function routeAutoVideoPlan(
  rawInputs: unknown,
  availability: AutoVideoModelAvailability,
): Promise<AutoVideoPlan> {
  return deterministicAutoVideoPlan(rawInputs, availability)
}

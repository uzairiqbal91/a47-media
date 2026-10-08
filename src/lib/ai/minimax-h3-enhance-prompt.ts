import fs from 'fs'
import path from 'path'
import { AI_VIDEO_MODELS, isValidModelId } from '@/lib/ai/ai-video-models'

let guideCache: string | null = null

/**
 * Distilled H3 guide. The official MiniMax texts stay on Hugging Face; this file
 * is our wording (see the source line in the asset). Do not relocate the asset.
 */
function loadMinimaxH3Guide(): string {
  if (!guideCache) {
    const guidePath = path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', 'minimax-h3-prompt-guide.md')
    guideCache = fs.readFileSync(guidePath, 'utf-8')
  }
  return guideCache
}

export type MinimaxH3EnhanceMode = 'text' | 'first-frame' | 'first-last' | 'last-frame' | 'reference'

export function minimaxH3EnhanceMode(input: {
  model: string
  references?: Array<{ role?: unknown }>
}): MinimaxH3EnhanceMode {
  if (input.model === 'minimax-h3-max-reference') return 'reference'
  const roles = new Set(
    (input.references ?? []).map(ref => (typeof ref.role === 'string' ? ref.role : '')),
  )
  if (roles.has('first_frame') && roles.has('last_frame')) return 'first-last'
  if (roles.has('last_frame')) return 'last-frame'
  if (roles.has('first_frame')) return 'first-frame'
  return 'text'
}

const MODE_CONTRACT: Record<MinimaxH3EnhanceMode, string> = {
  text: 'This request is text only. Start with the three fields. No picture-alignment line.',
  'first-frame': 'A first frame is attached. Put the 0.00-second Picture 1 line first, then a blank line, then the three fields. Move forward from that picture. Do not recast the person or the room.',
  'first-last': 'A first frame and a last frame are attached. Put the alignment line first (Picture 1 at 0.00, Picture 2 at the end time with two decimals), then one continuous path that lands on the last picture.',
  'last-frame': 'Only a last frame is attached. Put the alignment line first, placing that picture at the end time. Open on a plausible earlier moment and arrive on the picture.',
  reference: 'This is the Reference block. Write all six sections. Cite uploads as Subject, Picture, Video, and Audio. Do not use the three-field-only shape.',
}

export function buildMinimaxH3EnhanceSystemPrompt(
  model: string,
  charLimit: number,
  mode: MinimaxH3EnhanceMode,
): string {
  const guide = loadMinimaxH3Guide()
  const label = isValidModelId(model) ? AI_VIDEO_MODELS[model].label : 'MiniMax H3 Max'

  return `You are an expert video prompt engineer for ${label} by MiniMax.

<minimax_h3_guide>
${guide}
</minimax_h3_guide>

## Your contract
${MODE_CONTRACT[mode]}
Native audio is always on. fal will not expand this prompt, so the sound fields have to be in the text you return.
Preserve the person's intent. Do not invent a plot they did not ask for. Do not use Seedance or Wan reference tokens.

## Output
Return ONLY the enhanced prompt text, under ${charLimit} characters. No explanations, no markdown fences, no quotes around the whole prompt.`
}

/**
 * AI-driven angle selection for automation runs.
 * Uses a lightweight AI call to pick the best angle aligned with the House Lens.
 */

import { callOpenRouter, parseAIResponse } from '@/lib/ai'
import { lensPromptWithoutConstraints } from '@/lib/lens/writer-constraints'

/**
 * Ask AI to select the best angle from a generated angle menu
 * based on alignment with the user's House Lens.
 * Returns the zero-based index of the selected angle.
 */
export async function selectBestAngle(
  anglesContent: any,
  lensMarkdown: string
): Promise<number> {
  const angleMenu = anglesContent.angle_menu || anglesContent
  const angleCount = Array.isArray(angleMenu) ? angleMenu.length : 0

  if (angleCount === 0) {
    throw new Error('No angles available to select from')
  }

  // If only one angle, select it
  if (angleCount === 1) {
    return 0
  }

  const systemPrompt = `You are an editorial AI that selects story angles based on brand voice alignment. You will be given a set of angles and a creator lens (brand voice document). Select the angle that BEST aligns with the lens's voice, audience, and editorial perspective.

Respond with ONLY a JSON object in this format: {"selected_index": <number>}
The index is zero-based.`

  const userPrompt = `
Creator Lens:
${lensPromptWithoutConstraints(lensMarkdown)}

Available Angles:
${JSON.stringify(angleMenu, null, 2)}

Select the angle (by zero-based index) that best aligns with the creator lens above.
`.trim()

  const response = await callOpenRouter(systemPrompt, userPrompt, {
    temperature: 0.3,
    maxTokens: 128,
    responseFormat: { type: 'json_object' },
    tag: 'automation.angle-select',
  })

  const parsed = parseAIResponse(response)
  if (!parsed) {
    console.warn('[AngleSelector] Failed to parse AI response — defaulting to 0')
    return 0
  }

  const index = parsed.selected_index
  if (typeof index !== 'number' || index < 0 || index >= angleCount) {
    console.warn('[AngleSelector] Invalid index from AI:', index, '— defaulting to 0')
    return 0
  }

  return index
}

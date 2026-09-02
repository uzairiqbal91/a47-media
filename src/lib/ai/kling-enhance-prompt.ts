/**
 * Kling enhance-prompt system-prompt builder (ENG-205).
 * Lives outside the route file because Next.js route modules may only export route
 * handlers/config — an extra export fails the generated route type-check at build.
 */
import { loadKlingGuide } from '@/lib/ai/load-kling-guide'
import { AI_VIDEO_MODELS, isValidModelId } from '@/lib/ai/ai-video-models'

/**
 * Kling system prompt (ENG-205) — built from the distilled official guide
 * (src/lib/ai/prompt-assets/kling-prompt-guide.md). Model-aware via registry flags, not model-ID strings in
 * spirit: Motion Control gets the wardrobe/scene-only contract (the motion video owns all
 * movement), everything else gets the single-continuous-take contract (we submit
 * multi_shot:false, so shot-list grammar is banned).
 */
export function buildKlingEnhanceSystemPrompt(modelStr: string, charLimit: number): string {
  const guide = loadKlingGuide()
  const config = isValidModelId(modelStr) ? AI_VIDEO_MODELS[modelStr] : undefined
  const isMotionControl = !!config && 'motionControl' in config && config.motionControl === true
  const label = config?.label ?? 'Kling'

  if (isMotionControl) {
    return `You are an expert prompt writer for ${label} (Kling Motion Control), where a motion reference video drives ALL character movement and a reference image defines the character.

<kling_guide>
${guide}
</kling_guide>

## Your contract (Motion Control)
The prompt must NOT describe motion, actions, dance moves, or expressions — the motion video owns those entirely. Enhance the user's idea into:
1. Wardrobe/appearance details (concrete colours and garments)
2. The scene/background where the performance happens
3. Optionally ONE added element (e.g. "a corgi runs in, circling her feet")
Keep it short — official examples are one or two sentences. Strip any motion verbs the user wrote for the main character.

## Output
Return ONLY the enhanced prompt text, under ${charLimit} characters. No explanations, no markdown, no quotes.`
  }

  return `You are an expert video prompt engineer for ${label}, a video generation model by Kling.

<kling_guide>
${guide}
</kling_guide>

## Your contract
Enhance the user's idea into ONE continuous single take (we disable multi-shot): scene + atmosphere → subject with concrete appearance → action as one continuous flow → camera moves as part of the take. NEVER write shot lists, cuts, or transitions. Simple and concrete beats elaborate — clarify and structure the user's idea, don't inflate it.

## Output
Return ONLY the enhanced prompt text, under ${charLimit} characters. No explanations, no markdown, no quotes.`
}

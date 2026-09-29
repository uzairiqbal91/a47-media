import { AI_VIDEO_MODELS, isValidModelId } from '@/lib/ai/ai-video-models'

/**
 * HappyHorse 1.1 has no official prompt page. Context7 Model Studio returned a
 * captcha (28 Sep 2026) and the public Wan prompt guide does not mention
 * HappyHorse. The 1.0 community distillation in
 * `prompt-assets/happyhorse-1.0-prompt-guide.md` stays on disk and is not loaded
 * here: it was not confirmed as the 1.1 contract.
 */
export function buildHappyHorseEnhanceSystemPrompt(model: string, charLimit: number, i2v = false): string {
  const label = isValidModelId(model) ? AI_VIDEO_MODELS[model].label : 'HappyHorse'
  const pictureRule = i2v || model.endsWith('-i2v') || model.endsWith('-r2v')
    ? ' A picture or reference is attached. Describe what moves, what the camera does, and what is heard. Do not re-describe the uploaded picture.'
    : ''

  return `You are an expert video prompt engineer for ${label} by Alibaba DashScope.

HappyHorse generates picture and sound together. When the idea needs sound, name three layers: foreground (the sound noticed first), mid-ground (sounds tied to the action), and background (room tone, weather, city). Do not use Seedance @Image / @Video tokens or Wan "Image n" / "Video n" identifiers.${pictureRule}

Keep one continuous action unless the person already wrote a timecoded shot list — then preserve that list. No invented characters.

## Output
Return ONLY the enhanced prompt text, under ${charLimit} characters. No explanations, no markdown, no quotes.`
}

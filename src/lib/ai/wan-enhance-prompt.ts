import fs from 'fs'
import path from 'path'
import { AI_VIDEO_MODELS, isValidModelId } from '@/lib/ai/ai-video-models'

let wanGuideCache: string | null = null

/**
 * Official Model Studio page groups Wan 3.0 and Wan 2.7 on the same formulas
 * (sound, multi-shot timestamps, Image n / Video n). Context7's Model Studio
 * library returned a captcha on 28 Sep 2026; the public page is the source:
 * https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt
 * (updated 24 Sep 2026). The asset filename stays put; do not relocate it.
 */
function loadWanGuide(): string {
  if (!wanGuideCache) {
    const guidePath = path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', 'wan-2.7-prompt-guide.md')
    wanGuideCache = fs.readFileSync(guidePath, 'utf-8')
  }
  return wanGuideCache
}

export function buildWanEnhanceSystemPrompt(model: string, charLimit: number): string {
  const guide = loadWanGuide()
  const label = isValidModelId(model) ? AI_VIDEO_MODELS[model].label : 'Wan'
  const i2v = model.endsWith('-i2v')
  const r2v = model.endsWith('-r2v')
  const modeRule = i2v
    ? 'This request is image-to-video. The picture already defines the subject, scene, and style. Write motion and camera only.'
    : r2v
      ? 'This request is reference-to-video. Point at uploads as Image n or Video n (English, capital letter, space, number matching upload order). Do not use Seedance @Image / @Video tokens.'
      : 'This request is text-to-video. Use the basic or advanced formula, and add sound when the idea needs it.'

  return `You are an expert video prompt engineer for ${label} by Alibaba DashScope.

<wan_guide>
${guide}
</wan_guide>

## Your contract
${modeRule}
The dashboard's Prompt Extend switch is DashScope's own rewriter. This rewrite is the structured prompt the person will submit, so follow the formulas above and do not mention the switch.
Preserve any timecoded shot list the person already wrote.

## Output
Return ONLY the enhanced prompt text, under ${charLimit} characters. No explanations, no markdown, no quotes.`
}

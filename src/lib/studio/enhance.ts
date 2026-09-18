/**
 * "Enhance my prompt" (ENG-721): one rewrite per model, grounded in that model's prompt guide.
 *
 * Seedance and Kling reuse the guides the dashboard generators already ship; Grok Imagine gets
 * its own. The rewrite keeps the person's subject and adds the camera, light, pacing and sound
 * detail the chosen model responds to. Settings (shape, length, quality) stay settings — the
 * model is told what they are so it never writes them into the prompt.
 */

import fs from 'fs'
import path from 'path'
import { callOpenRouter, HAIKU_MODEL } from '@/lib/ai/openrouter'
import { loadKlingGuide } from '@/lib/ai/load-kling-guide'
import { loadSeedanceGuide } from '@/lib/ai/load-seedance-guide'
import type { StudioModel, StudioOptions } from './models'

let grokGuideCache: string | null = null
function loadGrokGuide(): string {
  if (!grokGuideCache) {
    const guidePath = path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', 'grok-imagine-2.0-prompt-guide.md')
    grokGuideCache = fs.readFileSync(guidePath, 'utf-8')
  }
  return grokGuideCache
}

function guideFor(model: StudioModel): string {
  switch (model.guide) {
    case 'seedance':
      return loadSeedanceGuide('2.5')
    case 'kling':
      return loadKlingGuide()
    case 'grok':
      return loadGrokGuide()
    default:
      return 'No model-specific guide. Write one concrete, visual, plainly worded description.'
  }
}

export function buildEnhanceSystemPrompt(model: StudioModel, options: StudioOptions, hasReference: boolean, hasStartFrame: boolean): string {
  const settings = Object.entries(options)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ')
  const medium = model.kind === 'video' ? 'a short video clip' : 'a single still image'
  return [
    `You rewrite rough ideas into strong generation prompts for ${model.title}, which makes ${medium}.`,
    `Return ONLY the rewritten prompt as plain text. No preamble, no quotes, no bullet points, no explanation.`,
    ``,
    `Rules that never bend:`,
    `- Keep the person's subject, setting and intent exactly. Add detail; never swap the idea.`,
    `- Do not add named real people, brands, logos or text overlays the person did not ask for.`,
    `- Stay under ${model.promptMaxChars} characters. Prefer ${model.kind === 'video' ? '60 to 140' : '40 to 90'} words.`,
    `- The settings below are already chosen in the interface. Never write them into the prompt: ${settings || 'none'}.`,
    hasStartFrame
      ? `- A start picture is attached. Describe the MOTION and what changes from that picture, not the picture itself.`
      : '',
    hasReference
      ? `- Reference pictures are attached. Refer to their subject as "the person/product in the reference" rather than re-describing them.`
      : '',
    ``,
    `Model guide for ${model.title}:`,
    `<guide>`,
    guideFor(model),
    `</guide>`,
  ]
    .filter((line) => line !== '')
    .join('\n')
}

export async function enhancePrompt(args: {
  model: StudioModel
  prompt: string
  options: StudioOptions
  hasReference: boolean
  hasStartFrame: boolean
}): Promise<string> {
  const system = buildEnhanceSystemPrompt(args.model, args.options, args.hasReference, args.hasStartFrame)
  const user = `Rough idea:\n${args.prompt.trim()}`
  const rewritten = await callOpenRouter(system, user, {
    model: HAIKU_MODEL,
    temperature: 0.6,
    maxTokens: 700,
    timeout: 45_000,
    tag: 'studio.enhance-prompt',
  })
  const cleaned = rewritten.trim().replace(/^["'`]+|["'`]+$/g, '').trim()
  if (!cleaned) throw new Error('The rewrite came back empty.')
  return cleaned.length > args.model.promptMaxChars ? cleaned.slice(0, args.model.promptMaxChars) : cleaned
}

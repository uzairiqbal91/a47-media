import { callOpenRouter } from '@/lib/ai'
import { VIDEO_PROMPT_MAX_CHARS } from '@/types/story-studio'
import { loadRenderGuide } from './render-prompt-guides'
import { bindSeedanceReferences, type ImageRef } from './seedance-reference-binding'

// Model-aware motion-prompt optimization at render. The storyboard writes prompts
// model-agnostically; here — where the model + reference order are known — we
// rewrite per the chosen model's prompt guide:
//   • Seedance 2.0 (flat content[]) → bind references via @Image N in the body.
//   • HappyHorse / Wan (DashScope)  → refs bind structurally via the media array,
//     so we only sharpen subject/camera/motion (+ audio for HappyHorse).
// Always falls back to a safe prompt (deterministic @Image N map for Seedance,
// raw prompt otherwise) so a model/LLM hiccup never blocks a render.

function describe(r: ImageRef): string {
  switch (r.kind) {
    case 'first_frame': return 'the opening keyframe (first frame of the shot)'
    case 'last_frame': return "the closing frame — the shot must END exactly on this image (continuous handoff to the next shot)"
    case 'motion_board': return 'the motion board (storyboard pose-sheet; follow its staging/movement, ignore its sketch styling)'
    case 'character': return `${r.label} — a character; keep this exact person (face, hair, wardrobe) identical`
    case 'environment': return `${r.label} — the environment; keep this location consistent`
    default: return `${r.label} — a style/reference asset`
  }
}

function clamp(out: string): string {
  const t = out.trim().replace(/^```[a-z]*\n?|\n?```$/g, '').trim()
  return t.length > VIDEO_PROMPT_MAX_CHARS ? t.slice(0, VIDEO_PROMPT_MAX_CHARS) : t
}

export async function optimizeRenderPrompt(
  model: string, // API model id (StoryRenderModel, or 'wan2.7-i2v' for a continuous Wan seam)
  videoPrompt: string,
  imageRefs: ImageRef[], // ordered: keyframe first, then references (Seedance @Image order)
): Promise<string> {
  try {
    const guide = loadRenderGuide(model)
    if (model === 'seedance-2-0') {
      const refMap = imageRefs.map((r, i) => `@Image ${i + 1} = ${describe(r)}`).join('\n')
      const system = `${guide}\n\n---\nTASK: rewrite the motion prompt below for Seedance 2.0 R2V. Bind every subject to its reference using the @Image N mapping provided. Keep the timecoded beats and the described motion EXACTLY — only (1) replace subject mentions with "@Image N (name)" where they correspond, (2) add a referential noun in parentheses after each @Image N, and (3) append a short anti-distortion/high-quality fallback. Preserve any trailing "Sound:" and "Avoid:" lines verbatim. Output ONLY the rewritten prompt, no preamble.`
      const user = `REFERENCE MAP (order matches the generation's images):\n${refMap}\n\nMOTION PROMPT:\n"""\n${videoPrompt}\n"""`
      return clamp(await callOpenRouter(system, user, { temperature: 0.3, maxTokens: 2000, timeout: 40_000 }))
    }
    // DashScope models — references bind via the media array; optimize wording only.
    const refList = imageRefs.filter(r => r.kind !== 'first_frame').map(r => `${r.label} (${r.kind})`).join(', ') || 'none'
    const audioNote = model.startsWith('happyhorse') ? ' Add layered audio direction (foreground / mid-ground / background) where it strengthens the shot.' : ''
    const system = `${guide}\n\n---\nTASK: rewrite the motion prompt below for ${model}. The keyframe + reference images (${refList}) bind identity and scene automatically — do NOT re-describe their static contents. Keep the timecoded beats and the described motion EXACTLY; only sharpen subject/camera/motion clarity per the guide.${audioNote} Preserve any trailing "Sound:" and "Avoid:" lines verbatim. Output ONLY the rewritten prompt, no preamble.`
    const user = `MOTION PROMPT:\n"""\n${videoPrompt}\n"""`
    return clamp(await callOpenRouter(system, user, { temperature: 0.3, maxTokens: 1800, timeout: 40_000 }))
  } catch (err) {
    console.error(`[story-studio] prompt optimize failed for ${model} — using fallback:`, err)
    return model === 'seedance-2-0' ? bindSeedanceReferences(videoPrompt, imageRefs) : videoPrompt
  }
}

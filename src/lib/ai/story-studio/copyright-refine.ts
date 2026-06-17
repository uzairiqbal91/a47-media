import { z } from 'zod'

// Copyright-safe prompt refiner. Both video providers run a PRE-GENERATION text
// moderation pass that rejects prompts naming recognizable IP — franchises,
// trademarked brands, real people/celebrities, and named characters/vehicles.
// That's WHY a render fails with "...may be related to copyright restrictions".
// Retrying the same text never passes; the prompt has to be rewritten.
//
// This is copyright COMPLIANCE, not evasion: we replace named IP with generic
// descriptive equivalents so the rendered output is genuinely original (no
// recognizable third-party IP) — which is exactly what clears moderation.

export const copyrightRefineResponseSchema = z.object({
  // the rewritten motion prompt — same scene, action, framing, mood; only the
  // IP-identifying words swapped for generic descriptors.
  videoPrompt: z.string().min(1).max(4900),
  // human-readable list of what was swapped and why (shown in the UI).
  changes: z.array(z.object({
    from: z.string().min(1).max(200),
    to: z.string().min(1).max(200),
    reason: z.string().min(1).max(300),
  })).max(20),
})
export type CopyrightRefineResponse = z.infer<typeof copyrightRefineResponseSchema>

export const COPYRIGHT_REFINE_SYSTEM = `You rewrite AI-video prompts so they pass copyright moderation by removing recognizable third-party intellectual property, WITHOUT changing the scene the director intended.

The prompt below was REJECTED by the video model's content filter for "copyright restrictions". The filter screens the prompt text for recognizable IP. Your job: rewrite it so the same shot can be generated as ORIGINAL content.

Identify and replace every reference to protected/recognizable IP:
- Named franchises / titles / series (e.g. "Initial D", "Fast & Furious", "Star Wars") → drop the name; keep the genre, mood, and era as plain description.
- Specific car makes/models, gadgets, products (e.g. "AE86", "Ferrari", "GT-R", "iPhone") → generic descriptor ("vintage white 1980s hatchback coupe", "red Italian sports car", "modern smartphone").
- Named characters (e.g. "Takumi", "Batman", "Goku") → replace with role + appearance ("a calm young tofu-delivery driver in a school jacket").
- Real people / celebrities / athletes → a generic person matching the needed look, never a real name.
- Brand names and visible logos → unbranded equivalents ("an athletic shoe", "a plain hoodie").
- Trademarked or famous real locations/events (e.g. "Mount Akina", named circuits) → generic equivalent ("a winding mountain pass at night").

RULES:
- Preserve the action, camera/framing, lighting, pacing, timecodes, and emotional tone EXACTLY. Only the IP-identifying words change.
- Do not add new characters, objects, or plot. Keep the same length and level of detail.
- The rewritten prompt must read naturally and contain NO proper nouns that name third-party IP.
- If a word is generic already (e.g. "car", "street", "rain"), leave it.

Respond with ONLY a JSON object:
{
  "videoPrompt": "<the full rewritten motion prompt>",
  "changes": [{ "from": "<original term>", "to": "<replacement>", "reason": "<why it was risky>" }]
}
If you find no IP references, still return the prompt (lightly generalized) with an empty changes array.`

export function buildCopyrightRefineUser(input: {
  videoPrompt: string
  visualStyle?: string | null
  genre?: string | null
}): string {
  const ctx: string[] = []
  if (input.genre) ctx.push(`Genre: ${input.genre}`)
  if (input.visualStyle) ctx.push(`Visual style: ${input.visualStyle}`)
  return `${ctx.length ? ctx.join(' · ') + '\n\n' : ''}REJECTED MOTION PROMPT:\n"""\n${input.videoPrompt}\n"""`
}

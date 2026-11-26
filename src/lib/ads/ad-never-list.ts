/**
 * ENG-2268 (ENG-2015 item 1) — the shared "never" list. It goes with every ad video request, from
 * `make_ad` and from `plan_ad` → `start_video`, as the video request's `negativePrompt`. A model with a
 * `negative_prompt` field gets it there; Seedance and the other models without one get it folded into
 * the prompt as an `Avoid:` line at submit (`seedancePromptWithNegatives`, `foldNegativeIntoPrompt`).
 *
 * Staff edit the list here, in code review. ENG-2006's staff-approved universal ad lessons do not exist
 * yet (its lessons are per brand, and their bans are caption patterns); when they do, their bans join
 * this list in `withAdNeverList`. The list does not change the price: a video is priced on its length,
 * size and model, never on its prompt text.
 */

export const AD_NEVER_LIST = [
  'warped or deformed hands',
  'extra or missing fingers',
  'distorted or melting faces',
  // ENG-2360: the pack, never what comes out of it. "A melting product" kept a lip jelly a solid ball.
  'a pack, bottle, tube or solid product that melts, warps or changes shape',
  'a product label or packaging that changes between shots',
  'gibberish or garbled text',
  'plastic or waxy skin',
  'a glossy stock-footage look',
  'flicker',
] as const

/**
 * Items the list no longer has. A saved plan from before still carries them in its negative prompt:
 * they are taken out like the list's own, so a retired ban never comes back as the caller's item.
 */
const AD_NEVER_RETIRED = ['a melting, warping or shape-shifting product'] as const

/** The never list as one negative prompt. */
export const AD_NEVER_PROMPT = AD_NEVER_LIST.join(', ')

/** Every video model's negative prompt cap (`maxNegativePromptChars`) and `start_video`'s own. */
const NEGATIVE_MAX = 500

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The caller's own items: the list's items taken out first (one of them has a comma), then split. */
function itemsOf(text: string): string[] {
  const rest = [...AD_NEVER_LIST, ...AD_NEVER_RETIRED].reduce((out, item) => out.replace(new RegExp(escape(item), 'gi'), ','), text)
  return rest.split(/[,;\n]+/).map((item) => item.trim().replace(/\.+$/, '')).filter(Boolean)
}

/**
 * The never list plus the caller's own negative prompt, each item once. The never list always goes
 * whole; the caller's items follow in their order while they fit under the 500-character cap.
 */
export function withAdNeverList(negative?: string | null): string {
  const items: string[] = [...AD_NEVER_LIST]
  const seen = new Set(items.map((item) => item.toLowerCase()))
  let length = AD_NEVER_PROMPT.length
  for (const item of itemsOf(negative ?? '')) {
    const key = item.toLowerCase()
    if (seen.has(key) || length + 2 + item.length > NEGATIVE_MAX) continue
    seen.add(key)
    items.push(item)
    length += 2 + item.length
  }
  return items.join(', ')
}

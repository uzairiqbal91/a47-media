/**
 * Paper-Explainer still generation with the art-direction lock (U6).
 *
 * For each non-text cut, generate a GPT Image 2 still with `STYLE_PREAMBLES[cut.style]` prepended
 * (the ink-engraving / collage lock, KTD5) — reusing the credit-safe `generateStoryImage` (per-image
 * charge/refund). These stills are the CONTACT SHEET the user approves BEFORE any Seedance spend
 * (the H-checkpoint). Concurrency-bounded so parallel image calls stay under the per-user limit.
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U6).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { generateStoryImage } from '@/lib/story-studio/generate-image'
import { STYLE_PREAMBLES, type PaperCut, type PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

const STILL_CONCURRENCY = 3
/** generateStoryImage hard-caps the prompt at 1000 chars — enforce here so we never trip it. */
const MAX_PROMPT_CHARS = 1000

export interface PaperStill {
  cutId: string
  url: string
}

export interface GeneratePaperStillsResult {
  stills: PaperStill[]
  /** one line per cut whose still failed (the reel proceeds; the contact sheet flags the gap). */
  warnings: string[]
}

/** The style preamble + the cut's subject line, capped to the image model's prompt limit. */
export function buildStillPrompt(cut: PaperCut): string {
  const preamble = cut.style === 'text' ? '' : STYLE_PREAMBLES[cut.style]
  return `${preamble} ${cut.imagePrompt ?? ''}`.trim().slice(0, MAX_PROMPT_CHARS)
}

/** Cuts that need their OWN still: a non-text tier with an imagePrompt that doesn't reuse another. */
export function stillCuts(cutSheet: PaperCutSheet): PaperCut[] {
  return cutSheet.cuts.filter((c) => c.tier !== 'text' && !!c.imagePrompt && !c.reuseStill)
}

export interface GeneratePaperStillsInput {
  cutSheet: PaperCutSheet
  publisherId: string
  serviceClient: SupabaseClient
}

export async function generatePaperStills(input: GeneratePaperStillsInput): Promise<GeneratePaperStillsResult> {
  const { cutSheet, publisherId, serviceClient } = input
  const toRender = stillCuts(cutSheet)

  type StillResult = { ok: true; still: PaperStill } | { ok: false; warning: string }
  const results = new Array<StillResult>(toRender.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const i = cursor++
      if (i >= toRender.length) return
      const cut = toRender[i]
      try {
        const { imageUrl } = await generateStoryImage({
          userId: publisherId,
          prompt: buildStillPrompt(cut),
          description: `Paper-explainer still ${cut.id}`,
          aspectRatio: '9:16',
          supabase: serviceClient,
          serviceClient,
        })
        results[i] = { ok: true, still: { cutId: cut.id, url: imageUrl } }
      } catch (err) {
        results[i] = { ok: false, warning: `${cut.id}: ${err instanceof Error ? err.message : 'still failed'}` }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(STILL_CONCURRENCY, toRender.length) }, worker))

  const stills: PaperStill[] = []
  const warnings: string[] = []
  for (const r of results) {
    if (r.ok) stills.push(r.still)
    else warnings.push(r.warning)
  }
  return { stills, warnings }
}

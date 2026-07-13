/**
 * Paper-Explainer Seedance hero clips (U7).
 *
 * For each seedance-tier cut, animate its approved still via Seedance 2.0 i2v (the still is the
 * first frame; `cut.motionPrompt` drives the element-action). Reuses the reel's credit-safe
 * `submitClipRow` (charge on submit, refund on failure) + `routeShot`. Runs AFTER the contact-sheet
 * approval, so only the ≤9 hero beats spend Seedance credits. `generateAudio:false` — the clip is
 * silent under the VO. The 10 fps stepped decimation is a LOCAL handover step (U8), not here.
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U7).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { routeShot, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { submitClipRow } from '@/lib/ai/reel/generate-broll'
import type { PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

const SEEDANCE_MODEL: StoryRenderModel = 'seedance-2-0'
const CLIP_CONCURRENCY = 3
/** Seedance clip-length bounds (seconds). */
const MIN_CLIP_SEC = 4
const MAX_CLIP_SEC = 15

export interface PaperClip {
  cutId: string
  generationId: string
}

export interface GeneratePaperClipsResult {
  clips: PaperClip[]
  warnings: string[]
}

function clampDuration(sec: number): number {
  return Math.max(MIN_CLIP_SEC, Math.min(MAX_CLIP_SEC, Math.round(sec)))
}

export interface GeneratePaperClipsInput {
  cutSheet: PaperCutSheet
  /** cutId → approved still url. A reuseStill cut animates the still of the cut it points at. */
  stillsByCutId: Record<string, string>
  publisherId: string
  serviceClient: SupabaseClient
}

export async function generatePaperClips(input: GeneratePaperClipsInput): Promise<GeneratePaperClipsResult> {
  const { cutSheet, stillsByCutId, publisherId, serviceClient } = input
  const seedanceCuts = cutSheet.cuts.filter((c) => c.tier === 'seedance' && !!c.motionPrompt)

  type ClipResult = { ok: true; clip: PaperClip } | { ok: false; warning: string }
  const results = new Array<ClipResult>(seedanceCuts.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const i = cursor++
      if (i >= seedanceCuts.length) return
      const cut = seedanceCuts[i]
      const stillUrl = stillsByCutId[cut.reuseStill ?? cut.id]
      if (!stillUrl) {
        results[i] = { ok: false, warning: `${cut.id}: no approved still to animate` }
        continue
      }
      try {
        const route = routeShot(
          {
            durationSec: clampDuration(cut.endS - cut.startS),
            keyframeUrl: stillUrl,
            referenceUrls: [],
            generateAudio: false,
            aspectRatio: '9:16',
          },
          SEEDANCE_MODEL,
        )
        const generationId = await submitClipRow({ serviceClient, publisherId, route, prompt: cut.motionPrompt! })
        results[i] = { ok: true, clip: { cutId: cut.id, generationId } }
      } catch (err) {
        results[i] = { ok: false, warning: `${cut.id}: ${err instanceof Error ? err.message : 'clip failed'}` }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CLIP_CONCURRENCY, seedanceCuts.length) }, worker))

  const clips: PaperClip[] = []
  const warnings: string[] = []
  for (const r of results) {
    if (r.ok) clips.push(r.clip)
    else warnings.push(r.warning)
  }
  return { clips, warnings }
}

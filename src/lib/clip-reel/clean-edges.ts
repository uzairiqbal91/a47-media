/**
 * ENG-1317 — a watched window's edges, moved onto clean breaks: the words around it are transcribed
 * (Whisper, word by word: true times, unlike the watching model's clock) and the scene changes near its
 * edges are found (ffmpeg), then {@link cleanWindow} places both edges.
 *
 * The breaks found are kept with the clip (`analysis.breaks`, in the video's own time), so a later
 * step that moves or shortens the window (a clutter trim, a carousel page, a reel's time limit) places
 * its edge on them too, with no second transcript.
 *
 * Anything failing keeps the window it was given: the clip is still made, as before.
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

import { clipBreaks, cleanWindow, type StoredBreaks } from './clip-edges'
import type { ReelCostRef } from './reel-watch'
import { transcribeReelWindow, type SpokenWord } from './reel-subtitles'
import { sceneCutsNear } from './scene-cuts'

/** How far past the window's edges the words are transcribed, so a sentence can finish. */
const TRANSCRIBE_MARGIN_SECONDS = 10

export async function cleanEdgesOf(params: {
  service: SupabaseClient
  workspaceId: string
  actorUserId: string | null
  videoPath: string
  /** The video's usable length: its end, or where its outro starts. */
  duration: number
  window: { startSeconds: number; endSeconds: number }
  min: number
  max: number
  /** A moment that must stay inside (a reel's payoff). */
  keep?: number | null
  language?: string | null
  budgetMs: number
  /** Words already heard for the whole video (in its time): no second transcript. */
  words?: readonly SpokenWord[]
}): Promise<{ window: { startSeconds: number; endSeconds: number }; breaks: StoredBreaks | null; costRefs: ReelCostRef[]; note: string | null }> {
  const costRefs: ReelCostRef[] = []
  const unchanged = { window: params.window, breaks: null, costRefs, note: null }
  const deadline = Date.now() + params.budgetMs
  const from = Math.max(0, params.window.startSeconds - TRANSCRIBE_MARGIN_SECONDS)
  const to = Math.min(params.duration, params.window.startSeconds + params.max + TRANSCRIBE_MARGIN_SECONDS)
  let words: SpokenWord[]
  if (params.words) words = params.words.filter((w) => w.start >= from && w.start < to)
  else {
    const workDir = await mkdtemp(join(tmpdir(), 'clean-edges-'))
    try {
      const heard = await transcribeReelWindow(params.service, {
        clipPath: params.videoPath,
        startSeconds: from,
        durationSeconds: to - from,
        workDir,
        workspaceId: params.workspaceId,
        ownerUserId: params.actorUserId,
        planItemId: null,
        externalId: `clean-edges:${randomUUID()}`,
        language: params.language ?? null,
        budgetMs: Math.max(5_000, params.budgetMs - 8_000),
      })
      if (heard.cost) costRefs.push(heard.cost)
      // Words not heard is not silence: with speech unknown, a scene change could cut a sentence, so
      // the window stays as it was (review of #1704).
      if (!heard.ok) {
        console.warn('[clean-edges] words not heard; the window is kept', { reason: heard.reason })
        return unchanged
      }
      words = heard.words.map((w) => ({ text: w.text, start: w.start + from, end: w.end + from }))
    } catch (error) {
      console.warn('[clean-edges] words not heard; the window is kept', { error: (error as Error).message })
      return unchanged
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  const limits = { duration: params.duration, min: params.min, max: params.max, keep: params.keep ?? null }
  // Where the edges land by the words alone: the scene changes are looked for around those places.
  const byWords = cleanWindow(params.window, clipBreaks(words, []), limits)
  const left = deadline - Date.now()
  const cuts = left > 3_000
    ? await sceneCutsNear(params.videoPath, [params.window.startSeconds, params.window.endSeconds, byWords.startSeconds, byWords.endSeconds], params.duration, Math.min(15_000, left))
    : []
  if (!words.length && !cuts.length) return unchanged
  const breaks: StoredBreaks = { from, to, ...clipBreaks(words, cuts) }
  const cleaned = cleanWindow(params.window, breaks, limits)
  const window = { startSeconds: cleaned.startSeconds, endSeconds: cleaned.endSeconds }
  return { window, breaks, costRefs, note: cleaned.moved ? `edges on clean breaks (${words.length ? 'sentences' : 'no speech'}${cuts.length ? ', scene changes' : ''})` : null }
}

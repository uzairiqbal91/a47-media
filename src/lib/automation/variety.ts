/**
 * ENG-2396 — the per-automation "variety" switch: generate a fresh idea/episode each run.
 *
 * Without it, recurring automations repeat the same concept. With it on, each run invents a new
 * idea, and recent runs' concepts are taken into account so ideas don't repeat.
 *
 * Story video automations turn variety on by default (create/update set the flag).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { recentReelHooks } from '@/lib/ads/reel-line-writer'

/** Stored on `automations.selection_criteria`. Only `true` turns it on. */
export const VARIETY_KEY = 'variety'

export function isVariety(selectionCriteria: unknown): boolean {
  return Boolean(
    selectionCriteria
    && typeof selectionCriteria === 'object'
    && (selectionCriteria as Record<string, unknown>)[VARIETY_KEY] === true,
  )
}

/**
 * The note appended to the operator's instruction on every run of a variety automation, for the
 * agent. It tells the agent to generate a fresh concept each time and avoid repeating recent runs.
 */
export const VARIETY_NOTE =
  'Generate a fresh idea or episode concept for this run. Take recent runs into account and avoid repeating the same concepts.'

export const RECENT_CONCEPTS_LIMIT = 8

/** One recent run's concept/caption/title, for the variety prompt. */
export type RecentRunConcept = {
  kind: 'hook' | 'caption' | 'title' | 'prompt'
  text: string
}

/**
 * Load recent concepts for this automation (and its brand) so variety can avoid repeats.
 * Never throws. A failed read returns an empty list.
 */
export async function loadRecentRunConcepts(
  client: SupabaseClient,
  input: { workspaceId: string; automationId?: string | null },
): Promise<RecentRunConcept[]> {
  const concepts: RecentRunConcept[] = []
  const seen = new Set<string>()

  const push = (kind: RecentRunConcept['kind'], raw: string | null | undefined) => {
    const text = (raw ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return
    const key = text.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    concepts.push({ kind, text: text.slice(0, 240) })
  }

  try {
    if (input.automationId) {
      // Post automations: agent turns stamped with this automation id.
      const { data: tasks } = await client
        .from('agent_tasks')
        .select('input, result_summary')
        .eq('input->>automationId', input.automationId)
        .order('created_at', { ascending: false })
        .limit(RECENT_CONCEPTS_LIMIT)
      for (const row of tasks ?? []) {
        const record = row as { input?: unknown; result_summary?: unknown }
        push('caption', typeof record.result_summary === 'string' ? record.result_summary : null)
        const taskInput = record.input && typeof record.input === 'object'
          ? record.input as { instruction?: unknown; title?: unknown }
          : null
        push('title', typeof taskInput?.title === 'string' ? taskInput.title : null)
      }
    }

    // Story/ad videos: brand's recent episode concepts, prompts, and hook beats.
    // `ai_video_generations` has no title column — story episodes live on `options.storyEpisode`.
    const { data: videos } = await client
      .from('ai_video_generations')
      .select('prompt, options')
      .eq('client_workspace_id', input.workspaceId)
      .order('created_at', { ascending: false })
      .limit(RECENT_CONCEPTS_LIMIT)
    for (const row of videos ?? []) {
      const record = row as { prompt?: unknown; options?: unknown }
      const options = record.options && typeof record.options === 'object'
        ? record.options as {
          adCaptions?: { beats?: unknown }
          storyEpisode?: { title?: unknown; summary?: unknown; beats?: unknown }
        }
        : null
      const episode = options?.storyEpisode
      if (episode && typeof episode === 'object') {
        push('title', typeof episode.title === 'string' ? episode.title : null)
        push('prompt', typeof episode.summary === 'string' ? episode.summary : null)
        if (Array.isArray(episode.beats)) {
          for (const beat of episode.beats) {
            if (typeof beat === 'string') push('hook', beat)
          }
        }
      }
      push('prompt', typeof record.prompt === 'string' ? record.prompt : null)
      const beats = options?.adCaptions?.beats
      if (Array.isArray(beats)) {
        const hook = beats.find((beat) => (beat as { role?: unknown } | null)?.role === 'hook') as { text?: unknown } | undefined
        push('hook', typeof hook?.text === 'string' ? hook.text : null)
      }
    }

    // Brand-wide recent Reel hooks (shared helper already used by make_ad).
    const hooks = await recentReelHooks(client, input.workspaceId)
    for (const hook of hooks.slice(0, RECENT_CONCEPTS_LIMIT)) push('hook', hook)
  } catch (error) {
    console.error('[automation/variety] recent concepts were not read', {
      workspaceId: input.workspaceId,
      automationId: input.automationId,
      reason: error instanceof Error ? error.message : 'unknown',
    })
  }

  // Titles first: one story video adds a title, a summary and several beats, so without this the
  // list would only remember the last episode or two. Stable sort keeps newest-first inside each kind.
  const rank = (kind: RecentRunConcept['kind']) => (kind === 'title' ? 0 : 1)
  return [...concepts].sort((a, b) => rank(a.kind) - rank(b.kind)).slice(0, RECENT_CONCEPTS_LIMIT)
}

/** Format recent concepts as a short block the agent / story runner can avoid. */
export function formatRecentConceptsNote(concepts: readonly RecentRunConcept[]): string {
  if (concepts.length === 0) return VARIETY_NOTE
  const lines = concepts.map((concept, index) => `${index + 1}. ${concept.text}`)
  return `${VARIETY_NOTE}\n\nRecent concepts to avoid repeating:\n${lines.join('\n')}`
}

export function withVarietyNote(instruction: string, concepts: readonly RecentRunConcept[] = []): string {
  return `${instruction}\n\n${formatRecentConceptsNote(concepts)}`
}

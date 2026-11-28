/**
 * ENG-2423 — invent one concrete story episode before Seedance runs.
 *
 * Seedance is told the episode (title, beats, characters, lines), not asked to invent one.
 * Recent concepts + never-say are checked in the writer prompt; the saved title feeds variety.
 */

import { extractParsableJsonObject } from '@/lib/ai/extract-json-object'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { CAPTION_FIT_MODEL, NO_REASONING } from '@/lib/ai/text-models'
import type { AdHookVoice } from '@/lib/ads/ad-hook-writer'
import { withinMs } from '@/lib/ads/reel-line-writer'
import type { RecentRunConcept } from '@/lib/automation/variety'
import { formatRecentConceptsNote } from '@/lib/automation/variety'

export const STORY_EPISODE_TIMEOUT_MS = 12_000

export type StoryEpisode = {
  title: string
  /** 3–4 short visual beats in order. */
  beats: string[]
  characters: string[]
  /** One or two short spoken/on-screen lines, optional. */
  lines: string[]
  /** One or two sentences describing the episode. */
  summary: string
}

export type InventStoryEpisodeCall = (system: string, user: string) => Promise<string>

const TITLE_MAX = 80
const BEAT_MAX = 120
const LINE_MAX = 100
const SUMMARY_MAX = 220

/**
 * Truncate without cutting mid-word. Prefers a sentence end, then a word boundary.
 * Never returns a trailing partial word.
 */
export function clipAtBoundary(text: string, max: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (cleaned.length <= max) return cleaned
  if (max <= 0) return ''
  const hard = cleaned.slice(0, max)
  const sentenceEnds = ['. ', '! ', '? ', '."', '!"', '?"']
  let bestSentence = -1
  for (const end of sentenceEnds) {
    const at = hard.lastIndexOf(end)
    if (at > bestSentence) bestSentence = at + end.trimEnd().length - 1
  }
  if (bestSentence >= Math.floor(max * 0.45)) {
    return hard.slice(0, bestSentence + 1).trim()
  }
  const space = hard.lastIndexOf(' ')
  if (space >= Math.floor(max * 0.45)) return hard.slice(0, space).trim()
  // Last resort: drop a trailing partial word if we stopped mid-token.
  if (cleaned[max] && cleaned[max] !== ' ' && !/\s/.test(cleaned[max])) {
    const back = hard.lastIndexOf(' ')
    if (back > 0) return hard.slice(0, back).trim()
  }
  return hard.trim()
}

function cleanList(values: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(values)) return []
  const out: string[] = []
  for (const value of values) {
    if (typeof value !== 'string') continue
    const clipped = clipAtBoundary(value, maxLen)
    if (!clipped) continue
    out.push(clipped)
    if (out.length >= maxItems) break
  }
  return out
}

function containsBanned(text: string, bans: readonly string[]): boolean {
  const hay = text.toLowerCase()
  return bans.some((ban) => {
    const needle = ban.replace(/\s+/g, ' ').trim().toLowerCase()
    return needle.length >= 2 && hay.includes(needle)
  })
}

function stripBanned(text: string, bans: readonly string[]): string {
  let next = text
  for (const ban of bans) {
    const needle = ban.replace(/\s+/g, ' ').trim()
    if (needle.length < 2) continue
    next = next.replace(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '').replace(/\s+/g, ' ').trim()
  }
  return next
}

/** Normalize a model reply into a StoryEpisode, or null when unusable. */
export function parseStoryEpisode(
  raw: string,
  bans: readonly string[],
): StoryEpisode | null {
  const record = extractParsableJsonObject(raw)
  if (!record) return null
  const title = typeof record.title === 'string' ? clipAtBoundary(record.title, TITLE_MAX) : ''
  const summary = typeof record.summary === 'string' ? clipAtBoundary(record.summary, SUMMARY_MAX) : ''
  const beats = cleanList(record.beats, 4, BEAT_MAX)
  const characters = cleanList(record.characters, 6, 60)
  const lines = cleanList(record.lines, 2, LINE_MAX)
  if (!title || beats.length < 3 || !summary) return null
  const blob = [title, summary, ...beats, ...characters, ...lines].join(' ')
  if (containsBanned(blob, bans)) {
    const cleanedTitle = stripBanned(title, bans)
    const cleanedSummary = stripBanned(summary, bans)
    // Drop beats that collapse to punctuation/fragments after ban stripping.
    const cleanedBeats = beats
      .map((beat) => stripBanned(beat, bans))
      .map((beat) => beat.replace(/^[\s.!?,-]+|[\s.!?,-]+$/g, '').trim())
      .filter((beat) => beat.length >= 8)
    if (!cleanedTitle || cleanedTitle.length < 3 || cleanedBeats.length < 3 || !cleanedSummary || cleanedSummary.length < 8) {
      return null
    }
    if (containsBanned([cleanedTitle, cleanedSummary, ...cleanedBeats].join(' '), bans)) return null
    return {
      title: clipAtBoundary(cleanedTitle, TITLE_MAX),
      summary: clipAtBoundary(cleanedSummary, SUMMARY_MAX),
      beats: cleanedBeats.slice(0, 4).map((beat) => clipAtBoundary(beat, BEAT_MAX)),
      characters: characters.map((name) => stripBanned(name, bans)).filter(Boolean),
      lines: lines.map((line) => stripBanned(line, bans)).filter(Boolean).map((line) => clipAtBoundary(line, LINE_MAX)),
    }
  }
  return { title, summary, beats, characters, lines }
}

/** Deterministic fallback when the model is unavailable or refuses. */
export function fallbackStoryEpisode(input: {
  instruction: string
  characters?: readonly string[] | null
  person?: string | null
  shots?: readonly string[] | null
  setting?: string | null
}): StoryEpisode {
  const theme = clipAtBoundary(input.instruction.replace(/\s+/g, ' ').trim(), 100) || 'Today\'s episode'
  const who = (input.person?.trim()
    || (input.characters?.length ? input.characters.join(' and ') : '')
    || 'the brand\'s characters').replace(/\s+/g, ' ').trim()
  const setting = input.setting?.replace(/\s+/g, ' ').trim() || 'their world'
  const fromShots = (input.shots ?? []).map((shot) => clipAtBoundary(shot, BEAT_MAX)).filter(Boolean).slice(0, 4)
  const beats = fromShots.length >= 3
    ? fromShots
    : [
      `${who} start in ${setting}.`,
      `Something unexpected happens that fits "${theme}".`,
      `${who} react and try a small fix.`,
      `They land on a warm, clear ending.`,
    ].slice(0, 4).map((beat) => clipAtBoundary(beat, BEAT_MAX))
  return {
    title: clipAtBoundary(theme, TITLE_MAX),
    summary: clipAtBoundary(`${who} in ${setting}: a short episode about ${theme}.`, SUMMARY_MAX),
    beats,
    characters: (input.characters ?? []).slice(0, 6).map((name) => clipAtBoundary(name, 60)),
    lines: [],
  }
}

function episodeSystemPrompt(): string {
  return [
    'You invent one short character-story episode for a vertical social video (about 15 seconds).',
    'Reply with JSON only: { "title": string, "summary": string, "beats": string[3-4], "characters": string[], "lines": string[0-2] }.',
    'Beats are visual actions in order. Lines are optional short spoken or on-screen words.',
    'No product pitch, shop CTA, prices, or real-person celebrity likeness.',
    'Never use any word or phrase from the never-say list.',
    'Do not repeat recent episode titles or beats.',
  ].join(' ')
}

function episodeUserPrompt(input: {
  instruction: string
  brandName?: string | null
  characters?: readonly string[] | null
  person?: string | null
  setting?: string | null
  avoid: readonly string[]
  voice?: AdHookVoice | null
  recentConcepts?: readonly RecentRunConcept[]
}): string {
  const parts = [
    `Series theme: ${input.instruction.replace(/\s+/g, ' ').trim()}`,
  ]
  if (input.brandName?.trim()) parts.push(`Brand: ${input.brandName.trim()}`)
  if (input.person?.trim()) parts.push(`Who is on screen: ${input.person.trim()}`)
  else if (input.characters?.length) parts.push(`Characters: ${input.characters.join(', ')}`)
  if (input.setting?.trim()) parts.push(`Setting: ${input.setting.trim()}`)
  if (input.voice?.sound?.trim()) parts.push(`Tone: ${clipAtBoundary(input.voice.sound, 200)}`)
  if (input.avoid.length) parts.push(`Never say or show: ${input.avoid.join('; ')}`)
  if (input.recentConcepts?.length) parts.push(formatRecentConceptsNote(input.recentConcepts))
  parts.push('Invent one fresh episode now.')
  return parts.join('\n')
}

/**
 * Ask the text model for one concrete episode. Falls back to a deterministic concept when the
 * model is missing, times out, or returns unusable JSON. Never throws.
 */
export async function inventStoryEpisode(
  input: {
    instruction: string
    brandName?: string | null
    characters?: readonly string[] | null
    person?: string | null
    setting?: string | null
    shots?: readonly string[] | null
    avoid?: readonly string[] | null
    voice?: AdHookVoice | null
    recentConcepts?: readonly RecentRunConcept[]
    workspaceId?: string | null
  },
  options: { call?: InventStoryEpisodeCall; timeoutMs?: number } = {},
): Promise<StoryEpisode> {
  const bans = [
    ...(input.avoid ?? []),
    ...(input.voice?.avoid ? [input.voice.avoid] : []),
  ].map((item) => item.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const fallback = () => fallbackStoryEpisode(input)

  if (!options.call && !process.env.OPENROUTER_API_KEY) return fallback()

  const deadline = Date.now() + (options.timeoutMs ?? STORY_EPISODE_TIMEOUT_MS)
  const call = options.call ?? ((system: string, user: string) => callOpenRouter(system, user, {
    model: CAPTION_FIT_MODEL,
    reasoning: NO_REASONING,
    temperature: 0.85,
    maxTokens: 500,
    timeout: Math.max(1, deadline - Date.now()),
    maxRetries: 1,
    responseFormat: { type: 'json_object' },
    tag: 'automation.story-episode',
    workspaceId: input.workspaceId ?? null,
  }))

  try {
    const raw = await withinMs(
      call(episodeSystemPrompt(), episodeUserPrompt({ ...input, avoid: bans })),
      deadline - Date.now(),
    )
    if (!raw) return fallback()
    return parseStoryEpisode(raw, bans) ?? fallback()
  } catch (error) {
    console.error('[automation/story-episode] episode was not invented', {
      reason: error instanceof Error ? error.message : 'unknown',
    })
    return fallback()
  }
}

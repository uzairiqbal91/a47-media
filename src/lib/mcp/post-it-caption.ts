/**
 * ENG-2213 — a caption given in the chat for post_it: Instagram's own limits (they block), the
 * brand's rules (they only warn), and the AI-made label line.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { captionLength, platformCaptionLimit } from '@/lib/social/fit-caption'
import { stripEmoji, stripExclamations, stripHashtags } from '@/lib/learning/lesson-check'
import { loadWorkspaceLessons } from '@/lib/learning/lessons'
import type { LessonBan } from '@/lib/learning/types'

export const POST_IT_MAX_HASHTAGS = 30
export const POST_IT_CAPTION_MAX = 2200
/** Post for Me sets the AI-made flag for TikTok only. Its Instagram settings have no such field. */
export const POST_IT_AI_LABEL_LINE = "Instagram's AI-made label: off. Our posting service can't set it on Instagram."
export const POST_IT_CAPTION_UNSUPPORTED = "This kind of post can't take a caption from the chat. To change a carousel's caption, approve it in Mission Control, choose Publish on its card, then Instagram, and edit the caption and post it from there. Nothing was posted."
/** Said in the preview when the chat's caption was saved, since it stays on the post even if this is never posted. */
export const POST_IT_CAPTION_SAVED = 'Caption saved on this post. The Library and Mission Control now open with it too.'
/** At most this many of the brand's words to avoid are listed in a preview. */
const WORDS_TO_AVOID_SHOWN = 10
const WORDS_TO_AVOID_KEY = 'product_words.words_to_avoid'

export type CaptionRules = {
  /** Mechanical bans from the brand's lessons that apply to a caption. */
  bans: LessonBan['pattern'][]
  /** The brand rules' "Words and phrases to avoid", word for word. */
  wordsToAvoid: string[]
}

export const NO_CAPTION_RULES: CaptionRules = { bans: [], wordsToAvoid: [] }

/** The caption argument: trimmed, or null when none was passed. */
export function captionArgument(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const caption = raw.trim()
  return caption ? caption : null
}

/** Instagram refuses these, so post_it does too. Null when the caption fits. */
export function instagramCaptionRefusal(caption: string): string | null {
  const limit = Math.min(platformCaptionLimit('instagram'), POST_IT_CAPTION_MAX)
  const used = captionLength(caption, 'instagram')
  if (used > limit) {
    return `This caption is ${used - limit} characters over Instagram's ${limit.toLocaleString('en-US')}. Shorten it, then ask for a new preview. Nothing was posted.`
  }
  const tags = stripHashtags(caption, 'caption').removed
  if (tags > POST_IT_MAX_HASHTAGS) {
    return `This caption has ${tags} hashtags. Instagram allows ${POST_IT_MAX_HASHTAGS}. Remove some, then ask for a new preview. Nothing was posted.`
  }
  return null
}

const BAN_WORDS: Record<LessonBan['pattern'], string> = {
  emoji: 'emoji',
  hashtags: 'hashtags',
  exclamation_marks: 'exclamation marks',
}

function breaksBan(caption: string, pattern: LessonBan['pattern']): boolean {
  if (pattern === 'emoji') return stripEmoji(caption).removed > 0
  if (pattern === 'hashtags') return stripHashtags(caption, 'caption').removed > 0
  return stripExclamations(caption).removed > 0
}

/**
 * Warnings only. A ban the caption breaks, and a word to avoid it uses as written. The brand's
 * other words to avoid are listed so the person can check the caption against them.
 */
export function captionRuleWarnings(caption: string, rules: CaptionRules): string[] {
  const warnings: string[] = []
  for (const pattern of new Set(rules.bans)) {
    if (breaksBan(caption, pattern)) warnings.push(`This brand's lessons say no ${BAN_WORDS[pattern]} in captions.`)
  }
  const lower = caption.toLowerCase()
  const used = rules.wordsToAvoid.filter((phrase) => phrase.trim() && lower.includes(phrase.trim().toLowerCase()))
  for (const phrase of used) warnings.push(`This brand avoids "${phrase.trim()}".`)
  const others = rules.wordsToAvoid.filter((phrase) => phrase.trim() && !used.includes(phrase)).slice(0, WORDS_TO_AVOID_SHOWN)
  if (others.length > 0) warnings.push(`Check it against this brand's words to avoid: ${others.map((phrase) => phrase.trim()).join('; ')}.`)
  return warnings
}

function wordsToAvoidFrom(payload: unknown): string[] {
  const sections = (payload as { sections?: unknown } | null)?.sections
  if (!sections || typeof sections !== 'object') return []
  for (const section of Object.values(sections as Record<string, unknown>)) {
    const fields = (section as { fields?: unknown } | null)?.fields
    if (!fields || typeof fields !== 'object') continue
    const field = (fields as Record<string, unknown>)[WORDS_TO_AVOID_KEY] as { value?: unknown } | undefined
    if (Array.isArray(field?.value)) return field.value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  }
  return []
}

/** The brand's caption rules. A failed read gives no rules: a warning never blocks a post. */
export async function loadCaptionRules(service: SupabaseClient, workspaceId: string): Promise<CaptionRules> {
  const [general, ads, words] = await Promise.all([
    loadWorkspaceLessons(service, workspaceId).catch(() => null),
    loadWorkspaceLessons(service, workspaceId, { scope: 'ads' }).catch(() => null),
    currentWordsToAvoid(service, workspaceId).catch(() => []),
  ])
  const bans = [general, ads]
    .flatMap((load) => (load?.ok ? load.lessons : []))
    .flatMap((lesson) => lesson.bans)
    .filter((ban) => ban.field !== 'slides')
    .map((ban) => ban.pattern)
  return { bans: [...new Set(bans)], wordsToAvoid: words }
}

async function currentWordsToAvoid(service: SupabaseClient, workspaceId: string): Promise<string[]> {
  const parent = await service
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()
  const guidelineId = (parent.data as { id?: string } | null)?.id
  if (parent.error || !guidelineId) return []
  const current = await service
    .from('editorial_guideline_versions')
    .select('json_payload')
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_current', true)
    .maybeSingle()
  if (current.error) return []
  return wordsToAvoidFrom((current.data as { json_payload?: unknown } | null)?.json_payload)
}

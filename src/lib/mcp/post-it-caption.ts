/**
 * ENG-2213 — a caption given in the chat for post_it: Instagram's own limits (they block), the
 * brand's rules (they only warn), and the AI-made label line.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { loadWorkspaceLessons } from '@/lib/learning/lessons'
import { captionPlaceholder, captionPlaceholderMessage } from '@/lib/social/caption-placeholder'
import { instagramCaptionProblem, type CaptionRules } from '@/lib/social/instagram-caption'

export { captionRuleWarnings, NO_CAPTION_RULES, type CaptionRules } from '@/lib/social/instagram-caption'

/** Post for Me sets the AI-made flag for TikTok only. Its Instagram settings have no such field. */
export const POST_IT_AI_LABEL_LINE = "Instagram's AI-made label: off. Our posting service can't set it on Instagram."
export const POST_IT_CAPTION_UNSUPPORTED = "This kind of post can't take a caption from the chat. To change its caption, approve it in Mission Control, choose Publish on its card, then Instagram, and edit the caption and post it from there. Nothing was posted."
/** The saved caption changed between reading the post and saving the chat's caption. */
export const POST_IT_CAPTION_CHANGED = 'The caption on this post changed while yours was being saved, so yours was not saved. Ask for a new preview. Nothing was posted.'
export const POST_IT_CAPTION_POSTED = 'This post is already posted or being posted, so its caption can no longer be changed. Nothing was saved or posted.'
export const POST_IT_CAPTION_REJECTED = 'This post is rejected, so its caption can no longer be changed. Nothing was saved or posted.'
export const POST_IT_CAPTION_OLD_VERSION = 'This is an earlier version of the post. Ask for the list of ready posts and use the current one. Nothing was saved or posted.'
export const POST_IT_CAPTION_UNAVAILABLE = 'Saving a caption on a carousel is not set up on this server yet. Nothing was saved or posted.'
/** Said in the preview when the chat's caption was saved, since it stays on the post even if this is never posted. */
export const POST_IT_CAPTION_SAVED = 'Caption saved on this post. The Library and Mission Control now open with it too.'
const WORDS_TO_AVOID_KEY = 'product_words.words_to_avoid'

/** The caption argument: trimmed, or null when none was passed. */
export function captionArgument(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const caption = raw.trim()
  return caption ? caption : null
}

/** Instagram refuses these, so post_it does too. Null when the caption fits. */
export function instagramCaptionRefusal(caption: string): string | null {
  const problem = instagramCaptionProblem(caption)
  return problem ? `${problem.slice(0, -1)}, then ask for a new preview. Nothing was posted.` : null
}

/** ENG-2344: a blank nobody filled in ("[stem names]"), refused before anything is posted. Null when there is none. */
export function captionPlaceholderRefusal(caption: string): string | null {
  const blank = captionPlaceholder(caption)
  return blank ? `${captionPlaceholderMessage(blank)} Ask for a new preview with the finished caption. Nothing was posted.` : null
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

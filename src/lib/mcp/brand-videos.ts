/**
 * ENG-2136 — chat videos that belong to a brand.
 *
 * `start_video` takes a `workspaceId` (`startVideoForBrand`, in start-brand-video.ts), and the video is filed under that brand with `fileAdUnderBrand`
 * (the brand on the video row, and a Mission Control card with the `creative` class), so it shows on the
 * brand's Ads page and can be posted. With none named, the person's only brand is used and named; with
 * several, they are asked which, before any charge. `library: true` keeps a video in their own library.
 * A person with no brand keeps today's behaviour: the video stays in their library.
 *
 * The choice is made here, at the tool, never inside `startVideo`: make_ad and the ad check start videos
 * through it and choose their brand themselves.
 *
 * `my_brand` with `fileVideos` moves videos already in the person's library into a brand
 * (`fileVideosUnderBrand`). Only the person who made a video can move it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { fileAdUnderBrand } from '@/lib/ads/brand-ad-card'
import { chooseAdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import { pickBrandWhenNoneNamed } from '@/lib/mcp/pick-brand'
import { mcpVideoStartSchema } from '@/lib/mcp/video-catalog'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

const NOTHING = 'Nothing was quoted or charged.'
const CARD_TITLE_CHARS = 80
export const MAX_FILED_VIDEOS = 10

export const videoBrandFields = {
  workspaceId: z.uuid().optional(),
  library: z.boolean().optional(),
  /** ENG-2007 part 2: plan_ad's planId. Its captions and end card are burned in after the video is saved. */
  planId: z.uuid().optional(),
}

/** start_video's input: the video, and which brand it is for (ENG-2136). Not used by estimate_video_cost. */
export const mcpBrandVideoStartSchema = mcpVideoStartSchema.extend(videoBrandFields)

export const BRAND_VIDEO_LINE = 'For a brand, pass its workspaceId: the video is filed under that brand, shows on its Ads page and can be posted from Mission Control. With none, this account\'s only brand is used and named, or the reply asks which brand when there are several; nothing is charged until it is answered. library: true keeps a video in the person\'s own library. Keep the same workspaceId when you call again with confirmedUsageCents. For a video from plan_ad, pass its planId: the plan\'s captions and end card are burned in after the video is saved. When the plan has the brand\'s product photo and you attach no image, it goes in as @Image 1 by itself; the quote says so, or says the ad has no product photo. A plan with stills (a staff Reel) is refused until review_stills approves them, with nothing charged; then it opens and ends on still 1, and only the references review_stills gave (or none) may be passed. A video from a planId that is filed under a brand is an ad: when the automatic ad check is on, the reply says so, it is checked once ready at no charge, and get_generation_link shows the result.'

export type VideoBrandChoice = {
  workspaceId?: string
  library?: boolean
  planId?: string
  /** ENG-2202: start_image picks its brand here too; only the wording changes. Server-set, never a tool field. */
  media?: 'video' | 'image'
}

export type VideoBrand =
  | { ok: true; workspaceId: string; name: string }
  /** The person's own library. `note` says why, when they did not ask for it. */
  | { ok: true; workspaceId: null; name: null; note?: string }
  | { ok: false; text: string; isError: boolean }

export type BrandVideoDeps = {
  choose?: typeof chooseAdBrandWorkspace
  pick?: typeof pickBrandWhenNoneNamed
  file?: typeof fileAdUnderBrand
}

export function videoBrandLockedText(name: string, things = 'videos'): string {
  return `${name} is not set up yet. Its voice has to be set up and approved before ${things} can be filed under it. ${NOTHING}`
}

export const BOTH_BRAND_AND_LIBRARY = `Pass workspaceId for a brand, or library: true for your own library, not both. ${NOTHING}`
const libraryOption = (thing: string) => `For a ${thing} that is not for a brand, call again with library: true.`

export function cardTitle(prompt: string): string {
  const line = prompt.trim().replace(/\s+/g, ' ')
  return line.length > CARD_TITLE_CHARS ? `${line.slice(0, CARD_TITLE_CHARS - 1).trimEnd()}…` : line
}

/** Which brand a chat video (or, ENG-2202, a picture: `media: 'image'`) is for. Free: nothing is quoted or charged here. */
export async function chooseVideoBrand(
  service: SupabaseClient,
  publisherId: string,
  choice: VideoBrandChoice,
  deps: BrandVideoDeps = {},
): Promise<VideoBrand> {
  const requested = choice.workspaceId?.trim()
  const thing = choice.media === 'image' ? 'picture' : 'video'
  if (requested && choice.library === true) return { ok: false, text: BOTH_BRAND_AND_LIBRARY, isError: false }
  if (choice.library === true) return { ok: true, workspaceId: null, name: null }
  const choose = deps.choose ?? chooseAdBrandWorkspace
  if (requested) {
    const chosen = await choose(service, publisherId, requested)
    if (chosen.ok) return chosen.workspaceId ? { ok: true, workspaceId: chosen.workspaceId, name: chosen.name ?? 'this brand' } : { ok: true, workspaceId: null, name: null }
    if (chosen.reason === 'locked') return { ok: false, text: videoBrandLockedText(chosen.name, `${thing}s`), isError: false }
    // Their own personal workspace once it is retired: a plain video or picture needs no brand, so it stays in the library.
    if (chosen.reason === 'ask') return { ok: true, workspaceId: null, name: null }
    return { ok: false, text: chosen.text, isError: chosen.isError }
  }

  const pick = await (deps.pick ?? pickBrandWhenNoneNamed)(service, publisherId)
  switch (pick.kind) {
    case 'own':
      return { ok: true, workspaceId: null, name: null }
    case 'unread':
      return { ok: false, text: pick.text, isError: true }
    case 'ask':
      // A plain video needs no brand: someone with no brand yet keeps it in their library, as before.
      if (!pick.several) return { ok: true, workspaceId: null, name: null }
      return { ok: false, text: `${pick.text}\n${libraryOption(thing)}`, isError: false }
    case 'brand': {
      const chosen = await choose(service, publisherId, pick.workspaceId)
      if (chosen.ok && chosen.workspaceId) return { ok: true, workspaceId: chosen.workspaceId, name: chosen.name ?? pick.name }
      if (!chosen.ok && chosen.reason === 'unread') return { ok: false, text: chosen.text, isError: true }
      if (!chosen.ok && chosen.reason === 'locked') {
        return { ok: true, workspaceId: null, name: null, note: `${pick.name} is not set up yet, so this ${thing} stays in your library.` }
      }
      return { ok: true, workspaceId: null, name: null }
    }
  }
}

type LibraryVideo = { id: string; status: string | null; prompt: string | null; client_workspace_id: string | null }

const FAILED_STATUSES = new Set(['failed', 'cancelled', 'canceled'])

/**
 * Moves videos from the person's own library into a brand. Each one must be theirs and not already in
 * another brand; one that is already in this brand is filed again (its card is opened if missing).
 */
export async function fileVideosUnderBrand(
  service: SupabaseClient,
  input: { userId: string; workspace: { id: string; name: string; onboarding_status: string | null; is_personal?: boolean | null }; ids: string[] },
  deps: Pick<BrandVideoDeps, 'file'> = {},
): Promise<{ ok: boolean; text: string; isError?: boolean }> {
  const { userId, workspace } = input
  const ids = [...new Set(input.ids)]
  // ENG-2114: a personal workspace is not a brand. A video tagged with it is hidden from dashboard posting.
  if (input.workspace.is_personal === true) {
    return { ok: false, text: 'That is a personal workspace, not a brand. Videos already in your library stay there. Nothing was changed.' }
  }
  if (ids.length > MAX_FILED_VIDEOS) return { ok: false, text: `Move up to ${MAX_FILED_VIDEOS} videos at a time. Nothing was changed.` }
  if (!isWorkspaceUnlocked(workspace.onboarding_status)) {
    return { ok: false, text: `${workspace.name} is not set up yet. Its voice has to be set up and approved before videos can be filed under it. Nothing was changed.` }
  }
  const { data, error } = await service
    .from('ai_video_generations')
    .select('id, status, prompt, client_workspace_id')
    .eq('publisher_id', userId)
    .in('id', ids)
  if (error) return { ok: false, isError: true, text: 'Your videos could not be read just now. Try again. Nothing was changed.' }
  const rows = new Map(((data ?? []) as LibraryVideo[]).map((row) => [row.id, row]))

  const file = deps.file ?? fileAdUnderBrand
  let filed = 0
  const problems: string[] = []
  for (const id of ids) {
    const row = rows.get(id)
    if (!row) { problems.push(`${id} is not a video in your library.`); continue }
    if (row.status && FAILED_STATUSES.has(row.status)) { problems.push(`${id} did not finish, so it was not moved.`); continue }
    if (row.client_workspace_id && row.client_workspace_id !== workspace.id) {
      problems.push(`${id} is already filed under another brand, so it was not moved.`)
      continue
    }
    try {
      await file(service, { publisherId: userId, generationId: id, workspaceId: workspace.id, title: cardTitle(row.prompt || 'Video') })
      filed += 1
    } catch (fileError) {
      console.error('[mcp/brand-videos] move failed', { id, message: fileError instanceof Error ? fileError.message : 'unknown' })
      problems.push(`${id} could not be moved just now. Try again.`)
    }
  }
  const lines: string[] = []
  if (filed > 0) {
    lines.push(`Moved ${filed === 1 ? '1 video' : `${filed} videos`} into ${workspace.name}. ${filed === 1 ? 'It shows' : 'They show'} on its Ads page and in Mission Control, where ${filed === 1 ? 'it' : 'they'} can be posted.`)
  }
  lines.push(...problems)
  return filed > 0 ? { ok: true, text: lines.join('\n') } : { ok: false, text: `${lines.join('\n')} Nothing was changed.` }
}

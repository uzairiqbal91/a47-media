/**
 * ENG-2202 — chat pictures that belong to a brand, as ENG-2136 did for videos (brand-videos.ts).
 *
 * `start_image` takes a `workspaceId` (`startImageForBrand`, in start-brand-image.ts). The brand is chosen
 * with the video chooser (`chooseVideoBrand` with `media: 'image'`) before anything is charged: the only
 * brand is used and named, several are asked about, a locked brand is refused, and `library: true` keeps a
 * picture in the person's own library. The picture is then saved with the brand
 * (`ai_image_generations.client_workspace_id`), so it shows on the brand's Ads page, and its post is
 * opened (`openBrandImagePieces`), so it can be posted there, in Mission Control and with post_it.
 *
 * Only the server writes that column: migration 20261123_06 refuses it from a signed-in session, so a
 * person cannot put a picture into a brand they cannot open by writing their own row.
 *
 * `my_brand` with `fileImages` moves pictures already in the person's library into a brand
 * (`fileImagesUnderBrand`). Only the person who made a picture can move it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { chooseVideoBrand, type BrandVideoDeps, type VideoBrand } from '@/lib/mcp/brand-videos'
import { openBrandImagePieces } from '@/lib/social/brand-image-piece'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

export const MAX_FILED_IMAGES = 10

export const imageBrandFields = {
  workspaceId: z.uuid().optional(),
  library: z.boolean().optional(),
}

export type ImageBrandChoice = { workspaceId?: string; library?: boolean }

export const BRAND_IMAGE_LINE = 'For a brand, pass its workspaceId: the picture is saved under that brand and shows on its Ads page, where it can be posted. With none, this account\'s only brand is used and named, or the reply asks which brand when there are several; nothing is charged until it is answered. library: true keeps a picture in the person\'s own library.'

/** Which brand a chat picture is for, by the same rules as a video. Free: nothing is charged here. */
export function chooseImageBrand(
  service: SupabaseClient,
  publisherId: string,
  choice: ImageBrandChoice,
  deps: BrandVideoDeps = {},
): Promise<VideoBrand> {
  return chooseVideoBrand(service, publisherId, { workspaceId: choice.workspaceId, library: choice.library, media: 'image' }, deps)
}

/**
 * Saves the brand on the caller's own pictures and returns the ids now in it. A picture that is not the
 * caller's, or is already in another brand, is left alone: the check and the write are one statement.
 * Throws only when the write failed.
 */
export async function saveImagesUnderBrand(
  service: SupabaseClient,
  input: { publisherId: string; workspaceId: string; ids: string[] },
): Promise<string[]> {
  if (input.ids.length === 0) return []
  if (!z.uuid().safeParse(input.workspaceId).success) throw new Error('not a workspace id')
  const { data, error } = await service
    .from('ai_image_generations')
    .update({ client_workspace_id: input.workspaceId })
    .eq('publisher_id', input.publisherId)
    .in('id', input.ids)
    .or(`client_workspace_id.is.null,client_workspace_id.eq.${input.workspaceId}`)
    .select('id')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Array<{ id: string }>).map((row) => row.id)
}

type LibraryImage = { id: string; status: string | null; deleted_at: string | null; client_workspace_id: string | null }

const FAILED_STATUSES = new Set(['failed', 'cancelled', 'canceled'])

/**
 * Moves pictures from the person's own library into a brand. Each one must be theirs, not deleted, and
 * not already in another brand; one already in this brand counts as moved.
 */
export async function fileImagesUnderBrand(
  service: SupabaseClient,
  input: { userId: string; workspace: { id: string; name: string; onboarding_status: string | null; is_personal?: boolean | null }; ids: string[] },
  deps: { save?: typeof saveImagesUnderBrand; openPieces?: typeof openBrandImagePieces } = {},
): Promise<{ ok: boolean; text: string; isError?: boolean }> {
  const { userId, workspace } = input
  const ids = [...new Set(input.ids)]
  if (workspace.is_personal === true) {
    return { ok: false, text: 'That is a personal workspace, not a brand. Pictures already in your library stay there. Nothing was changed.' }
  }
  if (ids.length > MAX_FILED_IMAGES) return { ok: false, text: `Move up to ${MAX_FILED_IMAGES} pictures at a time. Nothing was changed.` }
  if (!isWorkspaceUnlocked(workspace.onboarding_status)) {
    return { ok: false, text: `${workspace.name} is not set up yet. Its voice has to be set up and approved before pictures can be filed under it. Nothing was changed.` }
  }
  const { data, error } = await service
    .from('ai_image_generations')
    .select('id, status, deleted_at, client_workspace_id')
    .eq('publisher_id', userId)
    .in('id', ids)
  if (error) return { ok: false, isError: true, text: 'Your pictures could not be read just now. Try again. Nothing was changed.' }
  const rows = new Map(((data ?? []) as LibraryImage[]).map((row) => [row.id, row]))

  const problems: string[] = []
  const movable: string[] = []
  for (const id of ids) {
    const row = rows.get(id)
    if (!row || row.deleted_at) { problems.push(`${id} is not a picture in your library.`); continue }
    if (row.status && FAILED_STATUSES.has(row.status)) { problems.push(`${id} did not finish, so it was not moved.`); continue }
    if (row.client_workspace_id && row.client_workspace_id !== workspace.id) {
      problems.push(`${id} is already filed under another brand, so it was not moved.`)
      continue
    }
    movable.push(id)
  }

  let filed = 0
  if (movable.length > 0) {
    try {
      const saved = new Set(await (deps.save ?? saveImagesUnderBrand)(service, { publisherId: userId, workspaceId: workspace.id, ids: movable }))
      filed = saved.size
      await (deps.openPieces ?? openBrandImagePieces)(service, workspace.id, [...saved])
      // Filed under another brand between the read and the write: it stays there.
      for (const id of movable) if (!saved.has(id)) problems.push(`${id} is already filed under another brand, so it was not moved.`)
    } catch (saveError) {
      console.error('[mcp/brand-images] move failed', { count: movable.length, message: saveError instanceof Error ? saveError.message : 'unknown' })
      for (const id of movable) problems.push(`${id} could not be moved just now. Try again.`)
    }
  }
  const lines: string[] = []
  if (filed > 0) {
    lines.push(`Moved ${filed === 1 ? '1 picture' : `${filed} pictures`} into ${workspace.name}. ${filed === 1 ? 'It shows' : 'They show'} on its Ads page, where ${filed === 1 ? 'it' : 'they'} can be posted.`)
  }
  lines.push(...problems)
  return filed > 0 ? { ok: true, text: lines.join('\n') } : { ok: false, text: `${lines.join('\n')} Nothing was changed.` }
}

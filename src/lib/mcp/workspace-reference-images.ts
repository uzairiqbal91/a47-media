/**
 * ENG-2173 — a brand workspace's reference photos from chat (`my_brand` with `workspaceId`).
 *
 * Reading lists the brand photos added one at a time (on the Brand screen or here; not slides of a set),
 * newest first, with a preview link signed for an hour, plus how many pictures came from the website or
 * social reads, the chosen style set and each set's size. The caller signs only after
 * `resolveWorkspaceActor` admitted the person.
 *
 * Adding takes exactly one picture: a link, a number from the person's library list (`pick_reference`),
 * or a photo dropped in the chat (`save_chat_photo`'s token). Library pictures must be the caller's own
 * and are read server-side. Every picture must be a PNG, JPEG, WebP or GIF of at most 10 MB. No remove
 * here, and choosing a style set is separate (Andre, 18 Nov). A listed photo can be switched off and
 * back on (ENG-2411).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sniffRasterImage } from '@/lib/agent/chat-attachments'
import { readPictureForActor, RehostError } from '@/lib/agent/read-image-url'
import { httpLogoUrl } from '@/lib/brand/load-personal-brand'
import { loadReferenceSets } from '@/lib/brand/reference-sets'
import { isStyleSetStoragePath, STYLE_SET_STORAGE_LIKE } from '@/lib/content/carousel-style-reference-clean'
import { dropStyleReferences, restoreVisualIdentity, roleLabel } from '@/lib/ingest/style-reference-roles'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { chatPhotoForRequest } from '@/lib/mcp/chat-photo'
import { readOwnedLibraryPicture } from '@/lib/mcp/library-picture'
import { referenceImageAt } from '@/lib/mcp/reference-images'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import { MAX_AVATAR_SIZE } from '@/types/brand-kit'
import { IMAGE_REFERENCE_NOT_IN_LIBRARY } from '@/lib/mcp/image-references'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'

/** How many brand photos a read lists. */
export const MAX_LISTED_BRAND_PHOTOS = 12
const PREVIEW_SECONDS = 60 * 60

export type AddReferenceImageInput = { url?: string; referenceChoice?: number; photoToken?: string }
export type ReferenceSource =
  | { kind: 'url'; url: string }
  | { kind: 'choice'; choice: number }
  | { kind: 'token'; token: string }

export const ONE_REFERENCE_SOURCE =
  'Add one photo at a time: pass url, referenceChoice or photoToken, not more than one. Nothing was changed.'

/** The one picture asked for; null when none was given; 'many' when more than one. */
export function referenceSourceOf(input: AddReferenceImageInput | undefined): ReferenceSource | null | 'many' {
  if (!input) return null
  const sources: ReferenceSource[] = []
  if (typeof input.url === 'string' && input.url.trim()) sources.push({ kind: 'url', url: input.url.trim() })
  if (typeof input.referenceChoice === 'number') sources.push({ kind: 'choice', choice: input.referenceChoice })
  if (typeof input.photoToken === 'string' && input.photoToken.trim()) sources.push({ kind: 'token', token: input.photoToken.trim() })
  if (sources.length > 1) return 'many'
  return sources[0] ?? null
}

export type ReferencePicture = { bytes: Buffer; mime: string; ext: string; sourceUrl: string }

export type ReferencePictureDeps = {
  readPicture?: typeof readPictureForActor
  pickLibrary?: typeof referenceImageAt
  chatPhoto?: typeof chatPhotoForRequest
  readLibrary?: typeof readOwnedLibraryPicture
}

function linkRefusal(error: unknown): string {
  const code = error instanceof RehostError ? error.code : null
  if (code === 'not_allowed') return 'That photo belongs to a piece you cannot open. Nothing was changed.'
  if (code === 'too_large') return 'That photo is over 10 MB. Send a smaller one. Nothing was changed.'
  if (code === 'not_an_image') return 'That link is not a PNG, JPEG, WebP or GIF picture (SVG and web pages are not accepted). Nothing was changed.'
  return 'That photo link could not be downloaded. Send a direct link to the picture. Nothing was changed.'
}

/** The picture's bytes, checked, or the sentence that says why not. Writes nothing. */
export async function readReferencePicture(
  service: SupabaseClient,
  publisherId: string,
  source: ReferenceSource,
  deps: ReferencePictureDeps = {},
): Promise<{ ok: true; picture: ReferencePicture } | { ok: false; text: string }> {
  if (source.kind === 'url') {
    if (!httpLogoUrl(source.url)) return { ok: false, text: 'The photo must be an http or https link to a picture. Nothing was changed.' }
    try {
      // The link as given (a signed link of ours still reads); only its lasting form is kept.
      const read = await (deps.readPicture ?? readPictureForActor)(service, source.url, publisherId)
      return { ok: true, picture: { bytes: read.buffer, mime: read.mime, ext: read.ext, sourceUrl: durableDisplayLinks(source.url) } }
    } catch (error) {
      return { ok: false, text: linkRefusal(error) }
    }
  }
  const picked = source.kind === 'choice'
    ? await (deps.pickLibrary ?? referenceImageAt)(publisherId, source.choice)
    : await (deps.chatPhoto ?? chatPhotoForRequest)(publisherId, source.token)
  if (!picked.ok) return { ok: false, text: `${picked.message} Nothing was changed.` }
  // ENG-2365: a guest's own picture filed under a brand they only review is that brand's.
  const guest = await checkGuestGeneration(service, publisherId, 'ai_image_generations', picked.id)
  if (guest !== 'clear') {
    return { ok: false, text: `${guest === 'unknown' ? ACCESS_CHECK_UNAVAILABLE_MESSAGE : IMAGE_REFERENCE_NOT_IN_LIBRARY} Nothing was changed.` }
  }
  const library = await (deps.readLibrary ?? readOwnedLibraryPicture)(service, publisherId, picked.id, MAX_AVATAR_SIZE)
  if (!library.ok) return { ok: false, text: `${library.message} Nothing was changed.` }
  const sniffed = sniffRasterImage(library.bytes)
  if (!sniffed) return { ok: false, text: 'That picture is not a PNG, JPEG, WebP or GIF. Nothing was changed.' }
  return { ok: true, picture: { bytes: library.bytes, mime: sniffed.mime, ext: sniffed.ext, sourceUrl: '' } }
}

export type WorkspaceReferenceImages = {
  note: string
  /** No numbers: a number is only ever a pick_reference choice (the person's library). */
  brandPhotos: Array<{ assetId: string; title: string; previewUrl: string | null; usable: boolean }>
  brandPhotoCount: number
  fromWebsiteOrSocial: number
  /** Filled by the caller from the look read that runs beside this one. */
  chosenStyleSet: string | null
  /** ENG-2177: the brand's carousel style sets. `id` is what my_brand's carouselStyle takes; the caller marks `chosen`. */
  styleSets: Array<{ id: string; name: string; slides: number; chosen: boolean }>
}

/** The brand photos (newest first), the read pictures' count, and the sets. Throws on a failed read. */
export async function readWorkspaceReferenceImages(
  service: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceReferenceImages> {
  const [uploads, scraped, sets] = await Promise.all([
    service
      .from('brand_kit_assets')
      .select('id, storage_path, is_usable, created_at, brand_kit_reference_set_items!left(asset_id)', { count: 'exact' })
      .eq('client_workspace_id', workspaceId)
      .eq('kind', 'image')
      .is('ingest_run_id', null)
      .is('brand_kit_reference_set_items', null)
      // ENG-2411 — a style round's painted slides are its previews, never brand photos.
      .not('storage_path', 'like', STYLE_SET_STORAGE_LIKE)
      .order('created_at', { ascending: false })
      .limit(MAX_LISTED_BRAND_PHOTOS),
    service
      .from('brand_kit_assets')
      .select('id', { count: 'exact', head: true })
      .eq('client_workspace_id', workspaceId)
      .eq('kind', 'image')
      .not('ingest_run_id', 'is', null),
    loadReferenceSets(service, workspaceId),
  ])
  if (uploads.error) throw new Error(`Brand photos could not be read: ${uploads.error.message}`)
  if (scraped.error) throw new Error(`Brand pictures could not be counted: ${scraped.error.message}`)
  const rows = (uploads.data ?? []) as Array<{ id: string; storage_path: string; is_usable: boolean | null; created_at: string }>
  const signed = rows.length > 0
    ? await service.storage.from(BRAND_KIT_BUCKET).createSignedUrls(rows.map((row) => row.storage_path), PREVIEW_SECONDS)
    : { data: [], error: null }
  const links = new Map<string, string>()
  for (const entry of (signed.error ? [] : signed.data ?? []) as Array<{ path?: string | null; signedUrl?: string | null }>) {
    if (entry.path && entry.signedUrl) links.set(entry.path, entry.signedUrl)
  }
  return {
    note: 'Preview links work for an hour: show them, never save them. "usable: false" means the photo is switched off and image making does not use it. These photos have no numbers: referenceChoice is only a number from pick_reference.',
    brandPhotos: rows.map((row) => ({
      assetId: row.id,
      title: `Brand photo, added ${row.created_at.slice(0, 10)}`,
      previewUrl: links.get(row.storage_path) ?? null,
      usable: row.is_usable !== false,
    })),
    brandPhotoCount: Math.max(uploads.count ?? rows.length, rows.length),
    fromWebsiteOrSocial: scraped.count ?? 0,
    chosenStyleSet: null,
    styleSets: sets.map((set) => ({ id: set.id, name: set.name, slides: set.items.length, chosen: false })),
  }
}

export type SwitchBrandPhotoInput = { assetId: string; usable: boolean }

/**
 * ENG-2411 — switch one brand photo off (image making stops using it) or back on, as the Brand
 * screen's switch does. Only a photo `readWorkspaceReferenceImages` lists: never a style set's slide,
 * a website or social picture, or a painted preview. Switching off also drops it from any style
 * role first, on the same path the Brand screen uses. Nothing is deleted.
 */
export async function switchBrandPhoto(
  service: SupabaseClient,
  workspace: { id: string; name: string },
  input: SwitchBrandPhotoInput,
): Promise<{ ok: boolean; text: string; isError?: boolean }> {
  const retry = { ok: false, isError: true, text: `${workspace.name}'s brand photo could not be changed just now. Try again. Nothing was changed.` }
  const { data, error } = await service
    .from('brand_kit_assets')
    .select('id, storage_path, is_usable, brand_kit_reference_set_items!left(asset_id)')
    .eq('client_workspace_id', workspace.id)
    .eq('id', input.assetId)
    .eq('kind', 'image')
    .is('ingest_run_id', null)
    .is('brand_kit_reference_set_items', null)
    .maybeSingle()
  if (error) return retry
  const row = data as { id: string; storage_path: string | null; is_usable: boolean | null } | null
  if (!row || isStyleSetStoragePath(row.storage_path)) {
    return { ok: false, text: `That is not one of ${workspace.name}'s brand photos. Use an assetId from referenceImages.brandPhotos. Nothing was changed.` }
  }
  const state = input.usable ? 'on' : 'off'
  if ((row.is_usable !== false) === input.usable) {
    return { ok: true, text: `That brand photo of ${workspace.name} is already switched ${state}. Nothing was changed.` }
  }
  let dropped: Awaited<ReturnType<typeof dropStyleReferences>> = null
  try {
    if (!input.usable) dropped = await dropStyleReferences(service, workspace.id, [row.id])
  } catch {
    return retry
  }
  const { data: updated, error: updateError } = await service
    .from('brand_kit_assets')
    .update({ is_usable: input.usable })
    .eq('id', row.id)
    .eq('client_workspace_id', workspace.id)
    .select('id')
  if (updateError) {
    await restoreVisualIdentity(service, dropped)
    return retry
  }
  // Gone since the read: a style role that named it was dangling, so it stays dropped (as on the Brand screen).
  if (!updated || (updated as unknown[]).length === 0) {
    return { ok: false, text: `That is not one of ${workspace.name}'s brand photos. Use an assetId from referenceImages.brandPhotos. Nothing was changed.` }
  }
  if (input.usable) return { ok: true, text: `Switched on a brand photo of ${workspace.name}: image making can use it again.` }
  const roles = Array.from(new Set((dropped?.droppedRoles ?? []).map((role) => roleLabel(role.slide_class))))
  const roleLine = roles.length > 0
    ? ` It was the chosen style's ${roles.join(' and ')} picture, so it no longer is; switching it back on does not put that back.`
    : ''
  return {
    ok: true,
    text: `Switched off a brand photo of ${workspace.name}: image making no longer uses it.${roleLine} It is still saved; pass usable: true to switch it back on.`,
  }
}

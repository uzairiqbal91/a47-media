/**
 * ENG-2325 — every writer that rewrites a piece's whole `carousel_copy` goes through here.
 *
 * `carousel_copy` is one JSON value: the slides AND the caption. A paint holds the copy it loaded for
 * minutes and writes it back whole, so a caption a person saved meanwhile would be undone. The write
 * happens in the database (`write_carousel_copy`, 20261124_01) on the locked row and keeps the caption
 * saved at that moment. A new piece or a new version is an insert, with its own new caption.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** PostgREST / Postgres: the function is not there (the migration is not applied yet). */
export function isMissingFunction(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883'
}

export interface WriteCarouselCopyInput {
  contentOutputId: string
  copy: object
  workspaceId?: string
  /** Written in the same statement when given. */
  generated_image_urls?: string[]
  /**
   * The caption this writer started from. Given only by a writer that means to change the caption (the
   * compliance gate, adding a disclaimer): its caption is written, and only over that one.
   */
  captionFrom?: string
}

/** `written` is false when the row is not there (or, with `captionFrom`, its caption has changed). */
export async function writeCarouselCopy(
  client: SupabaseClient,
  input: WriteCarouselCopyInput,
): Promise<{ written: boolean; error: { message: string; code?: string | null } | null }> {
  const { data, error } = await client.rpc('write_carousel_copy', {
    p_output_id: input.contentOutputId,
    p_copy: input.copy,
    p_workspace_id: input.workspaceId ?? null,
    p_image_urls: input.generated_image_urls ?? null,
    p_caption_from: input.captionFrom ?? null,
  })
  if (!error) return { written: data === true, error: null }
  if (!isMissingFunction(error)) return { written: false, error }
  return writeWithoutFunction(client, input)
}

/** Before 20261124_01 is applied: no caption can be edited then, so re-reading it is enough. */
async function writeWithoutFunction(
  client: SupabaseClient,
  input: WriteCarouselCopyInput,
): Promise<{ written: boolean; error: { message: string; code?: string | null } | null }> {
  const { data, error: readError } = await client
    .from('content_outputs')
    .select('caption:carousel_copy->caption')
    .eq('id', input.contentOutputId)
    .maybeSingle()
  if (readError) return { written: false, error: readError }
  const saved = (data as { caption?: unknown } | null)?.caption
  if (input.captionFrom !== undefined && (typeof saved === 'string' ? saved : '') !== input.captionFrom) {
    return { written: false, error: null }
  }
  const copy = input.captionFrom === undefined && saved !== undefined && saved !== null
    ? { ...input.copy, caption: saved }
    : input.copy
  const write = client
    .from('content_outputs')
    .update({ carousel_copy: copy, ...(input.generated_image_urls ? { generated_image_urls: input.generated_image_urls } : {}) })
    .eq('id', input.contentOutputId)
  const { error } = await (input.workspaceId ? write.eq('client_workspace_id', input.workspaceId) : write)
  return { written: !error, error }
}

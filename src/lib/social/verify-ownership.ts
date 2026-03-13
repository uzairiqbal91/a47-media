import { SupabaseClient } from '@supabase/supabase-js'

export interface ContentOutputDetails {
  id: string
  run_id: string | null
  video_url?: string | null
  content?: unknown
  carousel_copy?: unknown | null
  infographic_image?: { image_url?: string } | null
  generated_image_urls?: string[] | null
  audio_file?: { file_url?: string; storage_path?: string; mime_type?: string } | null
}

/**
 * Shared IDOR guard for social posting routes.
 *
 * Verifies that the given content_output row exists and belongs to the user
 * (via runs.publisher_id) and returns a minimal, reusable shape for downstream
 * posting logic. Returns null instead of throwing on "not owned" to allow
 * callers to respond with a 404 and avoid id enumeration.
 */
export async function verifyContentOutputOwnership(
  supabase: SupabaseClient,
  contentOutputId: string,
  userId: string
): Promise<ContentOutputDetails | null> {
  const { data, error } = await supabase
    .from('content_outputs')
    .select(
      `
        id,
        run_id,
        video_url,
        content,
        carousel_copy,
        infographic_image,
        generated_image_urls,
        audio_file,
        runs!inner(publisher_id)
      `
    )
    .eq('id', contentOutputId)
    .eq('runs.publisher_id', userId)
    .single()

  if (error || !data) {
    return null
  }

  // Strip joined run metadata before returning to callers.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { runs, ...rest } = data as any
  return rest as ContentOutputDetails
}


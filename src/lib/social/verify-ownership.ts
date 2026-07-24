import { SupabaseClient } from '@supabase/supabase-js'
import type { ContentOutputDetails } from '@/types/content-output'

export type { ContentOutputDetails }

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
        video_status,
        content,
        carousel_copy,
        infographic_image,
        generated_image_urls,
        hero_image,
        audio_file,
        sources,
        research_derived,
        content_class,
        created_at,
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
  const { runs, ...rest } = data as Record<string, unknown> & { runs: unknown }
  return rest as unknown as ContentOutputDetails
}


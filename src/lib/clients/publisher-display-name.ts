import type { SupabaseClient } from '@supabase/supabase-js'

export function formatPublisherDisplayName(
  publisher: { display_name?: string | null; name?: string | null } | null | undefined,
): string | null {
  return publisher?.display_name || publisher?.name || null
}

export function accountDisplayName(
  publisherName: string | null | undefined,
  user: {
    email?: string | null
    user_metadata?: { display_name?: string; full_name?: string } | null
  },
): string {
  return (
    publisherName ||
    user.user_metadata?.display_name ||
    user.user_metadata?.full_name ||
    user.email?.split('@')[0] ||
    'User'
  )
}

/**
 * The acting staff user's display name, for denormalising onto a record they are about to write.
 *
 * There is no FK from `lens_versions` to `publishers` for these attribution columns, so a join
 * could not resolve the name later and the UI would render a uuid. Both confirmation surfaces
 * (client confirmation, writer constraints) therefore store the name alongside the id — and both
 * resolved it with the same six lines until this helper existed. Two copies of "how we spell a
 * person's name" is two things that drift.
 *
 * `publishers` is keyed by the auth user id — `.eq('id', user.id)`, never `publisher_id`, which is
 * always NULL on that table.
 *
 * Returns `null` rather than throwing: a missing or unreadable publisher row must not cost the
 * operator their write. The attribution column is nullable for exactly this reason, and the
 * surfaces that render it already handle an absent name.
 */
export async function resolvePublisherDisplayName(
  client: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data } = await client
    .from('publishers')
    .select('name, display_name')
    .eq('id', userId)
    .maybeSingle()

  const publisher = data as { display_name?: string | null; name?: string | null } | null
  return formatPublisherDisplayName(publisher)
}

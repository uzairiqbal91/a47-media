/**
 * ENG-1550 — what the trend library suggests for one brand: the topic tags on its style sets and on
 * the stories it made lately, counted. Service role; every read is scoped to the workspace.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isUuid } from '@/lib/brand/reference-sets'
import { listBrandStyleSets } from '@/lib/brand/style-generations'
import { suggestTrendFormats } from '@/lib/brand/style-trend-library'

/** How many recent stories' tags count toward a suggestion. */
const RECENT_STORIES = 30

export async function brandTrendTagCounts(service: SupabaseClient, workspaceId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  const add = (tag: unknown) => {
    if (typeof tag === 'string' && tag.trim()) counts[tag.trim()] = (counts[tag.trim()] ?? 0) + 1
  }
  if (!isUuid(workspaceId)) return counts
  // A failed read gives a smaller count, never a failed round: suggestions fall back to the default order.
  try {
    for (const set of await listBrandStyleSets(service, workspaceId)) set.topicTags.forEach(add)
  } catch (error) {
    console.warn('[style-trends] could not read the brand\'s style sets:', error instanceof Error ? error.message : error)
  }
  try {
    const { data, error } = await service
      .from('runs')
      // Only the tags, not the whole metadata blob.
      .select('tags:metadata->style_choice->storyTags')
      .eq('client_workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(RECENT_STORIES)
    if (error) throw new Error(error.message)
    for (const row of (data ?? []) as Array<{ tags?: unknown }>) {
      if (Array.isArray(row.tags)) row.tags.forEach(add)
    }
  } catch (error) {
    console.warn('[style-trends] could not read recent stories:', error instanceof Error ? error.message : error)
  }
  return counts
}

export async function suggestTrendFormatsForBrand(service: SupabaseClient, workspaceId: string) {
  return suggestTrendFormats({ tagCounts: await brandTrendTagCounts(service, workspaceId) })
}

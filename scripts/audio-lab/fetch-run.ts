/**
 * Fetch run data from Supabase for audio-lab experiments.
 * Uses the same join query as the production content route.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'

export interface RunData {
  runId: string
  articleTitle: string
  articleContent: string
  lensMarkdown: string
  storyboard: unknown | null
  formatSpecName: string
  formatSpec: string
  formatDetails: unknown
  hasStoryboard: boolean
  hasLens: boolean
}

export async function fetchRunData(supabase: SupabaseClient, runId: string): Promise<RunData> {
  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuidRegex.test(runId)) {
    throw new Error(`Invalid run ID format: "${runId}". Expected a UUID.`)
  }

  // Fetch run with joins
  const { data: run, error: runError } = await supabase
    .from('runs')
    .select(`
      *,
      lens_versions!runs_lens_version_id_fkey (
        id, json_payload, is_definitive,
        lenses!lens_versions_lens_id_fkey ( id, name )
      ),
      format_specs!runs_format_spec_id_fkey (
        id, spec_name, format, spec_details
      ),
      news!runs_news_id_fkey (
        id, title, summary, deep_research_article
      )
    `)
    .eq('id', runId)
    .single()

  if (runError || !run) {
    throw new Error(`Run not found: ${runId}. ${runError?.message || ''}`)
  }

  const format = run.format_specs as Record<string, unknown> | null
  const news = run.news as Record<string, unknown> | null
  const lensVersion = run.lens_versions as Record<string, unknown> | null

  // Validate format
  const formatName = (format?.format as string) || ''
  const specName = (format?.spec_name as string) || ''

  if (formatName.toLowerCase() !== 'audio') {
    console.warn(`[Fetch] Warning: Run format is "${formatName}" (${specName}), not "audio". Use --format to override.`)
  }

  // Article content
  const articleTitle = (news?.title as string) || 'Untitled Article'
  const articleContent = (news?.deep_research_article as string)
    || (news?.summary as string)
    || ''

  if (!articleContent) {
    console.warn('[Fetch] Warning: No article content found (neither deep_research_article nor summary). Script quality will be poor.')
  }

  // Lens
  const hasLens = !!lensVersion?.json_payload
  let lensMarkdown = '(No creator lens defined)'
  if (hasLens) {
    try {
      lensMarkdown = lensDataToMarkdown(lensVersion.json_payload as Parameters<typeof lensDataToMarkdown>[0])
    } catch {
      console.warn('[Fetch] Warning: Failed to parse lens data. Using placeholder.')
    }
  } else {
    console.warn('[Fetch] Warning: No House Lens found for this run. Output quality may be degraded.')
  }

  // Storyboard
  const { data: storyboardArtifact } = await supabase
    .from('artifacts')
    .select('id, content')
    .eq('run_id', runId)
    .eq('artifact_type', 'storyboard')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const hasStoryboard = !!storyboardArtifact?.content
  if (!hasStoryboard) {
    console.warn('[Fetch] Warning: No storyboard found. The script will be generated without narrative structure.')
  }

  return {
    runId,
    articleTitle,
    articleContent,
    lensMarkdown,
    storyboard: storyboardArtifact?.content || null,
    formatSpecName: specName,
    formatSpec: formatName,
    formatDetails: format?.spec_details || {},
    hasStoryboard,
    hasLens,
  }
}

/**
 * ENG-2383: the stitcher combines only videos of the run's owner or of its workspace.
 *
 * A storyboard names its clips by generation id and address, and the server reads and signs them with full
 * access. A scene whose video is somebody else's is never copied into a storyboard, signed or sent.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { StoryboardSection } from './build-storyboard'
import { namesForeignObject } from '@/lib/storage/owned-media-url'

type Generation = { publisher_id?: string | null; client_workspace_id?: string | null }

/** Owner of the run, or made in the same workspace (a colleague's retry). */
export function generationBelongs(generation: Generation, runPublisherId: string | null, workspaceId: string): boolean {
  if (generation.publisher_id && generation.publisher_id === runPublisherId) return true
  return Boolean(generation.client_workspace_id) && generation.client_workspace_id === workspaceId
}

/** A scene that would be stitched and may not be. `missing`: its video was deleted from the library. */
export type UnusableScene = { index: number; reason: 'missing' | 'foreign' }

/** The scenes that would be stitched and may not be. Null when it could not be read. */
export async function unusableScenes(
  serviceClient: SupabaseClient,
  input: { runId: string; workspaceId: string; sections: StoryboardSection[] },
): Promise<UnusableScene[] | null> {
  const stitched = input.sections
    .map((section, index) => ({ section, index }))
    .filter(({ section }) => section.render_status === 'completed' && section.clip_url)
  if (stitched.length === 0) return []
  try {
    const { data: run, error: runError } = await serviceClient
      .from('runs')
      .select('publisher_id')
      .eq('id', input.runId)
      .maybeSingle()
    if (runError || !run) return null
    const runPublisherId = (run as { publisher_id: string | null }).publisher_id

    const ids = stitched.flatMap(({ section }) => section.generation_id ? [section.generation_id] : [])
    const generations = new Map<string, Generation>()
    if (ids.length > 0) {
      const { data, error } = await serviceClient
        .from('ai_video_generations')
        .select('id, publisher_id, client_workspace_id')
        .in('id', ids)
      if (error || !data) return null
      for (const row of data as Array<Generation & { id: string }>) generations.set(row.id, row)
    }

    return stitched.flatMap(({ section, index }): UnusableScene[] => {
      const generation = section.generation_id ? generations.get(section.generation_id) : null
      if (section.generation_id && !generation) return [{ index, reason: 'missing' }]
      if (generation && !generationBelongs(generation, runPublisherId, input.workspaceId)) return [{ index, reason: 'foreign' }]
      // The addresses are signed as they are, so each must be a file of the clip's maker or the run's owner.
      const owners = [generation?.publisher_id, runPublisherId].filter((id): id is string => Boolean(id))
      const foreign = [section.clip_url, section.narration_url]
        .some((url) => url && !owners.some((owner) => !namesForeignObject(url, owner)))
      return foreign ? [{ index, reason: 'foreign' }] : []
    })
  } catch (error) {
    console.error('[scene-ownership] check threw', input.runId, error instanceof Error ? error.message : error)
    return null
  }
}

/** What the person is told. A foreign scene is named first: it is the one that must not be retried as is. */
export function unusableScenesMessage(scenes: UnusableScene[]): string {
  const list = (reason: UnusableScene['reason']) =>
    scenes.filter((scene) => scene.reason === reason).map((scene) => scene.index + 1)
  const said = (numbers: number[], one: string, many: string) =>
    numbers.length === 0 ? [] : [`${numbers.length === 1 ? 'scene' : 'scenes'} ${numbers.join(', ')} ${numbers.length === 1 ? one : many}`]
  return [
    ...said(list('foreign'), 'uses a video from outside this workspace', 'use videos from outside this workspace'),
    ...said(list('missing'), 'uses a video that no longer exists', 'use videos that no longer exist'),
  ].join('; ')
}

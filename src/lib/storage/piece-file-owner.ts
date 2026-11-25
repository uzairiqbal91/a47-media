/**
 * ENG-2375 — whether a piece's stored files are the piece's own.
 *
 * A piece's row (its pictures, its carousel copy, its run's storyboard) can be edited by its maker, and the server
 * reads what it names with the service key. A picture's address holds the run it was made for, so the run must be
 * the piece's, or one by the piece's maker, or one in the piece's workspace: the rule posting through the vendor
 * already has (`contentObjectAllowed`), for the readers that did not.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { mcImageObjectOf } from './mc-image-object'
import { isForeignPieceLink } from './owned-media-url'
import { ownedStoragePath, plainStoragePath } from './owned-storage-path'
import { parseSupabaseVideoUrl } from './parseSupabaseVideoUrl'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FLAT_GRAPHIC = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[^/]+$/i
const RUN_FOLDERS = new Set(['CarouselVariants', 'Graphic', 'GraphicEdits'])
const PICTURE_BUCKETS = new Set(['A47', 'hero-images'])
const AI_VIDEO_BUCKET = 'ai_videos'

/** The run a piece's picture was made for, read off its path; null when it names none. (Until March 2026 a graphic was one flat file, `Graphic/<run>-<name>`.) */
export function pieceFileRunOf(bucket: string, path: string): string | null {
  const segments = path.split('/')
  if (bucket === 'hero-images') return segments.length >= 2 ? segments[0]! : null
  if (bucket !== 'A47' || !RUN_FOLDERS.has(segments[0]!)) return null
  if (segments.length >= 3) return segments[1]!
  return segments[0] === 'Graphic' ? FLAT_GRAPHIC.exec(segments[1] ?? '')?.[1] ?? null : null
}

export interface PieceOfFiles {
  outputId: string
  runId: string | null
  /** The piece's run's publisher. */
  makerId: string | null
  workspaceId: string | null
}

/** Every stored picture a reader could take `url` for. Readers parse it two ways, so both must be the piece's. */
function picturesNamed(url: string): Array<{ bucket: string; path: string | null }> {
  const named: Array<{ bucket: string; path: string | null }> = []
  const object = mcImageObjectOf(url)
  if (object) named.push(object)
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (path !== url && PICTURE_BUCKETS.has(bucket)) named.push({ bucket, path: plainStoragePath(path) })
  return named
}

/**
 * The links that name a stored file which is not this piece's, or `unknown` when that could not be read (refuse,
 * try again). A link that is not one of our stored pictures or Studio files is the reader's own matter.
 */
export async function foreignPieceFiles(
  client: SupabaseClient,
  piece: PieceOfFiles,
  urls: readonly string[],
): Promise<string[] | 'unknown'> {
  const foreign = new Set<string>()
  const toLookUp = new Map<string, Set<string>>()
  for (const url of new Set(urls)) {
    if (isForeignPieceLink(url, piece.makerId, piece.outputId)) foreign.add(url)
    for (const { bucket, path } of picturesNamed(url)) {
      const run = path ? pieceFileRunOf(bucket, path) : null
      if (run && run === piece.runId) continue
      if (!run || !UUID.test(run)) foreign.add(url)
      else toLookUp.set(run, (toLookUp.get(run) ?? new Set()).add(url))
    }
  }
  if (toLookUp.size > 0) {
    const { data, error } = await client
      .from('runs')
      .select('id, publisher_id, client_workspace_id')
      .in('id', [...toLookUp.keys()])
    if (error) {
      console.error('[piece-file-owner] runs not read', error.message)
      return 'unknown'
    }
    const runs = new Map(((data ?? []) as Array<{ id: string; publisher_id: string | null; client_workspace_id: string | null }>).map((run) => [run.id, run]))
    for (const [id, links] of toLookUp) {
      const run = runs.get(id)
      const own = run && (
        (piece.makerId !== null && run.publisher_id === piece.makerId)
        || (piece.workspaceId !== null && run.client_workspace_id === piece.workspaceId)
      )
      if (!own) for (const url of links) foreign.add(url)
    }
  }
  return [...foreign]
}

/** A scene of an agent video, as the stitch reads it. */
export interface SceneFiles {
  clip_url?: string | null
  narration_url?: string | null
  generation_id?: string | null
}

/**
 * Whether every file these scenes name may be sent to the stitch worker: the run's maker's own file, or one the
 * same video's render made for another person of its workspace (a retry bills who asked for it). A clip is tied
 * to its scene's generation row, which only the server writes; a narration carries the piece's id in its name.
 */
export async function scenesAreOwn(
  client: SupabaseClient,
  video: { outputId: string; runId: string; workspaceId: string; generationSource: string },
  scenes: readonly SceneFiles[],
): Promise<'own' | 'foreign' | 'unknown'> {
  const { data: run, error } = await client.from('runs').select('publisher_id').eq('id', video.runId).maybeSingle()
  if (error) {
    console.error('[piece-file-owner] run not read', error.message)
    return 'unknown'
  }
  const makerId = (run as { publisher_id?: string | null } | null)?.publisher_id ?? null
  /** Clips in somebody else's folder: the generation row decides. */
  const byGeneration: Array<{ path: string; generationId: string }> = []
  for (const scene of scenes) {
    for (const kind of ['clip', 'narration'] as const) {
      const url = kind === 'clip' ? scene.clip_url : scene.narration_url
      if (!url) continue
      if (mcImageObjectOf(url)) return 'foreign'
      const { bucket, path: named } = parseSupabaseVideoUrl(url)
      // Our own storage only: a scene is stitched from its permanent copy, and the worker fetches what it is sent.
      const path = named !== url && bucket === AI_VIDEO_BUCKET ? plainStoragePath(named) : null
      if (!path) return 'foreign'
      if (makerId && ownedStoragePath(makerId, named)) continue
      if (kind === 'clip' && scene.generation_id && UUID.test(scene.generation_id)) byGeneration.push({ path, generationId: scene.generation_id })
      else if (kind === 'clip' || !isNarrationOf(path, video.outputId)) return 'foreign'
    }
  }
  if (byGeneration.length === 0) return 'own'
  const { data, error: readError } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, client_workspace_id, source')
    .in('id', byGeneration.map(({ generationId }) => generationId))
  if (readError) {
    console.error('[piece-file-owner] generations not read', readError.message)
    return 'unknown'
  }
  const rows = new Map(((data ?? []) as Array<{ id: string; publisher_id: string; client_workspace_id: string | null; source: string | null }>).map((row) => [row.id, row]))
  return byGeneration.every(({ path, generationId }) => {
    const row = rows.get(generationId)
    return row?.client_workspace_id === video.workspaceId
      && row.source === video.generationSource
      && ownedStoragePath(row.publisher_id, path) !== null
      && path.split('/')[1]?.startsWith(generationId) === true
  }) ? 'own' : 'foreign'
}

/** `<person>/agent-scene-narration/<piece>-<scene>.wav`, as `synthesizeSceneNarration` names it. */
function isNarrationOf(path: string, outputId: string): boolean {
  const [person, folder, file, ...rest] = path.split('/')
  return UUID.test(person ?? '') && folder === 'agent-scene-narration' && rest.length === 0
    && file !== undefined && file.startsWith(`${outputId}-`) && /^\d+\.wav$/.test(file.slice(outputId.length + 1))
}

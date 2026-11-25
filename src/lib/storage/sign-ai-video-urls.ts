import type { SupabaseClient } from '@supabase/supabase-js'

import { ownedStoragePath, plainStoragePath } from '@/lib/storage/owned-storage-path'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { AI_VIDEO_BUCKET, VIDEO_SIGNED_TTL_SECONDS, signStudioObjectUrls } from '@/lib/storage/studio-signed-playback'

/**
 * ENG-1149 — ENG-691 made `ai_videos` private (promoted 7 Oct), so a stored `/object/public/` link
 * there is only a pointer and opens as `400 Bucket not found`. Morning videos, their covers and the
 * library's clip-reel posters all live in that bucket.
 *
 * Given the links a response is about to send, returns a map from each `ai_videos` link to a 1-hour
 * signed one, in ONE storage call. Links outside the bucket, and any that could not be signed (the
 * helper logs those), are absent from the map — the caller keeps the original. Call it only after
 * the viewer's access is checked, with the service client. Never store what it returns.
 * `STUDIO_SIGNED_PLAYBACK=0` (ENG-691's switch) returns an empty map.
 */
export async function signAiVideoUrls(
  client: SupabaseClient,
  urls: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return out
  const pathByUrl = new Map<string, string>()
  for (const url of urls) {
    if (!url || pathByUrl.has(url)) continue
    const { bucket, path } = parseSupabaseVideoUrl(url)
    if (bucket === AI_VIDEO_BUCKET && path && path !== url) pathByUrl.set(url, path)
  }
  if (pathByUrl.size === 0) return out
  const signed = await signStudioObjectUrls(client, AI_VIDEO_BUCKET, [...pathByUrl.values()], VIDEO_SIGNED_TTL_SECONDS)
  for (const [url, path] of pathByUrl) {
    const signedUrl = signed.get(path)
    if (signedUrl) out.set(url, signedUrl)
  }
  return out
}

/** A video link of one content piece, and who made the piece (its run's publisher), read or still to be read. */
export interface ContentVideoLink {
  url: string | null | undefined
  outputId?: string | null
  makerId?: string | null
  /** When the maker is not at hand: the piece's run, looked up here. */
  runId?: string | null
}

async function makersOfRuns(client: SupabaseClient, links: ReadonlyArray<ContentVideoLink>): Promise<Map<string, string>> {
  const runIds = [...new Set(links.flatMap((link) => (!link.makerId && link.runId ? [link.runId] : [])))]
  const makers = new Map<string, string>()
  if (runIds.length === 0) return makers
  const { data, error } = await client.from('runs').select('id, publisher_id').in('id', runIds)
  if (error) console.warn('[sign-ai-video-urls] run owners not read', error.message)
  for (const run of (data ?? []) as Array<{ id: string; publisher_id: string | null }>) {
    if (run.publisher_id) makers.set(run.id, run.publisher_id)
  }
  return makers
}

/** The maker's own file in `ai_videos`, or the piece's own stitched video. */
function isPieceVideoPath(link: ContentVideoLink, path: string, makers: Map<string, string>): boolean {
  const makerId = link.makerId || (link.runId ? makers.get(link.runId) : undefined)
  if (makerId && ownedStoragePath(makerId, path)) return true
  return Boolean(link.outputId) && path === `agent-stitched/${link.outputId}.mp4`
}

/**
 * ENG-2367 — {@link signAiVideoUrls} for links on content pieces. A piece's row can be edited by its maker, so
 * a link is signed only for a file in the maker's own folder, or the piece's own stitched video. Anything
 * else stays the stored (private, dead) link. A failed run lookup signs nothing.
 */
export async function signContentVideoUrls(client: SupabaseClient, links: ReadonlyArray<ContentVideoLink>): Promise<Map<string, string>> {
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return new Map()
  const inBucket = links.flatMap((link) => {
    if (!link.url) return []
    const { bucket, path } = parseSupabaseVideoUrl(link.url)
    return bucket === AI_VIDEO_BUCKET && path && path !== link.url ? [{ ...link, url: link.url, path }] : []
  })
  if (inBucket.length === 0) return new Map()
  const makers = await makersOfRuns(client, inBucket)
  return signAiVideoUrls(client, inBucket.filter((link) => isPieceVideoPath(link, link.path, makers)).map((link) => link.url))
}

/** The one other bucket a piece's video is stored in (an older pipeline's, public). */
const OLD_VIDEO_BUCKET = 'video_gen_A47'

/** Where a piece's video is read from: a checked object, or a plain web address. */
export type PieceVideoSource = { kind: 'storage'; bucket: string; path: string } | { kind: 'web'; url: string }

/**
 * ENG-2367 — where the server may read this piece's video, or null. From storage (read with the service key):
 * the maker's own file, the piece's stitched one, or the older public bucket, with the whole path checked.
 * Anything that is not one of our objects is read only over https, never with the key. Read exactly what this
 * returns: the row's own text can climb out of any bucket it names.
 */
export async function pieceVideoSource(client: SupabaseClient, link: ContentVideoLink & { url: string }): Promise<PieceVideoSource | null> {
  const { bucket, path: named } = parseSupabaseVideoUrl(link.url)
  if (named === link.url) return /^https:\/\//.test(link.url) ? { kind: 'web', url: link.url } : null
  const path = plainStoragePath(named)
  if (!path) return null
  if (bucket === OLD_VIDEO_BUCKET) return { kind: 'storage', bucket, path }
  if (bucket !== AI_VIDEO_BUCKET || !isPieceVideoPath(link, named, await makersOfRuns(client, [link]))) return null
  return { kind: 'storage', bucket, path }
}

/** The signed link for `url` from {@link signAiVideoUrls}' map, else `url` unchanged. */
export function signedOr<T extends string | null | undefined>(signed: Map<string, string>, url: T): T | string {
  return url ? signed.get(url) ?? url : url
}

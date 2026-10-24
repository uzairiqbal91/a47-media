/**
 * ENG-588 step 1b — which stored picture links are Mission Control objects of OUR project (the
 * `A47` and `hero-images` buckets), so a server fetch can read the object with the service client,
 * or a vendor can get a short-lived signed link, instead of the stored `/object/public/` link that
 * dies when the buckets go private. Only imports import-free modules: safe anywhere.
 */
import { MC_IMAGE_BUCKETS, SAFE_PATH, projectOrigin, validPath, type McImageBucket } from '@/lib/storage/durable-display-links'
import { repairSupabaseObjectUrl } from '@/lib/storage/parseSupabaseVideoUrl'

export interface McImageObject {
  bucket: McImageBucket
  path: string
}

const OBJECT_PATH = new RegExp(`^/storage/v1/object/(?:public|sign|authenticated)/(${MC_IMAGE_BUCKETS.join('|')})/(${SAFE_PATH})$`)

/**
 * The `A47` / `hero-images` object behind a stored public link (or a signed one a response handed
 * out), on this project's own storage host. Null for anything else: another host or project, another
 * bucket, a path outside the safe set (a handful of legacy uploads), or a value that is not a URL.
 * The query (a cache buster, a signed link's token) is ignored: the object is read afresh.
 */
export function mcImageObjectOf(url: string | null | undefined): McImageObject | null {
  if (!url) return null
  const origin = projectOrigin()
  if (!origin) return null
  let parsed: URL
  try {
    parsed = new URL(repairSupabaseObjectUrl(url.trim()))
  } catch {
    return null
  }
  if (parsed.origin !== origin) return null
  const match = OBJECT_PATH.exec(parsed.pathname)
  if (!match || !validPath(match[2])) return null
  return { bucket: match[1] as McImageBucket, path: match[2] }
}

/** `MC_IMAGE_SIGNED_LINKS=0` turns all of ENG-588 off: server and vendor fetches use the stored link as before. */
export function mcImageLinksDisabled(): boolean {
  return process.env.MC_IMAGE_SIGNED_LINKS === '0'
}

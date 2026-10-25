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

/**
 * The run whose folder holds this object: `CarouselVariants/{run}/…` and `Graphic/{run}/…` in `A47`,
 * `{run}/…` in `hero-images`. Null for any other layout (presenter portraits, legacy uploads), which
 * is never signed or read on a viewer's behalf.
 */
export function mcImageRunOf(bucket: McImageBucket, path: string): string | null {
  const segments = path.split('/')
  if (bucket === 'hero-images') return segments.length >= 2 ? segments[0] : null
  return (segments[0] === 'CarouselVariants' || segments[0] === 'Graphic') && segments.length >= 3 ? segments[1] : null
}

/**
 * ENG-588 step 2 — where the BROWSER fetches a picture's bytes (a ZIP, the Word download). A stored
 * `A47` / `hero-images` link of this project goes through `/api/media/download`, which, once it
 * has checked the viewer may see the object's run, redirects to a 2-minute signed link (`fetch`
 * follows it): the buckets are going private, and then the stored link answers 400. A signed link (a response just
 * handed it out) and any other link are fetched directly, as before.
 */
export function storedPictureFetchUrl(url: string, filename = 'picture'): string {
  if (!mcImageObjectOf(url) || url.includes('/object/sign/')) return url
  return `/api/media/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(filename)}`
}

/** `MC_IMAGE_SIGNED_LINKS=0` turns all of ENG-588 off: server and vendor fetches use the stored link as before. */
export function mcImageLinksDisabled(): boolean {
  return process.env.MC_IMAGE_SIGNED_LINKS === '0'
}

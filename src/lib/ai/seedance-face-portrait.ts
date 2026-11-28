import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import ffmpeg from 'ffmpeg-static'
import type { Seedance2Reference } from '@/lib/ai/ai-video-providers'
import {
  discardCreatedPortraits,
  isBytePlusAssetUri,
  prepareStaffSeedanceReferences,
  registerOwnedVirtualPortrait,
} from '@/lib/ai/byteplus-library'
import { arkAssetQuotaFull, arkAssetWriteRateLimited } from '@/lib/ai/byteplus-openapi'
import { detectReferenceFaces } from '@/lib/ai/mask-reference-faces'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'

const execute = promisify(execFile)

/**
 * Seedance 2.0 / 2.5 inputs that can carry a real face into BytePlus.
 * Text-only jobs have no reference. Audio never does. A raw face URL is refused,
 * so these roles go through a virtual portrait only after a face is found.
 */
export function seedanceReferenceCarriesLikeness(
  reference: Pick<Seedance2Reference, 'type' | 'role'>,
): boolean {
  if (reference.type === 'audio' || reference.role === 'reference_audio') return false
  return reference.role === 'reference_image'
    || reference.role === 'reference_video'
    || reference.role === 'first_frame'
    || reference.role === 'last_frame'
}

function imageMime(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

async function videoPoster(bytes: Buffer): Promise<Buffer | null> {
  if (!ffmpeg) return null
  const directory = await mkdtemp(join(tmpdir(), 'portrait-frame-'))
  try {
    const input = join(directory, 'in')
    const output = join(directory, 'frame.jpg')
    await writeFile(input, bytes)
    await execute(ffmpeg, [
      '-hide_banner', '-nostdin', '-ss', '0', '-i', input, '-frames:v', '1', '-q:v', '3', output,
    ], { timeout: 20_000 })
    return await readFile(output)
  } catch {
    return null
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** Saved on the job so a later privacy retry does not look at the files again. */
export type ReferenceFaceVerdict = 'clear' | 'portrait'

export interface ReferenceFaceScan {
  url: string
  verdict: ReferenceFaceVerdict
}

/** True when a face is visible, or when the check itself cannot tell. */
export async function referenceHasRealFace(bytes: Buffer, kind: 'image' | 'video'): Promise<boolean> {
  const still = kind === 'image' ? bytes : await videoPoster(bytes)
  if (!still) return true
  const mime = imageMime(still)
  if (!mime) return true
  try {
    const boxes = await detectReferenceFaces(still, mime)
    return boxes.length > 0
  } catch {
    return true
  }
}

async function downloadOwned(client: SupabaseClient, publisherId: string, url: string): Promise<Buffer | null> {
  const path = ownAiVideoStoragePath(url, publisherId)
  if (!path) return null
  const { data, error } = await client.storage.from('ai_videos').download(path)
  if (error || !data) return null
  return Buffer.from(await data.arrayBuffer())
}

function scanList(value: unknown): ReferenceFaceScan[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(entry => {
    if (!entry || typeof entry !== 'object') return []
    const scan = entry as ReferenceFaceScan
    if (typeof scan.url !== 'string') return []
    if (scan.verdict !== 'clear' && scan.verdict !== 'portrait') return []
    return [scan]
  })
}

/**
 * Seedance 2.0 / 2.5 jobs, staff or customer, register a virtual portrait for each
 * image or video that contains a real face, or that the scan could not clear. A
 * clean stop with zero faces stays a normal URL. Audio is never scanned.
 */
export async function registerDetectedFacePortraits(
  client: SupabaseClient,
  publisherId: string,
  references: Seedance2Reference[],
  hasFace: (bytes: Buffer, kind: 'image' | 'video') => Promise<boolean> = referenceHasRealFace,
  registerPortraits = true,
  accountIndex = 0,
): Promise<{ rejected: string | null; scans: ReferenceFaceScan[] }> {
  const candidates = references.filter(reference =>
    seedanceReferenceCarriesLikeness(reference) && !isBytePlusAssetUri(reference.url))
  const scans = (await Promise.all(candidates.map(async (reference): Promise<ReferenceFaceScan | null> => {
    if (!ownAiVideoStoragePath(reference.url, publisherId)) return null
    const kind = reference.type === 'video' ? 'video' as const : 'image' as const
    const bytes = await downloadOwned(client, publisherId, reference.url)
    const portrait = !bytes || await hasFace(bytes, kind)
    return { url: reference.url, verdict: portrait ? 'portrait' : 'clear' }
  }))).filter((scan): scan is ReferenceFaceScan => scan !== null)

  if (!registerPortraits) return { rejected: null, scans }

  for (const scan of scans) {
    if (scan.verdict !== 'portrait') continue
    const reference = candidates.find(entry => entry.url === scan.url)
    if (!reference) continue
    const assetType = reference.type === 'video' ? 'video' : 'image'
    const saved = await registerOwnedVirtualPortrait(client, publisherId, reference.url, assetType, accountIndex)
    if (saved.rejected) {
      return { rejected: 'BytePlus did not accept that virtual portrait. Use a different image.', scans }
    }
  }
  return { rejected: null, scans }
}

/** A video waiting for BytePlus asset room is looked at again after this long (ENG-1688). */
export const ASSET_POOL_RETRY_MS = 10 * 60 * 1000
/** A video still waiting this long after it was made fails and its usage is returned. */
export const ASSET_POOL_GIVE_UP_MS = 6 * 60 * 60 * 1000
export const ASSET_POOL_GAVE_UP_MESSAGE = 'BytePlus had no room for the face picture for 6 hours. Your usage was returned.'

/** ENG-2426: the face upload stayed rate-limited (or out of time) for the same 6-hour wait. Never sent, so it is refunded. */
export const FACE_UPLOAD_LIMITED_GAVE_UP_MESSAGE = 'BytePlus could not take the face picture for 6 hours. Your usage was returned.'

/** Options for a video sent back to the queue to wait for asset room: the portrait check runs again later. */
export function waitForAssetPool(options: Record<string, unknown>, now = Date.now()): Record<string, unknown> {
  return {
    ...options,
    facePortraitChecked: false,
    portraitPoolRetryAt: new Date(now + ASSET_POOL_RETRY_MS).toISOString(),
  }
}

/** True once a video has waited long enough to stop. A missing or bad date never expires. */
export function assetPoolWaitExpired(createdAt: unknown, now = Date.now()): boolean {
  if (typeof createdAt !== 'string') return false
  const created = new Date(createdAt).getTime()
  return Number.isFinite(created) && now - created >= ASSET_POOL_GIVE_UP_MS
}

type CreatedPortrait = { id: string; assetId: string | null; updatedAt?: string }

/** Space CreateAsset calls so a 3–4 face story does not burn the write QPM in one burst (ENG-2426). */
export const CREATE_ASSET_GAP_MS = 2_000

/**
 * ENG-2426: one call's whole face upload (CreateAsset retries + Active polls, every file) stays
 * inside this, so a 4-face video never runs a 300 s route or the queue drain out of time. Files
 * still left are deferred to the queue like a write-QPM limit.
 */
export const PORTRAIT_UPLOAD_CALL_BUDGET_MS = 75_000

/**
 * Register each file in order. When BytePlus has no asset room left (ENG-1688), the
 * portraits this call already created are deleted again and `quotaFull` is returned, so the
 * caller can offer the overflow vendor or wait without leaving an unused asset behind.
 *
 * ENG-2426: write QPM (`QuotaWriteQPMExceeded`) is retryable inside CreateAsset; if it still
 * fails, `rateLimited` is returned and already-Active portraits are kept for the next drain.
 */
async function registerAll(
  client: SupabaseClient,
  publisherId: string,
  files: { url: string; assetType: 'image' | 'video' }[],
  accountIndex: number,
  options: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<{ rejected: boolean; quotaFull: boolean; rateLimited: boolean }> {
  const sleep = options.sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)))
  const now = options.now ?? Date.now
  const deadline = now() + PORTRAIT_UPLOAD_CALL_BUDGET_MS
  const created: CreatedPortrait[] = []
  let createdThisCall = 0
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    if (index > 0 && now() >= deadline) {
      console.warn('[seedance-face] face upload out of time; deferring remaining portraits', {
        publisherId,
        accountIndex,
        done: index,
        remaining: files.length - index,
      })
      return { rejected: false, quotaFull: false, rateLimited: true }
    }
    if (createdThisCall > 0) await sleep(CREATE_ASSET_GAP_MS)
    let saved: Awaited<ReturnType<typeof registerOwnedVirtualPortrait>>
    try {
      saved = await registerOwnedVirtualPortrait(client, publisherId, file.url, file.assetType, accountIndex, { deadline })
    } catch (err) {
      if (arkAssetWriteRateLimited(err)) {
        console.warn('[seedance-face] CreateAsset rate-limited after retries; deferring remaining portraits', {
          publisherId,
          accountIndex,
          done: created.length,
          remaining: files.length - index,
          path: file.url.slice(0, 120),
        })
        return { rejected: false, quotaFull: false, rateLimited: true }
      }
      if (!arkAssetQuotaFull(err)) throw err
      await discardCreatedPortraits(client, publisherId, created, accountIndex)
      return { rejected: false, quotaFull: true, rateLimited: false }
    }
    if (saved.rejected) return { rejected: true, quotaFull: false, rateLimited: false }
    if (!saved.reused) {
      createdThisCall += 1
      created.push({ id: saved.id, assetId: saved.assetId, updatedAt: saved.updatedAt })
    }
  }
  return { rejected: false, quotaFull: false, rateLimited: false }
}

/** Upload portraits already marked by a scan. The video account is chosen before this runs. */
export async function uploadScannedPortraits(
  client: SupabaseClient,
  publisherId: string,
  references: Seedance2Reference[],
  scans: ReferenceFaceScan[],
  accountIndex: number,
): Promise<{ rejected: string | null; quotaFull: boolean; rateLimited: boolean }> {
  const candidates = references.filter(reference =>
    seedanceReferenceCarriesLikeness(reference) && !isBytePlusAssetUri(reference.url))
  const files = scans.flatMap(scan => {
    if (scan.verdict !== 'portrait') return []
    const reference = candidates.find(entry => entry.url === scan.url)
    if (!reference) return []
    return [{ url: reference.url, assetType: reference.type === 'video' ? 'video' as const : 'image' as const }]
  })
  console.info('[seedance-face] uploading scanned portraits', {
    publisherId,
    accountIndex,
    count: files.length,
    paths: files.map(file => file.url.replace(/\?.*$/, '').slice(-80)),
  })
  const outcome = await registerAll(client, publisherId, files, accountIndex)
  if (outcome.rejected) {
    return {
      rejected: 'BytePlus did not accept that virtual portrait. Use a different image.',
      quotaFull: false,
      rateLimited: false,
    }
  }
  return { rejected: null, quotaFull: outcome.quotaFull, rateLimited: outcome.rateLimited }
}

function storedReferences(options: Record<string, unknown>): Seedance2Reference[] {
  if (!Array.isArray(options.references)) return []
  return options.references.filter((entry): entry is Seedance2Reference => {
    if (!entry || typeof entry !== 'object') return false
    const ref = entry as Seedance2Reference
    return typeof ref.url === 'string' && (ref.type === 'image' || ref.type === 'video' || ref.type === 'audio')
  })
}

/**
 * BytePlus already refused this Seedance job because of a real person.
 * Register only pictures the saved scan marked as a face or could not clear.
 * A picture the scan already cleared stays its normal link. The retry does not
 * look at the files again. One retry only. Audio stays out. A file we do not
 * own stays failed.
 */
export async function retrySeedanceReferencesAsPortraits(
  client: SupabaseClient,
  publisherId: string,
  options: Record<string, unknown>,
  accountIndex = 0,
): Promise<
  | { ok: true; options: Record<string, unknown> }
  | { ok: false; giveUp: boolean; quotaFull?: true }
> {
  if (options.portraitRetry === true) return { ok: false, giveUp: true }

  const references = storedReferences(options)
  const cleared = new Set(scanList(options.referenceFaceScans)
    .filter(scan => scan.verdict === 'clear')
    .map(scan => scan.url))
  const likeness = references.filter(reference =>
    seedanceReferenceCarriesLikeness(reference)
    && !isBytePlusAssetUri(reference.url)
    && ownAiVideoStoragePath(reference.url, publisherId)
    && !cleared.has(reference.url))
  if (likeness.length === 0) return { ok: false, giveUp: cleared.size > 0 }

  const registered = await registerAll(
    client,
    publisherId,
    likeness.map(reference => ({ url: reference.url, assetType: reference.type === 'video' ? 'video' as const : 'image' as const })),
    accountIndex,
  )
  // BytePlus is out of asset room: not this job's fault, so it waits instead of failing.
  if (registered.quotaFull) return { ok: false, giveUp: false, quotaFull: true }
  if (registered.rejected) return { ok: false, giveUp: true }

  const prepared = await prepareStaffSeedanceReferences(client, publisherId, references, accountIndex)
  if (prepared.rejected) return { ok: false, giveUp: true }
  const holdsPortrait = prepared.references.some(reference => isBytePlusAssetUri(reference.url))
  if (!holdsPortrait && !prepared.pending) return { ok: false, giveUp: true }

  const next: Record<string, unknown> = {
    ...options,
    references: prepared.references,
    facePortraitChecked: true,
    portraitRetry: true,
  }
  if (prepared.pending) next.byteplusLibraryPending = true
  else delete next.byteplusLibraryPending
  if (holdsPortrait) next.virtualPortraitRelease = 'pending'
  return { ok: true, options: next }
}

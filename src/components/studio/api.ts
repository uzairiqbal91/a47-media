'use client'

import { clipContentType, DIRECT_PICTURE_ABOVE_BYTES, pictureContentType } from '@/lib/studio/clips'
import { HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES, looksLikeHeicFile } from '@/lib/media/heic-shared'
import { createClient as createBrowserClient } from '@/lib/supabase/client'
import { withUploadType } from '@/lib/storage/typed-file'
import type { StudioModel } from '@/lib/studio/models'
import type { StudioAssetView, StudioInput, StudioInputRole, StudioJobView, StudioOverview, StudioSettingsView } from '@/lib/studio/types'

export interface CatalogueEntry {
  slug: string
  title: string
  description: string
  outputType: 'image' | 'video'
  operationTypes: string[]
}

/**
 * The request may have reached the server, but no clear answer came back: the connection dropped
 * or hung, a laptop woke, or a gateway error page arrived. Unlike a refusal, the work may have been
 * done, so a Generate keeps its press id for the next press rather than being treated as failed.
 */
export class StudioAnswerLost extends Error {
  constructor() {
    super('Studio didn’t get a clear answer from the server. Try again.')
    this.name = 'StudioAnswerLost'
  }
}

/** A Generate press no job has confirmed yet: what it sent, and the id a re-press of it reuses. */
export interface UnconfirmedPress {
  key: string
  id: string
}

/** The same job pressed again reuses its unconfirmed press's id, so the server returns that job. */
export function pressIdFor(unconfirmed: UnconfirmedPress | null, key: string, mint: () => string = () => crypto.randomUUID()): string {
  return unconfirmed?.key === key ? unconfirmed.id : mint()
}

const UNREADABLE = Symbol('unreadable')
/** Long enough for the slowest route (a proxied link read, a paid submit); a hung socket still ends. */
const DEFAULT_TIMEOUT_MS = 180_000
/** The background refresh: its next turn is seconds away, so a stuck one should give way quickly. */
const POLL_TIMEOUT_MS = 30_000
/** Converting a clip can take most of the route's five minutes; the wait outlasts the route. */
const CLIP_FINALIZE_TIMEOUT_MS = 320_000

/** Storage's own refusals say what is wrong; only a failed connection is the person's to retry. */
function storageUploadMessage(name: string, raw: string, picture: boolean): string {
  if (/mime|content.?type|not supported/i.test(raw)) {
    return `Studio’s storage doesn’t accept “${name}” as it is. ${picture ? 'Try a JPEG, PNG or WebP picture.' : 'Try an MP4 or MOV video, or an MP3, WAV or M4A sound file.'}`
  }
  if (/size|too large|exceeded/i.test(raw)) return `“${name}” is too large for Studio’s storage. ${picture ? 'Export it smaller.' : 'Trim it or export it smaller.'}`
  return `Couldn’t upload “${name}”. Check your connection and add it again.`
}

async function call<T>(input: string, init?: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  let res: Response
  try {
    res = await fetch(input, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      headers: { ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) },
    })
  } catch (err) {
    // A caller's cancel stays a cancel; a timeout or a dropped connection is a lost answer.
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new StudioAnswerLost()
  }
  const json = (await res.json().catch((err: unknown) => {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    return UNREADABLE
  })) as (T & { error?: string }) | typeof UNREADABLE
  if (json === UNREADABLE) {
    // Our routes always answer in JSON, so an unreadable answer is a cut-off body or a platform
    // error page (a 502/504 after the work may have started), not the route's own refusal.
    // Read as an empty success, the job list once crashed with "t is not iterable".
    if (res.ok || res.status >= 500) throw new StudioAnswerLost()
    throw new Error(`Request failed (${res.status})`)
  }
  if (!res.ok) throw new Error(json?.error || `Request failed (${res.status})`)
  return json
}

/** A file too big for a function's 4.5 MB body: a slot in storage, the upload, then Studio's finalize. */
async function uploadDirect(file: File, contentType: string): Promise<{ asset: StudioAssetView }> {
  const slot = await call<{ bucket: string; path: string; token: string }>('/api/studio/clips', {
    method: 'POST',
    body: JSON.stringify({ contentType, bytes: file.size }),
  })
  // The File itself carries the type: storage reads the part's own type, not an option (ENG-840).
  const { error } = await createBrowserClient().storage.from(slot.bucket).uploadToSignedUrl(slot.path, slot.token, withUploadType(file, contentType))
  if (error) throw new Error(storageUploadMessage(file.name, error.message, contentType.startsWith('image/')))
  const finalize = () =>
    call<{ asset: StudioAssetView }>('/api/studio/clips/finalize', { method: 'POST', body: JSON.stringify({ path: slot.path }) }, CLIP_FINALIZE_TIMEOUT_MS)
  try {
    return await finalize()
  } catch (err) {
    // Finalizing twice ends in one asset, and the upload is kept until it does: ask once more.
    if (err instanceof StudioAnswerLost) return finalize()
    throw err
  }
}

export const studioApi = {
  overview: () => call<StudioOverview>('/api/studio/overview', undefined, POLL_TIMEOUT_MS),
  models: () => call<{ featured: StudioModel[]; catalogue: CatalogueEntry[] }>('/api/studio/models'),
  jobs: (params: { scope?: 'all' | 'mine' | 'active'; kind?: 'image' | 'video' | null; limit?: number }) => {
    const q = new URLSearchParams()
    if (params.scope) q.set('scope', params.scope)
    if (params.kind) q.set('kind', params.kind)
    if (params.limit) q.set('limit', String(params.limit))
    return call<{ jobs: StudioJobView[] }>(`/api/studio/jobs?${q.toString()}`, undefined, POLL_TIMEOUT_MS)
  },
  job: (id: string) => call<{ job: StudioJobView }>(`/api/studio/jobs/${id}`),
  create: (body: {
    modelId?: string
    catalogue?: CatalogueEntry
    prompt: string
    promptOriginal?: string
    options: Record<string, string | number | boolean>
    inputs: StudioInput[]
    /** One Generate press: sent again, the server returns the job it already made (`replayed`). */
    clientRequestId: string
  }) => call<{ job: StudioJobView | null; replayed?: boolean }>('/api/studio/jobs', { method: 'POST', body: JSON.stringify(body) }),
  cancel: (id: string) => call<{ job: StudioJobView }>(`/api/studio/jobs/${id}`, { method: 'DELETE' }),
  markViewed: (id: string) => call<{ ok: true }>(`/api/studio/jobs/${id}`, { method: 'PATCH' }),
  enhance: (body: {
    modelId?: string
    catalogue?: CatalogueEntry
    prompt: string
    options: Record<string, string | number | boolean>
    inputs: { assetId: string; role: StudioInputRole }[]
  }) => call<{ prompt: string; note: string }>('/api/studio/enhance', { method: 'POST', body: JSON.stringify(body) }),
  /** Read one pasted link into a reference picture (ENG-829); rejects with the plain reason it could not. */
  readLink: (url: string) => call<{ asset: StudioAssetView }>('/api/studio/links', { method: 'POST', body: JSON.stringify({ url }) }),
  /**
   * A video or sound clip (ENG-831): sent straight to storage, since a function's request body caps
   * at 4.5 MB, then checked, converted and measured by Studio. Finalizing twice is safe.
   */
  uploadClip: (file: File) => uploadDirect(file, clipContentType(file.name, file.type) ?? file.type),
  /** A picture: over 4 MB it goes straight to storage the same way (ENG-838), otherwise as a form. HEIC always goes as a form. */
  upload: (file: File) => {
    // A HEIC photo is converted to JPEG by the form route; storage itself never takes HEIC (ENG-1117).
    if (looksLikeHeicFile(file) && file.size > HEIC_UPLOAD_MAX_BYTES) return Promise.reject(new Error(HEIC_TOO_BIG_MESSAGE))
    if (file.size > DIRECT_PICTURE_ABOVE_BYTES) return uploadDirect(file, pictureContentType(file.name, file.type))
    const form = new FormData()
    form.append('file', file)
    return call<{ asset: StudioAssetView }>('/api/studio/uploads', { method: 'POST', body: form })
  },
  settings: () => call<StudioSettingsView>('/api/studio/settings'),
  saveSettings: (body: { perPersonMaxActive: number; maxConcurrent: number; higgsfieldBalanceUsd?: number }) =>
    call<StudioSettingsView>('/api/studio/settings', { method: 'PUT', body: JSON.stringify(body) }),
}

export function formatUsd(n: number): string {
  return `$${n.toFixed(2)}`
}

export function formatEta(seconds: number | null): string {
  if (seconds === null) return 'usually 1 to 3 min'
  if (seconds < 60) return `about ${Math.max(10, Math.round(seconds / 10) * 10)} s`
  const m = Math.floor(seconds / 60)
  const s = Math.round((seconds % 60) / 10) * 10
  return s > 0 ? `about ${m} min ${s} s` : `about ${m} min`
}

export function timeAgo(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime())
  const m = Math.floor(diff / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.floor(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

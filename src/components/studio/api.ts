'use client'

import type { StudioModel } from '@/lib/studio/models'
import type { StudioAssetView, StudioInput, StudioInputRole, StudioJobView, StudioOverview, StudioSettingsView } from '@/lib/studio/types'

export interface CatalogueEntry {
  slug: string
  title: string
  description: string
  outputType: 'image' | 'video'
  operationTypes: string[]
}

async function call<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, { ...init, headers: { ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) } })
  const json = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`)
  return json
}

export const studioApi = {
  overview: () => call<StudioOverview>('/api/studio/overview'),
  models: () => call<{ featured: StudioModel[]; catalogue: CatalogueEntry[] }>('/api/studio/models'),
  jobs: (params: { scope?: 'all' | 'mine' | 'active'; kind?: 'image' | 'video' | null; limit?: number }) => {
    const q = new URLSearchParams()
    if (params.scope) q.set('scope', params.scope)
    if (params.kind) q.set('kind', params.kind)
    if (params.limit) q.set('limit', String(params.limit))
    return call<{ jobs: StudioJobView[] }>(`/api/studio/jobs?${q.toString()}`)
  },
  job: (id: string) => call<{ job: StudioJobView }>(`/api/studio/jobs/${id}`),
  create: (body: {
    modelId?: string
    catalogue?: CatalogueEntry
    prompt: string
    promptOriginal?: string
    options: Record<string, string | number | boolean>
    inputs: StudioInput[]
  }) => call<{ job: StudioJobView }>('/api/studio/jobs', { method: 'POST', body: JSON.stringify(body) }),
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
  upload: (file: File) => {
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

/** Shared Studio shapes (ENG-721). Server rows are mapped to these before reaching the browser. */

export type StudioKind = 'image' | 'video'

/** What a stored file is. Only an uploaded reference can be a sound clip (ENG-831); a job never is. */
export type StudioAssetKind = StudioKind | 'audio'

/**
 * The status ladder. `waiting` → `rendering` → `saving` → `ready`; `failed`, `canceled` and
 * `unconfirmed` are terminal. `unconfirmed` means a paid submit Higgsfield never acknowledged: it
 * may have run and been charged, so it is never re-sent, and a late webhook can still adopt it. `saving` is the window between Higgsfield finishing and our copy landing in the
 * bucket — a job is never `ready` on a Higgsfield URL alone, because that URL dies in ~7 days.
 */
export type StudioStatus = 'waiting' | 'rendering' | 'saving' | 'ready' | 'failed' | 'canceled' | 'unconfirmed'

export const ACTIVE_STATUSES: readonly StudioStatus[] = ['waiting', 'rendering', 'saving']
export const RENDERING_STATUSES: readonly StudioStatus[] = ['rendering', 'saving']

/**
 * What an attached input is for. `edit` and `extend` name the video a Seedance 2.5 edit or
 * extension works on (ENG-832): the role carries the task, so the endpoint follows from the inputs.
 */
export type StudioInputRole = 'start' | 'end' | 'reference' | 'edit' | 'extend'

export const STUDIO_INPUT_ROLES: readonly StudioInputRole[] = ['start', 'end', 'reference', 'edit', 'extend']

/** The role of the video a Seedance edit or extension works on (ENG-832). */
export function isSourceRole(role: StudioInputRole): role is 'edit' | 'extend' {
  return role === 'edit' || role === 'extend'
}

/** A stored or requested role, or null for anything else. Every reader of `inputs` goes through this. */
export function parseInputRole(raw: unknown): StudioInputRole | null {
  return typeof raw === 'string' && (STUDIO_INPUT_ROLES as readonly string[]).includes(raw) ? (raw as StudioInputRole) : null
}

export interface StudioInput {
  assetId: string
  role: StudioInputRole
}

export interface StudioAssetView {
  id: string
  kind: StudioAssetKind
  source: 'generated' | 'upload' | 'link'
  /** The link a `link` picture was taken from (ENG-829); null otherwise. */
  sourceUrl: string | null
  /** What the linked page called the item, when it said. */
  linkTitle: string | null
  url: string
  thumbnailUrl: string | null
  width: number | null
  height: number | null
  durationSeconds: number | null
  bytes: number | null
  mimeType: string
}

export interface StudioJobView {
  id: string
  createdBy: string
  creatorName: string
  kind: StudioKind
  modelId: string
  modelTitle: string
  endpoint: string
  prompt: string
  promptOriginal: string | null
  options: Record<string, string | number | boolean>
  inputs: StudioInput[]
  status: StudioStatus
  errorMessage: string | null
  costEstimateUsd: number
  createdAt: string
  submittedAt: string | null
  completedAt: string | null
  viewedAt: string | null
  /** 1-based place in the waiting line; null once rendering. */
  queuePosition: number | null
  /** Seconds, from the last finished jobs of this model; null until we have data. */
  etaSeconds: number | null
  assets: StudioAssetView[]
  /**
   * A Seedance extension's new part on its own, when `assets[0]` is it joined onto the original
   * (ENG-844): a secondary download. Null for every other job, and for an extension kept unjoined.
   */
  extensionPart: StudioAssetView | null
  inputAssets: StudioAssetView[]
}

export interface StudioOverview {
  /** Running Higgsfield balance (ENG-728); null until an admin has confirmed a figure once. */
  balance: { confirmedUsd: number; confirmedAt: string; spentSinceUsd: number; estimatedUsd: number } | null
  slots: { max: number; busy: number; waiting: number; perPersonMax: number; mineActive: number }
  newReadyCount: number
  isAdmin: boolean
  configured: boolean
}

export interface StudioSettingsView {
  perPersonMaxActive: number
  maxConcurrent: number
  higgsfieldBalanceUsd: number | null
  higgsfieldBalanceConfirmedAt: string | null
  updatedAt: string
}

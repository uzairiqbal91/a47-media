/**
 * ENG-1693 — find face pictures in production's BytePlus library that production never recorded.
 *
 * Staging, previews and local dev share production's BytePlus accounts and upload into the same
 * `a47-virtual-portraits` group, but their release retries never run (Vercel crons are production
 * only) and production's release path reads only production's database. Their leftovers fill the
 * pool that broke every production face video on 25 Oct (ENG-1688).
 *
 * DRY RUN: this module only reports. A picture counts as an orphan when it sits in a group named
 * {@link VIRTUAL_PORTRAIT_GROUP_NAME}, production has no `byteplus_library_assets` row for it, no
 * open production video references it, and BytePlus neither created it nor used it in a video
 * within {@link ORPHAN_PORTRAIT_MIN_AGE_MS}. A picture with no readable time is kept.
 * Real-person scan groups are never listed. Running this anywhere but production would report
 * production's own pictures as orphans, so the cron route refuses other environments.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountCount, portraitAccountCandidates, portraitCredentialsForAccount } from './byteplus-accounts'
import { VIRTUAL_PORTRAIT_GROUP_NAME, portraitAssetIds } from './byteplus-library'
import { listAigcAssetGroups, listArkAssets, type ArkAssetSummary, type ArkCredentials } from './byteplus-openapi'

export const ORPHAN_PORTRAIT_MIN_AGE_MS = 72 * 60 * 60 * 1000
const OPEN_GENERATION = ['pending', 'processing', 'downloading']
const ID_CHUNK = 100

export interface ArkLibrary {
  listGroups(credentials?: ArkCredentials): Promise<{ id: string; name: string }[]>
  listAssets(groupIds: string[], credentials?: ArkCredentials): Promise<{ assets: ArkAssetSummary[]; complete: boolean }>
}

const LIVE_LIBRARY: ArkLibrary = { listGroups: listAigcAssetGroups, listAssets: listArkAssets }

export interface OrphanPortraitReport {
  account: number
  groups: number
  listed: number
  tracked: number
  tooNew: number
  noTime: number
  orphans: { id: string; ageHours: number }[]
  /** False when BytePlus had more pages than were read. */
  complete: boolean
  error?: string
}

export function classifyPortraitAssets(
  assets: ArkAssetSummary[],
  tracked: ReadonlySet<string>,
  now: number,
): Pick<OrphanPortraitReport, 'listed' | 'tracked' | 'tooNew' | 'noTime' | 'orphans'> {
  const report = { listed: assets.length, tracked: 0, tooNew: 0, noTime: 0, orphans: [] as OrphanPortraitReport['orphans'] }
  for (const asset of assets) {
    if (tracked.has(asset.id)) report.tracked += 1
    else if (asset.lastActiveAtMs === null) report.noTime += 1
    else if (now - asset.lastActiveAtMs < ORPHAN_PORTRAIT_MIN_AGE_MS) report.tooNew += 1
    else report.orphans.push({ id: asset.id, ageHours: Math.floor((now - asset.lastActiveAtMs) / 3_600_000) })
  }
  return report
}

/**
 * Asset ids production knows about: a library row, or a reference from a video still running.
 * The client stays the untyped Supabase client. A hand-written query shape makes `next build`
 * fail with "Type instantiation is excessively deep" where the cron passes `createServiceClient()`.
 */
async function trackedAssetIds(client: SupabaseClient, assetIds: string[]): Promise<Set<string>> {
  const tracked = new Set<string>()
  for (let start = 0; start < assetIds.length; start += ID_CHUNK) {
    const chunk = assetIds.slice(start, start + ID_CHUNK)
    const { data, error } = await client.from('byteplus_library_assets').select('byteplus_asset_id').in('byteplus_asset_id', chunk)
    if (error) throw new Error(error.message)
    for (const row of data ?? []) {
      const id = (row as { byteplus_asset_id?: unknown }).byteplus_asset_id
      if (typeof id === 'string') tracked.add(id)
    }
  }
  const { data, error } = await client.from('ai_video_generations').select('options').in('status', OPEN_GENERATION).limit(1000)
  if (error) throw new Error(error.message)
  for (const row of data ?? []) {
    const options = (row as { options?: unknown }).options
    for (const id of portraitAssetIds(options)) tracked.add(id)
    const carried = options && typeof options === 'object' ? (options as { virtualPortraitAssets?: unknown }).virtualPortraitAssets : null
    if (Array.isArray(carried)) for (const id of carried) if (typeof id === 'string') tracked.add(id)
  }
  return tracked
}

export async function findOrphanPortraits(
  client: SupabaseClient,
  now: number,
  library: ArkLibrary = LIVE_LIBRARY,
): Promise<OrphanPortraitReport[]> {
  const reports: OrphanPortraitReport[] = []
  for (const account of portraitAccountCandidates(getAccountCount())) {
    const empty: OrphanPortraitReport = { account, groups: 0, listed: 0, tracked: 0, tooNew: 0, noTime: 0, orphans: [], complete: true }
    try {
      const credentials = portraitCredentialsForAccount(account) ?? undefined
      const groupIds = (await library.listGroups(credentials))
        .filter(group => group.name === VIRTUAL_PORTRAIT_GROUP_NAME)
        .map(group => group.id)
      const { assets, complete } = await library.listAssets(groupIds, credentials)
      const tracked = await trackedAssetIds(client, assets.map(asset => asset.id))
      reports.push({ ...empty, groups: groupIds.length, complete, ...classifyPortraitAssets(assets, tracked, now) })
    } catch (err) {
      reports.push({ ...empty, complete: false, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return reports
}

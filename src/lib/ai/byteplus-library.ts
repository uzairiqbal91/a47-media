import type { SupabaseClient } from '@supabase/supabase-js'
import type { Seedance2Reference } from '@/lib/ai/ai-video-providers'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { AI_VIDEO_BUCKET, signStudioObjectUrls, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { portraitAccountsWithKeys, portraitCredentialsForAccount, type PortraitCredentials } from '@/lib/ai/byteplus-accounts'
import {
  arkAssetAlreadyGone,
  BytePlusArkError,
  createAigcAssetGroup,
  CREATE_ARK_ASSET_RETRY_BUDGET_MS,
  createArkAsset,
  deleteArkAsset,
  getArkAssetStatus,
  listAigcAssetGroups,
  type ArkCredentials,
} from '@/lib/ai/byteplus-openapi'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

export type LibraryAssetStatus = 'processing' | 'active' | 'failed'

export const VIRTUAL_PORTRAIT_GROUP_NAME = 'a47-virtual-portraits'

const OPEN_GENERATION = ['pending', 'processing', 'downloading']

export function virtualPortraitToken(publisherId: string, accountIndex = 0): string {
  if (accountIndex <= 0) return `virtual:${publisherId}`
  return `virtual:${publisherId}:${accountIndex}`
}

/** Position stored in the portrait token. The original account has no suffix. */
export function accountIndexFromPortraitToken(token: string, publisherId: string): number | null {
  const base = `virtual:${publisherId}`
  if (token === base) return 0
  const prefix = `${base}:`
  if (!token.startsWith(prefix)) return null
  const suffix = token.slice(prefix.length)
  if (!/^[1-9]\d*$/.test(suffix)) return null
  return Number(suffix)
}

function credentialsFor(accountIndex: number): ArkCredentials | undefined {
  const pair: PortraitCredentials | null = portraitCredentialsForAccount(accountIndex)
  return pair ?? undefined
}

export interface LibraryAssetRow {
  source_path: string
  byteplus_asset_id: string | null
  status: LibraryAssetStatus
  group_id?: string | null
}

const ASSET_URI = /^asset:\/\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function byteplusAssetUri(assetId: string): string {
  return `asset://${assetId}`
}

export function isBytePlusAssetUri(url: string): boolean {
  return ASSET_URI.test(url)
}

/**
 * Longer than one request's CreateAsset retries plus its Active poll (and the routes' 300 s
 * maxDuration), so a row with no asset id younger than this still belongs to a live upload.
 */
export const PORTRAIT_UPLOAD_IN_FLIGHT_MS = 6 * 60_000

/** A `processing` row with no BytePlus asset id yet, written moments ago: someone is uploading it. */
export function portraitUploadInFlight(
  row: { status: LibraryAssetStatus; byteplus_asset_id: string | null; updated_at?: string | null },
  now = Date.now(),
): boolean {
  if (row.status !== 'processing' || row.byteplus_asset_id) return false
  const stamp = row.updated_at ? Date.parse(row.updated_at) : Number.NaN
  return Number.isFinite(stamp) && now - stamp < PORTRAIT_UPLOAD_IN_FLIGHT_MS
}

/**
 * A saved photo is sent once. A rejected photo is not sent again.
 * A row with no BytePlus asset id is incomplete (insert then failed mid-upload) — upload again.
 */
export function registrationDecision(
  status: LibraryAssetStatus | null,
  assetId?: string | null,
): 'create' | 'reuse' | 'reject' {
  if (status === null) return 'create'
  if (status === 'failed') return 'reject'
  if (!assetId) return 'create'
  return 'reuse'
}

export function applyLibraryToReferences(
  references: Seedance2Reference[],
  rows: LibraryAssetRow[],
  pathOf: (url: string) => string | null,
): { references: Seedance2Reference[]; pending: boolean; rejected: string | null } {
  const byPath = new Map(rows.map(row => [row.source_path, row]))
  const next: Seedance2Reference[] = []
  let pending = false
  for (const reference of references) {
    if (isBytePlusAssetUri(reference.url)) {
      next.push(reference)
      continue
    }
    const path = pathOf(reference.url)
    const row = path ? byPath.get(path) : undefined
    if (!row) {
      next.push(reference)
      continue
    }
    if (row.status === 'failed') {
      return {
        references,
        pending: false,
        rejected: 'BytePlus did not accept that virtual portrait. Use a different image.',
      }
    }
    if (row.status !== 'active' || !row.byteplus_asset_id) {
      pending = true
      next.push(reference)
      continue
    }
    next.push({
      ...reference,
      url: byteplusAssetUri(row.byteplus_asset_id),
      ...(path ? { previewPath: path } : {}),
    })
  }
  return { references: next, pending, rejected: null }
}

type LibraryClient = SupabaseClient

export async function loadLibraryAssets(
  client: LibraryClient,
  publisherId: string,
  sourcePaths: string[],
): Promise<LibraryAssetRow[]> {
  if (sourcePaths.length === 0) return []
  const { data, error } = await client
    .from('byteplus_library_assets' as never)
    .select('source_path, byteplus_asset_id, status, group_id')
    .eq('publisher_id', publisherId)
    .in('source_path', sourcePaths)
  if (error) throw new Error(error.message)
  return (data ?? []) as LibraryAssetRow[]
}

/**
 * One AIGC group per person per BytePlus account. Real-person scan groups are never created or reused.
 *
 * ENG-2422: a group_id saved under another env's BytePlus keys (e.g. localhost ARK/OpenAPI account
 * vs preview) is invisible to CreateAsset on this account. Always confirm the id against
 * ListAssetGroups for the current credentials; when missing, rebind to a live group and update
 * the people row so the next upload does not 500 with "Could not check the face library".
 */
export async function ensureVirtualPortraitGroup(
  client: LibraryClient,
  publisherId: string,
  accountIndex = 0,
): Promise<{ personId: string; groupId: string }> {
  const token = virtualPortraitToken(publisherId, accountIndex)
  const credentials = credentialsFor(accountIndex)
  const { data: existing, error } = await client
    .from('byteplus_library_people' as never)
    .select('id, group_id')
    .eq('publisher_id', publisherId)
    .eq('byted_token', token)
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = existing as { id: string; group_id: string | null } | null

  const groups = await listAigcAssetGroups(credentials)
  const liveIds = new Set(groups.map(group => group.id))
  if (row?.group_id && liveIds.has(row.group_id)) {
    return { personId: row.id, groupId: row.group_id }
  }

  let named = groups.find(group => group.name === VIRTUAL_PORTRAIT_GROUP_NAME)
  let groupId = named?.id
  if (!groupId) {
    try {
      groupId = await createAigcAssetGroup(VIRTUAL_PORTRAIT_GROUP_NAME, credentials)
    } catch (err) {
      // ENG-2426: name already exists on another page / race — re-list and bind to the live one.
      const again = await listAigcAssetGroups(credentials)
      named = again.find(group => group.name === VIRTUAL_PORTRAIT_GROUP_NAME)
      groupId = named?.id
      if (!groupId) throw err
      console.warn('[byteplus-library] CreateAssetGroup failed; rebound to existing named group', {
        publisherId,
        accountIndex,
        code: err instanceof BytePlusArkError ? err.code : undefined,
        message: err instanceof Error ? err.message : String(err),
        groupId,
      })
    }
  }
  if (row?.group_id && row.group_id !== groupId) {
    console.warn(
      '[byteplus-library] virtual portrait group missing on this BytePlus account; rebinding',
      { publisherId, accountIndex, previousGroupId: row.group_id, groupId },
    )
  }
  const saved = row
    ? await client
      .from('byteplus_library_people' as never)
      .update({ group_id: groupId, status: 'verified', updated_at: new Date().toISOString() } as never)
      .eq('id', row.id)
      .eq('publisher_id', publisherId)
      .select('id')
      .limit(1)
      .maybeSingle()
    : await client
      .from('byteplus_library_people' as never)
      .insert({
        publisher_id: publisherId,
        byted_token: token,
        group_id: groupId,
        status: 'verified',
      } as never)
      .select('id')
      .limit(1)
      .maybeSingle()
  if (saved.error || !saved.data) throw new Error(saved.error?.message || 'Could not save the virtual portrait group')
  return { personId: (saved.data as { id: string }).id, groupId }
}

/**
 * ENG-2422: an asset id registered under another BytePlus account answers NotFound here.
 * Incomplete rows (no id) and gone assets must be uploaded again on this account.
 *
 * ENG-2426: a row that is still `processing` with an asset id must be reused — never re-uploaded.
 * BytePlus often needs tens of seconds to mark Active; re-uploading on every Run now duplicates
 * assets and still leaves the job with nothing Active. Transient GetAsset errors also reuse.
 */
export async function portraitAssetDecisionOnAccount(
  status: LibraryAssetStatus | null,
  assetId: string | null | undefined,
  credentials?: ArkCredentials,
): Promise<'create' | 'reuse' | 'reject'> {
  const decided = registrationDecision(status, assetId)
  if (decided !== 'reuse' || !assetId) return decided
  // Trust an in-flight upload: GetAsset is flaky while Processing, and a NotFound here would
  // wrongly create a second asset for the same photo.
  if (status === 'processing') return 'reuse'
  try {
    const live = await getArkAssetStatus(assetId, credentials)
    if (live === 'failed') return 'reject'
    return 'reuse'
  } catch (err) {
    if (arkAssetAlreadyGone(err)) return 'create'
    console.error('[byteplus-library] GetAsset check failed; reusing stored asset', {
      assetId,
      status,
      code: err instanceof BytePlusArkError ? err.code : undefined,
      message: err instanceof Error ? err.message : String(err),
    })
    return 'reuse'
  }
}

function arkAssetType(assetType: 'image' | 'video' | 'audio'): 'Image' | 'Video' | 'Audio' {
  if (assetType === 'video') return 'Video'
  if (assetType === 'audio') return 'Audio'
  return 'Image'
}

/** ENG-2426: wait for Active within the request budget; leave `processing` for the queue after that. */
export const ASSET_POLL_BUDGET_MS = 40_000
export const ASSET_POLL_INITIAL_DELAY_MS = 800
export const ASSET_POLL_MAX_DELAY_MS = 5_000

/**
 * Poll GetAsset with exponential backoff until Active/Failed or the budget runs out.
 * Never throws: a still-processing asset is a normal outcome (the video row queues on
 * `byteplusLibraryPending` and the drain settles it).
 */
export async function pollCreatedAsset(
  assetId: string,
  credentials?: ArkCredentials,
  options: { budgetMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<LibraryAssetStatus> {
  const budgetMs = options.budgetMs ?? ASSET_POLL_BUDGET_MS
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)))
  const deadline = now() + budgetMs
  let delay = ASSET_POLL_INITIAL_DELAY_MS
  let status: LibraryAssetStatus = 'processing'
  let attempt = 0
  while (true) {
    attempt += 1
    try {
      status = await getArkAssetStatus(assetId, credentials)
    } catch (err) {
      if (arkAssetAlreadyGone(err)) {
        console.error('[byteplus-library] GetAsset during poll: asset gone', {
          assetId,
          attempt,
          code: err instanceof BytePlusArkError ? err.code : undefined,
          message: err instanceof Error ? err.message : String(err),
        })
        return 'failed'
      }
      console.warn('[byteplus-library] GetAsset during poll failed; still treating as processing', {
        assetId,
        attempt,
        code: err instanceof BytePlusArkError ? err.code : undefined,
        message: err instanceof Error ? err.message : String(err),
      })
    }
    if (status !== 'processing') return status
    const remaining = deadline - now()
    if (remaining <= 0) {
      console.info('[byteplus-library] asset still processing after poll budget; video will wait in queue', {
        assetId,
        attempt,
        budgetMs,
      })
      return 'processing'
    }
    await sleep(Math.min(delay, remaining))
    delay = Math.min(Math.round(delay * 1.6), ASSET_POLL_MAX_DELAY_MS)
  }
}

export interface RegisteredPortrait {
  id: string
  status: LibraryAssetStatus
  reused: boolean
  rejected: boolean
  assetId: string | null
  /** Set only when this call created the asset: the row's `updated_at` it wrote (ENG-1688). */
  updatedAt?: string
}

/** BytePlus account of a person's group, read from its token. Unknown legacy groups are position 0. */
async function accountForGroup(client: LibraryClient, publisherId: string, groupId: string): Promise<number> {
  const { data, error } = await client
    .from('byteplus_library_people' as never)
    .select('byted_token')
    .eq('publisher_id', publisherId)
    .eq('group_id', groupId)
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const token = (data as { byted_token?: unknown } | null)?.byted_token
  if (typeof token !== 'string') return 0
  return accountIndexFromPortraitToken(token, publisherId) ?? 0
}

/**
 * Put one owned upload into this person's virtual-portrait group.
 * A file BytePlus already refused is not sent again.
 */
export type PortraitPollOptions = {
  budgetMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export async function registerOwnedVirtualPortrait(
  client: LibraryClient,
  publisherId: string,
  url: string,
  assetType: 'image' | 'video' | 'audio',
  accountIndex = 0,
  options: {
    poll?: PortraitPollOptions
    /** ENG-2426: epoch ms shared by every file of one call; CreateAsset retries and polls stop there. */
    deadline?: number
  } = {},
): Promise<RegisteredPortrait> {
  const left = (cap: number) => options.deadline === undefined
    ? cap
    : Math.max(0, Math.min(cap, options.deadline - Date.now()))
  const pollWithin = (): PortraitPollOptions => ({
    ...options.poll,
    budgetMs: left(options.poll?.budgetMs ?? ASSET_POLL_BUDGET_MS),
  })
  const sourcePath = ownAiVideoStoragePath(url, publisherId)
  if (!sourcePath) throw new Error('Upload the file through AI Videos first.')
  const credentials = credentialsFor(accountIndex)
  const personRow = await ensureVirtualPortraitGroup(client, publisherId, accountIndex)
  const { data: existing, error: existingError } = await client
    .from('byteplus_library_assets' as never)
    .select('id, status, byteplus_asset_id, group_id, updated_at')
    .eq('publisher_id', publisherId)
    .eq('source_path', sourcePath)
    .maybeSingle()
  if (existingError) throw new Error(existingError.message)
  let existingRow = existing as {
    id: string
    status: LibraryAssetStatus
    byteplus_asset_id: string | null
    group_id: string
    updated_at?: string | null
  } | null
  const sameGroup = existingRow?.group_id === personRow.groupId
  if (sameGroup && existingRow && portraitUploadInFlight(existingRow)) {
    // Another request inserted this row and is still inside CreateAsset or its poll. Uploading
    // again would make a second asset and overwrite that request's row. The video waits on the
    // library instead; the row is not touched, so a dead upload still goes stale and is redone.
    return { id: existingRow.id, status: 'processing', reused: true, rejected: false, assetId: null }
  }
  const decision = sameGroup
    ? await portraitAssetDecisionOnAccount(existingRow?.status ?? null, existingRow?.byteplus_asset_id, credentials)
    : 'create'
  if (decision === 'reject') {
    return { id: existingRow?.id ?? '', status: 'failed', reused: false, rejected: true, assetId: existingRow?.byteplus_asset_id ?? null }
  }
  if (decision === 'reuse' && existingRow) {
    // ENG-2426: an earlier Run now may have left this photo Processing. Wait for Active within
    // the poll budget (no second CreateAsset), then reuse. Still-processing is fine — the video
    // queues on byteplusLibraryPending until the drain sees Active.
    let reuseStatus = existingRow.status
    if (reuseStatus === 'processing' && existingRow.byteplus_asset_id) {
      reuseStatus = await pollCreatedAsset(existingRow.byteplus_asset_id, credentials, pollWithin())
      if (reuseStatus !== existingRow.status) {
        const { error: statusError } = await client
          .from('byteplus_library_assets' as never)
          .update({ status: reuseStatus, updated_at: new Date().toISOString() } as never)
          .eq('id', existingRow.id)
          .eq('publisher_id', publisherId)
        if (statusError) throw new Error(statusError.message)
      }
      if (reuseStatus === 'failed') {
        return {
          id: existingRow.id,
          status: 'failed',
          reused: false,
          rejected: true,
          assetId: existingRow.byteplus_asset_id,
        }
      }
    }
    // ENG-1688: touch the row so a request that made it and is now discarding it sees the reuse
    // (its delete only matches the stamp it wrote). A row that is already gone is made again.
    const { data: touched, error: touchError } = await client
      .from('byteplus_library_assets' as never)
      .update({ updated_at: new Date().toISOString() } as never)
      .eq('id', existingRow.id)
      .eq('publisher_id', publisherId)
      .select('id')
      .maybeSingle()
    if (touchError) throw new Error(touchError.message)
    if (touched) {
      return {
        id: existingRow.id,
        status: reuseStatus,
        reused: true,
        rejected: false,
        assetId: existingRow.byteplus_asset_id,
      }
    }
    existingRow = null
  }

  // The ai_videos bucket is private: BytePlus fetches the file itself, so it needs a signed link.
  // The plain object link answers 400 and BytePlus reports "Unsupported media format".
  const fetchUrl = (await signStudioObjectUrls(client, AI_VIDEO_BUCKET, [sourcePath], VIDEO_SIGNED_TTL_SECONDS)).get(sourcePath)
  if (!fetchUrl) throw new Error('Could not prepare that file for BytePlus.')

  // ENG-1688: an open video may still point at the old asset in another group. Then that asset
  // is not deleted here: its library row is parked under a path no upload uses, so the video's
  // own release still finds and frees it. Otherwise the row moves and the old asset goes now.
  const oldAssetId = existingRow && !sameGroup ? existingRow.byteplus_asset_id : null
  const parkOldRow = oldAssetId !== null && existingRow !== null
    && await portraitHeldByOpenJob(client, publisherId, oldAssetId, null)
  if (parkOldRow && existingRow && oldAssetId) {
    const { error: parkError } = await client
      .from('byteplus_library_assets' as never)
      .update({ source_path: parkedPortraitPath(oldAssetId, sourcePath) } as never)
      .eq('id', existingRow.id)
      .eq('publisher_id', publisherId)
    if (parkError) throw new Error(parkError.message)
  }
  // ENG-2422: same-group recreate (incomplete row, or asset gone on this BytePlus account) overwrites
  // the existing library row. Different-group without an open holder also moves in place.
  const moveInPlace = existingRow !== null && !parkOldRow

  // ENG-1688: the stamp is written at insert. The final write below only keeps a new stamp while
  // this one is still there; a request that reused the row meanwhile changed it.
  const insertStamp = new Date().toISOString()
  const assetWrite = {
    publisher_id: publisherId,
    person_id: personRow.personId,
    group_id: personRow.groupId,
    source_path: sourcePath,
    asset_type: assetType,
    status: 'processing' as const,
    byteplus_asset_id: null,
    updated_at: insertStamp,
  }
  const { data: inserted, error: insertError } = moveInPlace && existingRow
    ? await client
      .from('byteplus_library_assets' as never)
      .update(assetWrite as never)
      .eq('id', existingRow.id)
      .eq('publisher_id', publisherId)
      .select('id')
      .single()
    : await client
      .from('byteplus_library_assets' as never)
      .insert(assetWrite as never)
      .select('id')
      .single()
  const insertedRow = inserted as { id: string } | null
  if (insertError?.code === '23505') throw new Error('That file is already being checked.')
  if (insertError || !insertedRow) throw new Error(insertError?.message || 'Could not save that file.')

  if (moveInPlace && existingRow && oldAssetId) {
    try {
      // The old asset lives on the account of its own group, not the one this upload uses.
      const oldCredentials = credentialsFor(await accountForGroup(client, publisherId, existingRow.group_id))
      if (oldCredentials) await deleteArkAsset(oldAssetId, oldCredentials)
      else await deleteArkAsset(oldAssetId)
    } catch (err) {
      if (!arkAssetAlreadyGone(err)) console.error('[byteplus-library] old asset release failed')
    }
  }

  let assetId: string
  try {
    assetId = await createArkAsset(personRow.groupId, fetchUrl, arkAssetType(assetType), credentials, {
      budgetMs: left(CREATE_ARK_ASSET_RETRY_BUDGET_MS),
    })
  } catch (err) {
    await client.from('byteplus_library_assets' as never).delete().eq('id', insertedRow.id).eq('publisher_id', publisherId)
    throw err
  }
  const status = await pollCreatedAsset(assetId, credentials, pollWithin())
  const updatedAt = new Date().toISOString()
  const { data: stamped, error: updateError } = await client
    .from('byteplus_library_assets' as never)
    .update({ byteplus_asset_id: assetId, status, updated_at: updatedAt } as never)
    .eq('id', insertedRow.id)
    .eq('publisher_id', publisherId)
    .eq('updated_at', insertStamp)
    .select('id')
    .maybeSingle()
  if (updateError) throw new Error(updateError.message)
  if (!stamped) {
    // Another request reused the row while BytePlus was checking the file. The asset is shared
    // now: save it without a stamp of ours, so a later discard by this request leaves it alone.
    // ENG-1689: a move to the other account may have rewritten the row meanwhile. Then it is not
    // ours to fill, and the video's own release deletes this asset on whichever account has it.
    const { error: sharedError } = await client
      .from('byteplus_library_assets' as never)
      .update({ byteplus_asset_id: assetId, status } as never)
      .eq('id', insertedRow.id)
      .eq('publisher_id', publisherId)
      .eq('group_id', personRow.groupId)
      .is('byteplus_asset_id', null)
    if (sharedError) throw new Error(sharedError.message)
    return { id: insertedRow.id, status, reused: false, rejected: status === 'failed', assetId }
  }
  return { id: insertedRow.id, status, reused: false, rejected: status === 'failed', assetId, updatedAt }
}

export const PARKED_PREFIX = 'parked:'

/** Library path for an old asset kept for an open video. Never an upload path, so never reused. */
function parkedPortraitPath(assetId: string, sourcePath: string): string {
  return `${PARKED_PREFIX}${assetId}:${sourcePath}`
}

/** A portrait some other open video already points at must stay. */
async function portraitHeldByOpenJob(
  client: LibraryClient,
  publisherId: string,
  assetId: string,
  exceptGenerationId: string | null,
): Promise<boolean> {
  let query = client
    .from('ai_video_generations')
    .select('id, options')
    .eq('publisher_id', publisherId)
    .in('status', OPEN_GENERATION)
  if (exceptGenerationId) query = query.neq('id', exceptGenerationId)
  const { data, error } = await query.limit(30)
  if (error) throw new Error(error.message)
  return (data ?? []).some(row => portraitAssetIds(row.options).includes(assetId))
}

/**
 * ENG-1690: delete one portrait on `firstAccount`, then on every other account with portrait
 * keys. Deleting on the wrong account answers NotFound, so NotFound everywhere means it is
 * already gone. False on any other error, so the caller keeps it for a later try.
 */
async function deletePortraitOnAnyAccount(assetId: string, firstAccount: number): Promise<boolean> {
  const order = [firstAccount, ...portraitAccountsWithKeys().filter(index => index !== firstAccount)]
  for (const index of order) {
    const credentials = credentialsFor(index)
    if (!credentials && index !== 0) continue
    try {
      if (credentials) await deleteArkAsset(assetId, credentials)
      else await deleteArkAsset(assetId)
      return true
    } catch (err) {
      if (!arkAssetAlreadyGone(err)) return false
    }
  }
  return true
}

/**
 * ENG-1688: a request that stops before any video exists (BytePlus ran out of asset room
 * part way) deletes the portraits it created itself, so the failed attempt holds no asset.
 * Reused portraits are not passed in. The library row is removed first, and only while it
 * still carries the stamp this request wrote: a parallel request that reused it in the
 * meantime touched the stamp, so the portrait stays. One an open video uses also stays.
 * If BytePlus will not delete the asset, the row is put back so it stays known.
 */
export async function discardCreatedPortraits(
  client: LibraryClient,
  publisherId: string,
  created: { id: string; assetId: string | null; updatedAt?: string }[],
  accountIndex = 0,
): Promise<void> {
  for (const portrait of created) {
    if (!portrait.updatedAt) continue
    try {
      if (portrait.assetId && await portraitHeldByOpenJob(client, publisherId, portrait.assetId, null)) continue
      const { data: removed, error } = await client
        .from('byteplus_library_assets' as never)
        .delete()
        .eq('id', portrait.id)
        .eq('publisher_id', publisherId)
        .eq('updated_at', portrait.updatedAt)
        .select('*')
        .maybeSingle()
      if (error || !removed || !portrait.assetId) continue
      if (!await deletePortraitOnAnyAccount(portrait.assetId, accountIndex)) {
        console.error('[byteplus-library] unused portrait release failed; keeping its row')
        await client.from('byteplus_library_assets' as never).insert(removed as never)
      }
    } catch (err) {
      console.error('[byteplus-library] unused portrait release failed:', err instanceof Error ? err.message : err)
    }
  }
}

async function virtualPortraitGroupId(client: LibraryClient, publisherId: string, accountIndex = 0): Promise<string | null> {
  const { data, error } = await client
    .from('byteplus_library_people' as never)
    .select('group_id')
    .eq('publisher_id', publisherId)
    .eq('byted_token', virtualPortraitToken(publisherId, accountIndex))
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const groupId = (data as { group_id: string | null } | null)?.group_id
  return groupId || null
}

/** Of these groups, the ones a people row of this person places on `accountIndex`. */
async function groupsOnAccount(
  client: LibraryClient,
  publisherId: string,
  groupIds: string[],
  accountIndex: number,
): Promise<Set<string>> {
  if (groupIds.length === 0) return new Set()
  const { data, error } = await client
    .from('byteplus_library_people' as never)
    .select('group_id, byted_token')
    .eq('publisher_id', publisherId)
    .in('group_id', groupIds)
  if (error) throw new Error(error.message)
  const kept = new Set<string>()
  for (const row of (data ?? []) as Array<{ group_id?: unknown; byted_token?: unknown }>) {
    if (typeof row.group_id !== 'string' || typeof row.byted_token !== 'string') continue
    if (accountIndexFromPortraitToken(row.byted_token, publisherId) === accountIndex) kept.add(row.group_id)
  }
  return kept
}

/** Seedance jobs, staff or customer, swap a saved virtual portrait for asset://. Real-person groups are ignored. */
export async function prepareStaffSeedanceReferences(
  client: LibraryClient,
  publisherId: string,
  references: Seedance2Reference[],
  accountIndex = 0,
): Promise<{ references: Seedance2Reference[]; pending: boolean; rejected: string | null }> {
  const paths = references.flatMap(reference => {
    const path = ownAiVideoStoragePath(reference.url, publisherId)
    return path ? [path] : []
  })
  const groupId = await virtualPortraitGroupId(client, publisherId, accountIndex)
  const all = await loadLibraryAssets(client, publisherId, paths)
  let rows = groupId ? all.filter(row => row.group_id === groupId) : []
  // ENG-2426: people.group_id can drift from asset rows after a rebind. Prefer path matches that
  // already have a BytePlus id over dropping every portrait and sending raw face URLs.
  // Only rows whose group a people row ties to THIS account: an asset id from another BytePlus
  // account answers NotFound at submit, after the charge (ENG-2422).
  const candidates = rows.length === 0 ? all.filter(row => row.group_id && row.byteplus_asset_id) : []
  if (candidates.length > 0) {
    const groupIds = [...new Set(candidates.flatMap(row => (row.group_id ? [row.group_id] : [])))]
    const groups = await groupsOnAccount(client, publisherId, groupIds, accountIndex)
    rows = candidates.filter(row => Boolean(row.group_id) && groups.has(row.group_id as string))
    console.warn('[byteplus-library] portrait group filter missed library rows; using path matches on this account', {
      publisherId,
      accountIndex,
      groupId,
      rowGroups: [...new Set(candidates.map(row => row.group_id))],
      kept: rows.length,
    })
  }
  return applyLibraryToReferences(references, rows, url => ownAiVideoStoragePath(url, publisherId))
}

/**
 * Short public reason for a face-library failure (automation note / bell / API).
 * No secrets, signed URLs, or long stacks — name + message + provider code only.
 */
export function faceLibraryFailureMessage(err: unknown): string {
  const base = 'Could not check the face library'
  // Only BytePlus's own answer is shown. Database and code errors (table, constraint and column
  // names) stay in the server log; the caller may be any customer.
  if (!(err instanceof BytePlusArkError)) return `${base}. Try again.`
  const name = err instanceof Error ? err.name : typeof err === 'object' && err && 'name' in err
    ? String((err as { name: unknown }).name)
    : ''
  const rawMessage = err instanceof Error
    ? err.message
    : typeof err === 'object' && err && 'message' in err
      ? String((err as { message: unknown }).message)
      : String(err)
  const code = err instanceof BytePlusArkError
    ? err.code
    : typeof err === 'object' && err && 'code' in err && (err as { code: unknown }).code != null
      ? String((err as { code: unknown }).code)
      : ''
  const cleaned = rawMessage
    .replace(/\bhttps?:\/\/[^\s"'<>)]+/gi, '<url>')
    .replace(/\bBearer\s+\S+/gi, 'Bearer <redacted>')
    .replace(/\b(?:sk|pk|rk|ak)-[A-Za-z0-9_-]{8,}/gi, '<redacted>')
    .replace(/[?&](?:token|signature|key)=[^&\s]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
  const parts = [name && name !== 'Error' ? name : '', code, cleaned].filter(Boolean)
  if (parts.length === 0) return `${base}. Try again.`
  return `${base}: ${parts.join(' — ')}. Try again.`
}

async function refreshProcessingRows(
  client: LibraryClient,
  publisherId: string,
  rows: LibraryAssetRow[],
  credentials?: ArkCredentials,
): Promise<LibraryAssetRow[]> {
  const refreshed: LibraryAssetRow[] = []
  for (const row of rows) {
    if (row.status !== 'processing' || !row.byteplus_asset_id) {
      refreshed.push(row)
      continue
    }
    try {
      const status = await getArkAssetStatus(row.byteplus_asset_id, credentials)
      if (status !== row.status) {
        await client
          .from('byteplus_library_assets' as never)
          .update({ status } as never)
          .eq('publisher_id', publisherId)
          .eq('byteplus_asset_id', row.byteplus_asset_id)
      }
      refreshed.push({ ...row, status })
    } catch {
      refreshed.push(row)
    }
  }
  return refreshed
}

/**
 * A queued staff video waits here until BytePlus marks the photo Active.
 * A still-processing photo stays pending. A failed photo fails the job.
 */
export async function settlePendingLibraryOptions(
  client: LibraryClient,
  publisherId: string,
  options: Record<string, unknown>,
  accountIndex = 0,
): Promise<{ state: 'ready'; options: Record<string, unknown> } | { state: 'wait' } | { state: 'failed'; message: string }> {
  if (options.byteplusLibraryPending !== true || !Array.isArray(options.references)) {
    return { state: 'ready', options }
  }
  const references = options.references.filter((entry): entry is Seedance2Reference => {
    if (!entry || typeof entry !== 'object') return false
    const ref = entry as Seedance2Reference
    return typeof ref.url === 'string' && (ref.type === 'image' || ref.type === 'video' || ref.type === 'audio')
  })
  const paths = references.flatMap(reference => {
    const path = ownAiVideoStoragePath(reference.url, publisherId)
    return path ? [path] : []
  })
  const groupId = await virtualPortraitGroupId(client, publisherId, accountIndex)
  const rows = (await refreshProcessingRows(
    client,
    publisherId,
    await loadLibraryAssets(client, publisherId, paths),
    credentialsFor(accountIndex),
  )).filter(row => row.group_id === groupId)
  const prepared = applyLibraryToReferences(references, rows, url => ownAiVideoStoragePath(url, publisherId))
  if (prepared.rejected) return { state: 'failed', message: prepared.rejected }
  if (prepared.pending) return { state: 'wait' }
  const next: Record<string, unknown> = { ...options, references: prepared.references }
  delete next.byteplusLibraryPending
  if (prepared.references.some(reference => isBytePlusAssetUri(reference.url))) {
    next.virtualPortraitRelease = 'pending'
  }
  return { state: 'ready', options: next }
}

export function portraitAssetIds(options: unknown): string[] {
  if (!options || typeof options !== 'object') return []
  const references = (options as { references?: unknown }).references
  if (!Array.isArray(references)) return []
  return references.flatMap(entry => {
    if (!entry || typeof entry !== 'object') return []
    const url = (entry as { url?: unknown }).url
    if (typeof url !== 'string' || !isBytePlusAssetUri(url)) return []
    return [url.slice('asset://'.length)]
  })
}

function ownedPreviewPath(publisherId: string, value: unknown): string | null {
  if (typeof value !== 'string') return null
  // ENG-1689: a parked row keeps the photo path after `parked:<asset id>:`.
  const path = value.replace(/^parked:[^:]*:/, '')
  return ownedStoragePath(publisherId, path) ? path : null
}

/**
 * The detail view cannot render asset://. Sign the original file instead.
 * `url` stays the portrait id so a retry still submits asset://.
 */
export async function withPortraitReferencePreviews<T extends { publisher_id: string; options?: unknown }>(
  service: SupabaseClient,
  rows: T[],
): Promise<T[]> {
  const lookups: { publisherId: string; assetId: string }[] = []
  for (const row of rows) {
    const options = row.options
    const references = options && typeof options === 'object' && Array.isArray((options as { references?: unknown }).references)
      ? (options as { references: unknown[] }).references
      : []
    for (const reference of references) {
      if (!reference || typeof reference !== 'object') continue
      const record = reference as { url?: unknown; previewPath?: unknown }
      if (typeof record.url !== 'string' || !isBytePlusAssetUri(record.url)) continue
      if (ownedPreviewPath(row.publisher_id, record.previewPath)) continue
      lookups.push({ publisherId: row.publisher_id, assetId: record.url.slice('asset://'.length) })
    }
  }

  const pathByAsset = new Map<string, string>()
  if (lookups.length > 0) {
    const { data } = await service
      .from('byteplus_library_assets' as never)
      .select('publisher_id, byteplus_asset_id, source_path')
      .in('publisher_id', [...new Set(lookups.map(item => item.publisherId))])
      .in('byteplus_asset_id', [...new Set(lookups.map(item => item.assetId))])
    for (const asset of (data ?? []) as { publisher_id: string; byteplus_asset_id: string | null; source_path: string }[]) {
      if (!asset.byteplus_asset_id) continue
      const path = ownedPreviewPath(asset.publisher_id, asset.source_path)
      if (path) pathByAsset.set(`${asset.publisher_id}:${asset.byteplus_asset_id}`, path)
    }
  }

  const paths: string[] = []
  const pathByRow = rows.map(row => {
    const options = row.options
    const references = options && typeof options === 'object' && Array.isArray((options as { references?: unknown }).references)
      ? (options as { references: unknown[] }).references
      : []
    return references.map(reference => {
      if (!reference || typeof reference !== 'object') return null
      const record = reference as { url?: unknown; previewPath?: unknown }
      const stored = ownedPreviewPath(row.publisher_id, record.previewPath)
      const lookedUp = typeof record.url === 'string' && isBytePlusAssetUri(record.url)
        ? pathByAsset.get(`${row.publisher_id}:${record.url.slice('asset://'.length)}`) ?? null
        : null
      const path = stored ?? lookedUp
      if (path) paths.push(path)
      return path
    })
  })
  const signed = await signStudioObjectUrls(service, AI_VIDEO_BUCKET, paths, VIDEO_SIGNED_TTL_SECONDS)

  return rows.map((row, rowIndex) => {
    const options = row.options
    if (!options || typeof options !== 'object' || !Array.isArray((options as { references?: unknown }).references)) return row
    const references = (options as { references: unknown[] }).references.map((reference, refIndex) => {
      const path = pathByRow[rowIndex][refIndex]
      const previewUrl = path ? signed.get(path) : undefined
      return previewUrl && reference && typeof reference === 'object' ? { ...reference, previewUrl } : reference
    })
    return { ...row, options: { ...(options as Record<string, unknown>), references } }
  })
}

/**
 * Account that already holds a reusable portrait for one of these files.
 * That video stays on this position. Unknown legacy groups stay on position 0.
 */
export async function existingPortraitAccount(
  client: LibraryClient,
  publisherId: string,
  references: { url: string }[],
): Promise<number | null> {
  const paths = references.flatMap(reference => {
    const path = ownAiVideoStoragePath(reference.url, publisherId)
    return path ? [path] : []
  })
  if (paths.length === 0) return null
  const reusable = (await loadLibraryAssets(client, publisherId, paths))
    .filter(row => row.group_id && registrationDecision(row.status, row.byteplus_asset_id) === 'reuse')
  if (reusable.length === 0) return null
  const groupIds = [...new Set(reusable.flatMap(row => row.group_id ? [row.group_id] : []))]
  const { data, error } = await client
    .from('byteplus_library_people' as never)
    .select('group_id, byted_token')
    .eq('publisher_id', publisherId)
    .in('group_id', groupIds)
  if (error) throw new Error(error.message)
  const accounts = ((data ?? []) as { byted_token?: string }[])
    .flatMap(row => {
      if (typeof row.byted_token !== 'string') return []
      const index = accountIndexFromPortraitToken(row.byted_token, publisherId)
      return index === null ? [] : [index]
    })
  if (accounts.length === 0) return 0
  return Math.min(...accounts)
}

/** A release that cannot finish waits this long before the sweep tries it again (ENG-1688). */
export const PORTRAIT_RELEASE_RETRY_MS = 30 * 60 * 1000
/** A release still unfinished this long after its first failed try is given up. */
export const PORTRAIT_RELEASE_GIVE_UP_MS = 48 * 60 * 60 * 1000

function carriedAccount(record: Record<string, unknown>, fallback: number): number {
  const value = record.virtualPortraitAccount
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback
}

/** asset:// references plus the ids a job carries after the moderation fallback rewrote its options. */
function releasePortraitIds(record: Record<string, unknown>): string[] {
  const carried = Array.isArray(record.virtualPortraitAssets)
    ? record.virtualPortraitAssets.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : []
  return [...new Set([...portraitAssetIds(record), ...carried])]
}

/**
 * ENG-1688: the moderation fallback replaces a job's options and clears its account, which
 * dropped the portraits it still held. These fields carry them over so the release sweep
 * still finds them, on the account that holds them. Empty when nothing is waiting.
 */
export function carriedPortraitRelease(options: unknown, accountIndex: number | null | undefined): Record<string, unknown> {
  if (!options || typeof options !== 'object') return {}
  const record = options as Record<string, unknown>
  if (record.virtualPortraitRelease !== 'pending') return {}
  const ids = releasePortraitIds(record)
  if (ids.length === 0) return {}
  // ENG-1689: the retry bookkeeping goes along too, so the 48-hour give-up and the 30-minute
  // wait keep counting from the original job's tries.
  const timers = Object.fromEntries(
    ['virtualPortraitReleaseTries', 'virtualPortraitReleaseFirstTriedAt', 'virtualPortraitReleaseTriedAt']
      .filter(key => record[key] !== undefined)
      .map(key => [key, record[key]]),
  )
  return {
    virtualPortraitRelease: 'pending',
    virtualPortraitAssets: ids,
    virtualPortraitAccount: carriedAccount(record, accountIndex ?? 0),
    ...timers,
  }
}

/**
 * Record a release attempt that did not finish, so the sweep (oldest attempt first, at most
 * every 30 minutes) moves on to other videos. A release still failing 48 hours after its first
 * failed try is given up; a short BytePlus outage never gets there.
 */
export async function notePortraitReleaseTry(
  client: LibraryClient,
  publisherId: string,
  generationId: string,
  options: unknown,
): Promise<void> {
  const record = options && typeof options === 'object' ? options as Record<string, unknown> : {}
  const now = Date.now()
  const previous = typeof record.virtualPortraitReleaseTries === 'number' ? record.virtualPortraitReleaseTries : 0
  const firstTry = typeof record.virtualPortraitReleaseFirstTriedAt === 'string'
    && Number.isFinite(Date.parse(record.virtualPortraitReleaseFirstTriedAt))
    ? record.virtualPortraitReleaseFirstTriedAt
    : new Date(now).toISOString()
  const next: Record<string, unknown> = {
    ...record,
    virtualPortraitReleaseTries: previous + 1,
    virtualPortraitReleaseFirstTriedAt: firstTry,
    virtualPortraitReleaseTriedAt: new Date(now).toISOString(),
  }
  if (now - Date.parse(firstTry) >= PORTRAIT_RELEASE_GIVE_UP_MS) {
    next.virtualPortraitRelease = 'gave_up'
    console.error(`[byteplus-library] gave up releasing portraits for ${generationId} after ${previous + 1} tries`)
  }
  await client
    .from('ai_video_generations')
    .update({ options: next } as never)
    .eq('id', generationId)
    .eq('publisher_id', publisherId)
}

/** Delete virtual portraits for a finished video once no other open job still needs them. */
export async function releaseVirtualPortraits(
  client: LibraryClient,
  publisherId: string,
  generationId: string,
  options: unknown,
  accountIndex = 0,
): Promise<void> {
  if (!options || typeof options !== 'object') return
  const record = options as Record<string, unknown>
  if (record.virtualPortraitRelease !== 'pending') return
  const account = carriedAccount(record, accountIndex)
  const groupId = await virtualPortraitGroupId(client, publisherId, account)
  const ids = releasePortraitIds(record)
  let held = false
  for (const assetId of ids) {
    const { data, error } = await client
      .from('byteplus_library_assets' as never)
      .select('id, group_id')
      .eq('publisher_id', publisherId)
      .eq('byteplus_asset_id', assetId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    const asset = data as { id: string; group_id: string } | null
    if (await portraitHeldByOpenJob(client, publisherId, assetId, generationId)) {
      held = true
      continue
    }
    // ENG-1690: a portrait in another account's group, or one whose row is already gone, is
    // still deleted where it lives. Only a delete or NotFound everywhere lets the release finish.
    const owner = asset && asset.group_id !== groupId
      ? await accountForGroup(client, publisherId, asset.group_id)
      : account
    if (!await deletePortraitOnAnyAccount(assetId, owner)) {
      held = true
      continue
    }
    if (asset) {
      await client.from('byteplus_library_assets' as never).delete().eq('id', asset.id).eq('publisher_id', publisherId)
    }
  }
  if (held) {
    await notePortraitReleaseTry(client, publisherId, generationId, record)
    return
  }
  await client
    .from('ai_video_generations')
    .update({ options: { ...record, virtualPortraitRelease: 'done' } })
    .eq('id', generationId)
    .eq('publisher_id', publisherId)
}

/** A library row untouched this long that no open video uses is a leftover (ENG-1692). */
export const ORPHAN_PORTRAIT_AGE_MS = 48 * 60 * 60 * 1000

type OrphanCandidate = {
  id: string
  publisher_id: string
  group_id: string
  source_path: string
  byteplus_asset_id: string | null
  updated_at: string
}

/** An open video of this person names the asset, or still names the photo while it waits on the library. */
async function libraryRowUsedByOpenJob(client: LibraryClient, row: OrphanCandidate): Promise<boolean> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id, options')
    .eq('publisher_id', row.publisher_id)
    .in('status', OPEN_GENERATION)
    .limit(30)
  if (error) throw new Error(error.message)
  return (data ?? []).some(job => {
    if (row.byteplus_asset_id && portraitAssetIds(job.options).includes(row.byteplus_asset_id)) return true
    return JSON.stringify(job.options ?? {}).includes(row.source_path)
  })
}

/**
 * ENG-1692: delete portraits nothing has touched for 48 hours and no open video uses. They were
 * left by a deleted video, a request that never went out, or an older release that skipped them.
 * Oldest first. Each goes through discardCreatedPortraits, so a request that reuses the row in the
 * meantime changes its stamp and keeps it, and a failed delete puts the row back.
 */
export async function sweepOrphanPortraits(client: LibraryClient, limit = 5, now = Date.now()): Promise<number> {
  const { data, error } = await client
    .from('byteplus_library_assets' as never)
    .select('id, publisher_id, group_id, source_path, byteplus_asset_id, updated_at')
    .lt('updated_at', new Date(now - ORPHAN_PORTRAIT_AGE_MS).toISOString())
    .order('updated_at', { ascending: true })
    .limit(limit * 4)
  if (error) throw new Error(error.message)
  let swept = 0
  for (const row of (data ?? []) as OrphanCandidate[]) {
    if (swept >= limit) break
    if (await libraryRowUsedByOpenJob(client, row)) continue
    const account = await accountForGroup(client, row.publisher_id, row.group_id)
    await discardCreatedPortraits(client, row.publisher_id, [
      { id: row.id, assetId: row.byteplus_asset_id, updatedAt: row.updated_at },
    ], account)
    swept += 1
  }
  return swept
}

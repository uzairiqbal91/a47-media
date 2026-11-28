import { createHash, createHmac } from 'node:crypto'

/** Which BytePlus OpenAPI service a signed request goes to. The default is ModelArk. */
export interface OpenApiEndpoint {
  host: string
  region: string
  service: string
  version: string
}

const ARK_ENDPOINT: OpenApiEndpoint = {
  host: 'ark.ap-southeast-1.byteplusapi.com', // pragma: allowlist secret
  region: 'ap-southeast-1', // pragma: allowlist secret
  service: 'ark',
  version: '2024-01-01',
}

export class BytePlusArkError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'BytePlusArkError'
  }
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest()
}

function sha256(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex')
}

/** BytePlus OpenAPI signature. Same request bytes always produce the same signature. */
export function signArkRequest(input: {
  accessKey: string
  secretKey: string
  action: string
  body: string
  now?: Date
  endpoint?: OpenApiEndpoint
}): { url: string; headers: Record<string, string> } {
  const { host: HOST, region: REGION, service: SERVICE, version: VERSION } = input.endpoint ?? ARK_ENDPOINT
  const now = input.now ?? new Date()
  const xDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const shortDate = xDate.slice(0, 8)
  const payloadHash = sha256(input.body)
  const query = `Action=${input.action}&Version=${VERSION}`
  const signed = {
    'content-type': 'application/json',
    host: HOST,
    'x-content-sha256': payloadHash,
    'x-date': xDate,
  }
  const names = Object.keys(signed).sort()
  const canonical = [
    'POST',
    '/',
    query,
    names.map(name => `${name}:${signed[name as keyof typeof signed]}\n`).join(''),
    names.join(';'),
    payloadHash,
  ].join('\n')
  const scope = `${shortDate}/${REGION}/${SERVICE}/request`
  const stringToSign = ['HMAC-SHA256', xDate, scope, sha256(canonical)].join('\n')
  const signingKey = hmac(hmac(hmac(hmac(input.secretKey, shortDate), REGION), SERVICE), 'request')
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex')
  return {
    url: `https://${HOST}/?${query}`,
    headers: {
      'Content-Type': 'application/json',
      Host: HOST,
      'X-Date': xDate,
      'X-Content-Sha256': payloadHash,
      Authorization: `HMAC-SHA256 Credential=${input.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
    },
  }
}

export type ArkCredentials = { accessKey: string; secretKey: string }

export function arkCredentials(): ArkCredentials {
  const accessKey = process.env.BYTEPLUS_AK || process.env.TOS_ACCESS_KEY
  const secretKey = process.env.BYTEPLUS_SK || process.env.TOS_SECRET_KEY
  if (!accessKey || !secretKey) throw new BytePlusArkError('MissingCredentials', 'BytePlus access key is not configured')
  return { accessKey, secretKey }
}

export async function callArk<T>(
  action: string,
  payload: Record<string, unknown>,
  credentials?: ArkCredentials,
  endpoint?: OpenApiEndpoint,
): Promise<T> {
  const body = JSON.stringify(payload)
  const signed = signArkRequest({ ...(credentials ?? arkCredentials()), action, body, endpoint })
  const response = await fetch(signed.url, { method: 'POST', headers: signed.headers, body })
  const text = await response.text()
  let parsed: { ResponseMetadata?: { Error?: { Code?: string; Message?: string } }; Result?: T } = {}
  try { parsed = text ? JSON.parse(text) : {} } catch { parsed = {} }
  const error = parsed.ResponseMetadata?.Error
  if (!response.ok || error?.Code) {
    throw new BytePlusArkError(error?.Code || String(response.status), error?.Message || 'BytePlus asset request failed')
  }
  return parsed.Result as T
}

export function parseVisualValidateCallback(params: URLSearchParams): {
  ok: boolean
  resultCode: string | null
  bytedToken: string | null
} {
  const resultCode = params.get('resultCode')
  const bytedToken = params.get('bytedToken')
  return { ok: resultCode === '10000' && Boolean(bytedToken), resultCode, bytedToken }
}

export async function createVisualValidateSession(callbackUrl: string): Promise<{ bytedToken: string; h5Link: string }> {
  const result = await callArk<{ BytedToken?: string; H5Link?: string }>('CreateVisualValidateSession', {
    CallbackURL: callbackUrl,
    ProjectName: 'default',
  })
  if (!result?.BytedToken || !result.H5Link) {
    throw new BytePlusArkError('MissingSession', 'BytePlus did not return a face-scan link')
  }
  return { bytedToken: result.BytedToken, h5Link: result.H5Link }
}

export async function getVisualValidateGroupId(bytedToken: string): Promise<string | null> {
  const result = await callArk<{ GroupId?: string }>('GetVisualValidateResult', {
    BytedToken: bytedToken,
    ProjectName: 'default',
  })
  const groupId = result?.GroupId?.trim()
  return groupId ? groupId : null
}

/** A passed scan with no group id yet is still in progress. BytePlus fills GroupId after the redirect. */
export function decideScanSave(input: {
  passed: boolean
  groupId: string | null
  poll: number
  maxPolls: number
}): 'verified' | 'waiting' | 'failed' | 'no_group' {
  if (!input.passed) return 'failed'
  if (input.groupId) return 'verified'
  if (input.poll >= input.maxPolls) return 'no_group'
  return 'waiting'
}

const GROUP_LIST_PAGE_SIZE = 100
const GROUP_LIST_MAX_PAGES = 20

/**
 * All AIGC asset groups for these credentials.
 * ENG-2426: page through the list — a single PageSize:20 cut off live virtual-portrait
 * groups on busy accounts, so ensureVirtualPortraitGroup thought they were missing and
 * tried CreateAssetGroup (duplicate name) or rebound to the wrong id.
 */
export async function listAigcAssetGroups(credentials?: ArkCredentials): Promise<{ id: string; name: string }[]> {
  const groups: { id: string; name: string }[] = []
  for (let page = 1; page <= GROUP_LIST_MAX_PAGES; page += 1) {
    const result = await callArk<{ Items?: { Id?: string; Name?: string }[] }>('ListAssetGroups', {
      Filter: { GroupType: 'AIGC' },
      PageNumber: page,
      PageSize: GROUP_LIST_PAGE_SIZE,
      ProjectName: 'default',
    }, credentials)
    const items = result?.Items ?? []
    for (const item of items) {
      if (item.Id) groups.push({ id: item.Id, name: item.Name || '' })
    }
    if (items.length < GROUP_LIST_PAGE_SIZE) break
  }
  return groups
}

export async function createAigcAssetGroup(name: string, credentials?: ArkCredentials): Promise<string> {
  const result = await callArk<{ Id?: string }>('CreateAssetGroup', {
    Name: name,
    GroupType: 'AIGC',
    ProjectName: 'default',
  }, credentials)
  if (!result?.Id) throw new BytePlusArkError('MissingGroup', 'BytePlus did not return a virtual portrait group')
  return result.Id
}

export interface ArkAssetSummary {
  id: string
  groupId: string
  /** Later of BytePlus `CreateTime` and `LastInferenceTime`; null when neither is readable. */
  lastActiveAtMs: number | null
}

const ASSET_LIST_PAGE_SIZE = 100
const ASSET_LIST_MAX_PAGES = 20

/**
 * Assets in these AIGC groups (ENG-1693). Read only. `complete` says whether every page was
 * read, so a caller never treats a truncated list as the whole library.
 */
export async function listArkAssets(
  groupIds: string[],
  credentials?: ArkCredentials,
): Promise<{ assets: ArkAssetSummary[]; complete: boolean }> {
  const assets: ArkAssetSummary[] = []
  if (groupIds.length === 0) return { assets, complete: true }
  for (let page = 1; page <= ASSET_LIST_MAX_PAGES; page++) {
    const result = await callArk<{ Items?: { Id?: string; GroupId?: string; CreateTime?: string; LastInferenceTime?: string }[]; TotalCount?: number }>('ListAssets', {
      Filter: { GroupType: 'AIGC', GroupIds: groupIds },
      PageNumber: page,
      PageSize: ASSET_LIST_PAGE_SIZE,
      ProjectName: 'default',
    }, credentials)
    const items = result?.Items ?? []
    for (const item of items) {
      if (!item.Id || !item.GroupId) continue
      const times = [item.CreateTime, item.LastInferenceTime]
        .map(value => (value ? Date.parse(value) : NaN))
        .filter(Number.isFinite)
      assets.push({ id: item.Id, groupId: item.GroupId, lastActiveAtMs: times.length > 0 ? Math.max(...times) : null })
    }
    if (items.length < ASSET_LIST_PAGE_SIZE) return { assets, complete: true }
  }
  return { assets, complete: false }
}

export async function deleteArkAsset(assetId: string, credentials?: ArkCredentials): Promise<void> {
  await callArk('DeleteAsset', { Id: assetId, ProjectName: 'default' }, credentials)
}

export function arkAssetAlreadyGone(err: unknown): boolean {
  if (!(err instanceof BytePlusArkError)) return false
  return /not.?found|not.?exist|invalidparameter\.id|404/i.test(`${err.code} ${err.message}`)
}

/** Asset-room codes seen from BytePlus. Only `QuotaSharedPoolExceeded` is confirmed (production, ENG-1688). */
const ASSET_QUOTA_FULL_CODES = new Set(['QuotaSharedPoolExceeded'])

/**
 * BytePlus has no room for another asset (ENG-1688). On production the shared pool for
 * projects without their own allocation filled up and CreateAsset answered
 * `QuotaSharedPoolExceeded`. Like a full video line, this is "BytePlus is full", not a
 * broken request: the caller offers the overflow vendor or waits, and never fails the job.
 * Another code that only mentions a quota is logged and stays an ordinary error.
 */
export function arkAssetQuotaFull(err: unknown): boolean {
  if (!(err instanceof BytePlusArkError)) return false
  if (ASSET_QUOTA_FULL_CODES.has(err.code)) return true
  if (/quota/i.test(err.code)) console.warn(`[byteplus] unrecognised quota code ${err.code}; treated as an ordinary error`)
  return false
}

/**
 * ENG-2426: CreateAsset write-per-minute throttle (seen as `QuotaWriteQPMExceeded`).
 * Retryable — not "BytePlus is full" (asset room) and not a bad photo.
 */
export function arkAssetWriteRateLimited(err: unknown): boolean {
  if (!(err instanceof BytePlusArkError)) return false
  return /QuotaWriteQPMExceeded|WriteQPM|RateLimit|TooManyRequests|Throttl/i.test(`${err.code} ${err.message}`)
    || err.code === '429'
    || /rate limit exceeded|please retry later/i.test(err.message)
}

export const CREATE_ARK_ASSET_RETRY_BUDGET_MS = 45_000
export const CREATE_ARK_ASSET_RETRY_INITIAL_MS = 5_000
export const CREATE_ARK_ASSET_RETRY_MAX_MS = 20_000

/** CreateAsset with backoff while BytePlus write QPM is exceeded. */
export async function createArkAsset(
  groupId: string,
  url: string,
  assetType: 'Image' | 'Video' | 'Audio',
  credentials?: ArkCredentials,
  options: {
    budgetMs?: number
    now?: () => number
    sleep?: (ms: number) => Promise<void>
  } = {},
): Promise<string> {
  const budgetMs = options.budgetMs ?? CREATE_ARK_ASSET_RETRY_BUDGET_MS
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)))
  const deadline = now() + budgetMs
  let delay = CREATE_ARK_ASSET_RETRY_INITIAL_MS
  let attempt = 0
  while (true) {
    attempt += 1
    try {
      const result = await callArk<{ Id?: string }>('CreateAsset', {
        GroupId: groupId,
        URL: url,
        AssetType: assetType,
        ProjectName: 'default',
      }, credentials)
      if (!result?.Id) throw new BytePlusArkError('MissingAsset', 'BytePlus did not return an asset id')
      return result.Id
    } catch (err) {
      if (!arkAssetWriteRateLimited(err)) throw err
      const remaining = deadline - now()
      if (remaining <= 0) {
        console.warn('[byteplus] CreateAsset still rate-limited after retry budget', {
          attempt,
          budgetMs,
          code: err instanceof BytePlusArkError ? err.code : undefined,
        })
        throw err
      }
      const wait = Math.min(delay, remaining)
      console.info('[byteplus] CreateAsset rate-limited; backing off', {
        attempt,
        waitMs: wait,
        code: err instanceof BytePlusArkError ? err.code : undefined,
      })
      await sleep(wait)
      delay = Math.min(Math.round(delay * 2), CREATE_ARK_ASSET_RETRY_MAX_MS)
    }
  }
}

export async function getArkAssetStatus(assetId: string, credentials?: ArkCredentials): Promise<'processing' | 'active' | 'failed'> {
  const result = await callArk<{ Status?: string }>('GetAsset', { Id: assetId, ProjectName: 'default' }, credentials)
  const status = (result?.Status || '').toLowerCase()
  if (status === 'active') return 'active'
  if (status === 'failed') return 'failed'
  return 'processing'
}

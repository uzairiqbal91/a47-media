/**
 * The `social_connections` conflict target.
 *
 * ─── Every social account connection is failing in production, right now ───
 *
 * The table's UNIQUE constraint was changed by a hand-applied migration — from
 * `(publisher_id, platform)` to `(publisher_id, client_workspace_id, platform)`. The old
 * constraint was DROPPED. But three separate routes still upserted against it by name:
 *
 *   - `POST /api/social/callback`      (Post for Me)
 *   - `POST /api/linkedin/access-token` (removed in ENG-2391)
 *   - `POST /api/x/access-token`        (removed in ENG-2391)
 *
 * Postgres answers an `ON CONFLICT` naming a constraint that does not exist with:
 *
 *     42P10: there is no unique or exclusion constraint matching the ON CONFLICT specification
 *
 * It is not a race and not load-dependent. **Every LinkedIn, X and Post for Me connection
 * attempt fails, every time, and has since the constraint moved.** Verified against production
 * by planning both statements with EXPLAIN (which resolves ON CONFLICT inference at plan time,
 * so it proves the fault without writing a row): the old target raises 42P10; the new one plans
 * onto `social_connections_publisher_workspace_platform_key`.
 *
 * ─── Why a constant, for a three-line fix ───
 *
 * Three copies of a constraint name is exactly how a schema change silently invalidates code in
 * three places at once. There is now one copy. The next constraint change is one edit, and the
 * compiler will not let you miss a site.
 *
 * ─── `NULLS NOT DISTINCT` is load-bearing ───
 *
 * The live index is `UNIQUE ... (publisher_id, client_workspace_id, platform) NULLS NOT DISTINCT`
 * (PG15+; prod is 17.6). It matters enormously here: `client_workspace_id` is NULL for every
 * existing self-serve connection, and under a PLAIN unique index Postgres treats NULLs as
 * distinct — so `(publisher, NULL, 'linkedin')` could be inserted twice, and this "fix" would
 * quietly create duplicate rows for the exact population it must not break, instead of updating
 * them. Confirmed set on production before shipping this.
 */

/** The conflict target. One constant, so the next constraint change is one edit, not three. */
export const SOCIAL_CONNECTION_CONFLICT = 'publisher_id,client_workspace_id,platform'

export const FACEBOOK_CHOOSE_ONE_PAGE_ERROR = 'facebook_choose_one_page'

export const FACEBOOK_CHOOSE_ONE_PAGE_MESSAGE =
  'A47 connects one Facebook Page at a time. Select exactly one Page and its associated business—not Select All. Personal profiles cannot be connected; create a Facebook Page first if you do not have one.'

/**
 * Error code for "you picked more than one destination". The platform is carried IN the code so the
 * settings page can render that platform's own note without a second round trip — the callback
 * redirects and is gone by the time anything reads this.
 */
export function singleDestinationErrorCode(platformId: string): string {
  return `${SINGLE_DESTINATION_ERROR_PREFIX}${platformId.toLowerCase()}`
}

const SINGLE_DESTINATION_ERROR_PREFIX = 'choose_one_destination_'

const ALREADY_ON_POSTFORME_PREFIX = 'already_on_postforme_'

const PLATFORM_LABELS: Record<string, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  x: 'X (Twitter)',
  linkedin: 'LinkedIn',
}

/** Post for Me already has this account. The callback refused to save it again. */
export function alreadyOnPostformeErrorCode(platformId: string): string {
  return `${ALREADY_ON_POSTFORME_PREFIX}${platformId.toLowerCase()}`
}

/** Return-URL params naming the account(s) in the way, and their brand when the person may see it. */
export const TAKEN_ACCOUNT_PARAM = 'taken'
export const TAKEN_BRAND_PARAM = 'taken_brand'

export interface TakenAccountDetail {
  /** Public names of the accounts another brand already uses. */
  accounts?: string[]
  /** That brand's name, only when there is one account and the person may open that brand. */
  brand?: string | null
}

const quoted = (text: string) => `“${text}”`

/**
 * ENG-2436: the account is already another brand's. Never tell the person to disconnect it in Post
 * for Me: that would stop the other brand posting.
 */
export function alreadyOnPostformeMessage(platformId: string, detail: TakenAccountDetail = {}): string {
  const label = PLATFORM_LABELS[platformId.toLowerCase()]
  const kind = label ? `${label} account` : 'account'
  const accounts = (detail.accounts ?? []).map((name) => name.trim().slice(0, 80)).filter(Boolean).slice(0, 3)
  const brand = detail.brand?.trim().slice(0, 80)
  if (accounts.length > 1) {
    return `The ${kind}s ${accounts.map(quoted).join(', ')} are already linked to other brands, so they weren’t connected here. Nothing changed on those brands. Connect a different account, or ask A47 for help.`
  }
  const who = accounts.length === 1 ? `The ${kind} ${quoted(accounts[0]!)}` : `This ${kind}`
  // The brand is named only when the callback found it posting with the account and the person may see it.
  const owner = brand ? `already used by another brand (${brand})` : 'already linked to another brand'
  return `${who} is ${owner}, so it wasn’t connected here. Nothing changed on that brand. Connect a different account, or ask A47 for help.`
}

export function alreadyOnPostformeMessageFromError(errorCode: string, params?: URLSearchParams): string | null {
  if (!errorCode.startsWith(ALREADY_ON_POSTFORME_PREFIX)) return null
  return alreadyOnPostformeMessage(errorCode.slice(ALREADY_ON_POSTFORME_PREFIX.length), {
    accounts: params?.getAll(TAKEN_ACCOUNT_PARAM) ?? [],
    brand: params?.get(TAKEN_BRAND_PARAM) ?? null,
  })
}

const EXTERNAL_ID_ALREADY_EXISTS = /external id already exists/i

/** Post for Me's own refusal when this page is already saved under another id. */
export function alreadyOnPostformeErrorFromProvider(errorText: string, platformId: string | null): string | null {
  if (!EXTERNAL_ID_ALREADY_EXISTS.test(errorText)) return null
  const platform = platformId?.trim() ? platformId : 'channel'
  return alreadyOnPostformeErrorCode(platform)
}

/** `params`: the whole return URL's query, for the names an `already_on_postforme_` code carries. */
export function socialConnectionErrorMessage(errorCode: string, params?: URLSearchParams): string {
  if (errorCode === FACEBOOK_CHOOSE_ONE_PAGE_ERROR) {
    return FACEBOOK_CHOOSE_ONE_PAGE_MESSAGE
  }
  if (errorCode.startsWith(SINGLE_DESTINATION_ERROR_PREFIX)) {
    const platform = errorCode.slice(SINGLE_DESTINATION_ERROR_PREFIX.length)
    // The pre-connect note promises a picker; this refusal is where none could be offered.
    if (platform === 'linkedin') return LINKEDIN_SINGLE_DESTINATION_REFUSAL
    const note = singleDestinationNote(platform)
    if (note) return note
  }
  const alreadyConnected = alreadyOnPostformeMessageFromError(errorCode, params)
  if (alreadyConnected) return alreadyConnected
  return 'Connection failed. Please try again.'
}

/**
 * ─── One connection row per platform, and what that means at the OAuth screen ───
 *
 * `social_connections` is UNIQUE on `(publisher_id, client_workspace_id, platform)`, and the
 * posting route resolves a single `postforme_account_id` through `maybeSingle()`. So exactly ONE
 * destination per platform per client can be stored — there is nowhere to put a second Page,
 * Company Page or professional account, and no picker at post time to choose between them.
 *
 * Several providers' consent screens default to "select all" anyway. Selecting several used to
 * either bind an arbitrary one (each upsert overwriting the last on the same conflict key) or fail
 * the whole attempt — from the operator's seat, "it connects when I pick one and doesn't when I
 * pick all", with nothing on screen explaining why.
 *
 * The callback refuses a multi-destination result outright rather than guessing. These notes are
 * the other half: they say it BEFORE the redirect, while the operator can still act on it, because
 * a warning that arrives after the consent screen has already been submitted is too late to help.
 */
const LINKEDIN_SINGLE_DESTINATION_REFUSAL =
  'LinkedIn didn’t connect. If LinkedIn lets you choose, select exactly one Company Page (or your personal profile), then try again.'

export const SINGLE_DESTINATION_NOTES: Record<string, string> = {
  facebook: FACEBOOK_CHOOSE_ONE_PAGE_MESSAGE,
  linkedin:
    'A47 connects one LinkedIn destination at a time. If LinkedIn brings back several Pages, we ask which one this client posts to; Pages another client already uses are skipped. To publish to a second page, connect it under its own client.',
  instagram:
    'A47 connects one Instagram account at a time. Select exactly one Instagram Business account and the single Facebook Page linked to it — not Select All.',
}

/** The pre-connect note for a platform whose consent screen offers several destinations. */
export function singleDestinationNote(platformId: string): string | null {
  return SINGLE_DESTINATION_NOTES[platformId.toLowerCase()] ?? null
}

import { createHmac, timingSafeEqual } from 'crypto'
import type { NextRequest, NextResponse } from 'next/server'

export const PFM_WORKSPACE_COOKIE = 'pfm_workspace_connect'

/**
 * How long a pending connect context survives.
 *
 * Post for Me's Quickstart mode does NOT allow a per-request redirect URL — the
 * project has ONE fixed callback URL (see `postforme-client.ts`). So the only
 * channel that can carry "who started this, and where were they" across the
 * OAuth round trip is this cookie. If it expires mid-flow, the callback cannot
 * tell a workspace connect from a personal one: it looks the new account up
 * under the operator's user id, finds nothing (the account was created under
 * `workspace:<id>`), and redirects to /dashboard/settings with
 * `error=no_account_found`. That is exactly the failure observed on
 * 2026-09-01 — the operator landed on Settings rather than back on the client's
 * Connectors page, with an error, despite the account connecting fine upstream.
 *
 * Ten minutes was too short for a real consent flow: platform login, two-factor,
 * an account picker, sometimes a password reset. Thirty minutes covers a slow
 * but genuine flow. It stays bounded on purpose — a context that outlived the
 * session it belongs to could bind an unrelated later attempt to a stale
 * workspace, which is a tenancy leak, not a UX papercut.
 */
const MAX_AGE_SECONDS = 30 * 60

/** Cap the stored return path. A cookie is not a place to park an arbitrary URL. */
const MAX_RETURN_TO_LENGTH = 512

export interface WorkspaceConnectContext {
  /** Client workspace this connection binds to, or `null` for a personal connect. */
  workspaceId: string | null
  platform: string
  /** Same-origin path to send the operator back to after OAuth, or `null`. */
  returnTo: string | null
  createdAt: number
  /**
   * Postiz channel ids that already existed when Connect was clicked.
   * Absent on a Post for Me cookie. An empty array means the org had none.
   */
  seenIntegrationIds?: string[]
}

/**
 * Accept only same-origin absolute paths.
 *
 * `//evil.com` and `/\evil.com` are both protocol-relative URLs to browsers, so
 * a bare `startsWith('/')` check is an open redirect. This value arrives in a
 * request body from the client, so it is untrusted even though the cookie that
 * carries it is HTTP-only.
 */
export function safeReturnTo(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.length === 0 || value.length > MAX_RETURN_TO_LENGTH) return null
  if (!value.startsWith('/')) return null
  if (value.startsWith('//') || value.startsWith('/\\')) return null
  return value
}

function cookieSecret(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? ''
}

function canonicalConnectCookie(body: {
  workspaceId: string | null
  platform: string
  returnTo: string | null
  createdAt: number
  seenIntegrationIds: string[]
}): string {
  return JSON.stringify({
    workspaceId: body.workspaceId,
    platform: body.platform,
    returnTo: body.returnTo,
    createdAt: body.createdAt,
    seenIntegrationIds: body.seenIntegrationIds,
  })
}

function signText(text: string): string {
  const secret = cookieSecret()
  if (!secret) throw new Error('Cannot sign a connect cookie without SUPABASE_SERVICE_ROLE_KEY')
  return createHmac('sha256', secret).update(text).digest('hex')
}

function textSignatureMatches(text: string, sig: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(sig) || !cookieSecret()) return false
  return timingSafeEqual(Buffer.from(signText(text)), Buffer.from(sig))
}

function signConnectCookie(body: Parameters<typeof canonicalConnectCookie>[0]): string {
  return signText(canonicalConnectCookie(body))
}

function signatureMatches(body: Parameters<typeof canonicalConnectCookie>[0], sig: string): boolean {
  return textSignatureMatches(canonicalConnectCookie(body), sig)
}

export function setWorkspaceConnectContext(
  response: NextResponse,
  context: Omit<WorkspaceConnectContext, 'createdAt'>,
): void {
  const createdAt = Date.now()
  const payload: Record<string, unknown> = {
    workspaceId: context.workspaceId,
    platform: context.platform,
    returnTo: context.returnTo,
    createdAt,
  }
  if (context.seenIntegrationIds !== undefined) {
    const signed = {
      workspaceId: context.workspaceId,
      platform: context.platform,
      returnTo: context.returnTo,
      createdAt,
      seenIntegrationIds: context.seenIntegrationIds,
    }
    payload.seenIntegrationIds = context.seenIntegrationIds
    payload.sig = signConnectCookie(signed)
  }
  response.cookies.set(
    PFM_WORKSPACE_COOKIE,
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: MAX_AGE_SECONDS,
      path: '/',
    },
  )
}

/** Keep only short string ids. A missing key stays missing so an old cookie cannot bind every channel. */
function readSeenIntegrationIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value
    .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200)
    .slice(0, 40)
}

export function readWorkspaceConnectContext(
  req: NextRequest,
): WorkspaceConnectContext | null {
  const value = req.cookies.get(PFM_WORKSPACE_COOKIE)?.value
  if (!value) return null
  try {
    const parsed = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    ) as Partial<WorkspaceConnectContext>
    if (
      !parsed.platform ||
      !Number.isFinite(parsed.createdAt) ||
      Date.now() - (parsed.createdAt as number) > MAX_AGE_SECONDS * 1000
    ) {
      return null
    }
    const sig = typeof (parsed as { sig?: unknown }).sig === 'string'
      ? (parsed as { sig: string }).sig
      : ''
    // Channel ids are trusted only when the signature matches. An edited cookie
    // must not be able to clear the snapshot and bind someone else's channel.
    let seenIntegrationIds: string[] | undefined
    if (sig) {
      const signed = {
        workspaceId: typeof parsed.workspaceId === 'string' && parsed.workspaceId
          ? parsed.workspaceId
          : null,
        platform: parsed.platform,
        returnTo: safeReturnTo(parsed.returnTo),
        createdAt: parsed.createdAt as number,
        seenIntegrationIds: readSeenIntegrationIds(
          (parsed as { seenIntegrationIds?: unknown }).seenIntegrationIds,
        ) ?? [],
      }
      if (!signatureMatches(signed, sig)) return null
      seenIntegrationIds = signed.seenIntegrationIds
    }
    return {
      // A personal connect stores no workspace. Anything falsy means personal —
      // never guess a workspace id, that is the tenancy boundary.
      workspaceId: typeof parsed.workspaceId === 'string' && parsed.workspaceId
        ? parsed.workspaceId
        : null,
      platform: parsed.platform,
      returnTo: safeReturnTo(parsed.returnTo),
      createdAt: parsed.createdAt as number,
      ...(seenIntegrationIds !== undefined ? { seenIntegrationIds } : {}),
    }
  } catch {
    return null
  }
}

export function clearWorkspaceConnectContext(response: NextResponse): void {
  response.cookies.delete(PFM_WORKSPACE_COOKIE)
}

/**
 * Where the OAuth callback sends the operator.
 *
 * The recorded `returnTo` wins: it is the page they were actually standing on
 * when they clicked Connect. Without one, fall back to the destination that
 * matches the scope of the connection — the client's Connectors page for a
 * workspace binding, personal Settings otherwise.
 */
export function resolveConnectReturnUrl(
  context: WorkspaceConnectContext | null,
  requestUrl: string,
): URL {
  if (context?.returnTo) return new URL(context.returnTo, requestUrl)
  const url = new URL(
    context?.workspaceId ? `/w/${context.workspaceId}/connectors` : '/dashboard/settings',
    requestUrl,
  )
  url.searchParams.set('tab', 'integrations')
  return url
}

// ─── ENG-2436: one account to pick, when a connect brought back several ───

export const PFM_CONNECT_CHOICE_COOKIE = 'pfm_connect_choice'

/** Long enough to read a short list and press one button. */
const CHOICE_MAX_AGE_SECONDS = 15 * 60
const MAX_CHOICE_ACCOUNTS = 20

/**
 * The accounts one OAuth callback offered for one brand, signed so the browser cannot add an id.
 * Only ids: the names are re-read from Post for Me by the server each time they are shown.
 */
export interface ConnectChoice {
  /** The person who finished the OAuth. Another session cannot pick from it. */
  userId: string
  workspaceId: string
  platform: string
  accountIds: string[]
  createdAt: number
}

function canonicalChoice(choice: ConnectChoice): string {
  return JSON.stringify({
    userId: choice.userId,
    workspaceId: choice.workspaceId,
    platform: choice.platform,
    accountIds: choice.accountIds,
    createdAt: choice.createdAt,
  })
}

export function setConnectChoice(
  response: NextResponse,
  choice: Omit<ConnectChoice, 'createdAt'>,
): void {
  const body: ConnectChoice = {
    ...choice,
    accountIds: choice.accountIds.slice(0, MAX_CHOICE_ACCOUNTS),
    createdAt: Date.now(),
  }
  const payload = { ...body, sig: signText(canonicalChoice(body)) }
  response.cookies.set(
    PFM_CONNECT_CHOICE_COOKIE,
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: CHOICE_MAX_AGE_SECONDS,
      path: '/',
    },
  )
}

/** The signed choice, or null when it is missing, edited or older than fifteen minutes. */
export function readConnectChoice(req: NextRequest): ConnectChoice | null {
  const value = req.cookies.get(PFM_CONNECT_CHOICE_COOKIE)?.value
  if (!value) return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, unknown>
    const accountIds = Array.isArray(parsed.accountIds)
      ? parsed.accountIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128)
      : []
    const choice: ConnectChoice = {
      userId: typeof parsed.userId === 'string' ? parsed.userId : '',
      workspaceId: typeof parsed.workspaceId === 'string' ? parsed.workspaceId : '',
      platform: typeof parsed.platform === 'string' ? parsed.platform : '',
      accountIds,
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Number.NaN,
    }
    if (!choice.userId || !choice.workspaceId || !choice.platform || accountIds.length === 0) return null
    if (!Number.isFinite(choice.createdAt) || Date.now() - choice.createdAt > CHOICE_MAX_AGE_SECONDS * 1000) return null
    const sig = typeof parsed.sig === 'string' ? parsed.sig : ''
    if (!textSignatureMatches(canonicalChoice(choice), sig)) return null
    return choice
  } catch {
    return null
  }
}

export function clearConnectChoice(response: NextResponse): void {
  response.cookies.delete(PFM_CONNECT_CHOICE_COOKIE)
}

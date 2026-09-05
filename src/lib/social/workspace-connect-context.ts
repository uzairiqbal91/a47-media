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

export function setWorkspaceConnectContext(
  response: NextResponse,
  context: Omit<WorkspaceConnectContext, 'createdAt'>,
): void {
  response.cookies.set(
    PFM_WORKSPACE_COOKIE,
    Buffer.from(
      JSON.stringify({ ...context, createdAt: Date.now() }),
    ).toString('base64url'),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: MAX_AGE_SECONDS,
      path: '/',
    },
  )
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
    return {
      // A personal connect stores no workspace. Anything falsy means personal —
      // never guess a workspace id, that is the tenancy boundary.
      workspaceId: typeof parsed.workspaceId === 'string' && parsed.workspaceId
        ? parsed.workspaceId
        : null,
      platform: parsed.platform,
      returnTo: safeReturnTo(parsed.returnTo),
      createdAt: parsed.createdAt as number,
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

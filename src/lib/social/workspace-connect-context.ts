import type { NextRequest, NextResponse } from 'next/server'

export const PFM_WORKSPACE_COOKIE = 'pfm_workspace_connect'
const MAX_AGE_SECONDS = 10 * 60

export interface WorkspaceConnectContext {
  workspaceId: string
  platform: string
  createdAt: number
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
    ) as WorkspaceConnectContext
    if (
      !parsed.workspaceId ||
      !parsed.platform ||
      !Number.isFinite(parsed.createdAt) ||
      Date.now() - parsed.createdAt > MAX_AGE_SECONDS * 1000
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function clearWorkspaceConnectContext(response: NextResponse): void {
  response.cookies.delete(PFM_WORKSPACE_COOKIE)
}

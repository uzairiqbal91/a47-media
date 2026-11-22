/**
 * ENG-2217: a localhost proof can fail one ad video without calling BytePlus.
 * Honored only when A47_FORCE_AD_VIDEO_FAIL=1, this process is not production,
 * the brand workspace is a test workspace, and the product link asks for it.
 * Production ignores the switch no matter what else is set.
 */

export const AD_VIDEO_FORCE_FAIL_PARAM = 'a47_force_fail'
export const AD_VIDEO_FORCE_FAIL_VALUE = 'audio-copyright'
export const AD_VIDEO_FORCE_FAIL_HEADER = 'x-a47-force-ad-video-fail'
export const AD_VIDEO_FORCE_WORKSPACE_HEADER = 'x-a47-force-ad-workspace'
/** Stored on the generation so the automation run can fail it after the ledger row exists. */
export const AD_VIDEO_FORCE_FAIL_OPTION = 'a47ForceAdVideoFail'
/** The provider sentence Seedance uses for this block. categorizeVideoError already knows it. */
export const AD_VIDEO_FORCE_COPYRIGHT_MESSAGE = 'output audio may be related to copyright restrictions'

const WORKSPACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type Env = Record<string, string | undefined>

export function adVideoForceFailEnabled(env: Env = process.env): boolean {
  if (env.A47_FORCE_AD_VIDEO_FAIL !== '1') return false
  if (env.VERCEL_ENV === 'production') return false
  return true
}

export function productLinkRequestsAdVideoFail(raw: string): boolean {
  try {
    return new URL(raw.trim()).searchParams.get(AD_VIDEO_FORCE_FAIL_PARAM) === AD_VIDEO_FORCE_FAIL_VALUE
  } catch {
    return false
  }
}

/** Drop the proof query so the product page is read without it. */
export function stripAdVideoForceFailQuery(raw: string): string {
  try {
    const url = new URL(raw.trim())
    if (!url.searchParams.has(AD_VIDEO_FORCE_FAIL_PARAM)) return raw.trim()
    url.searchParams.delete(AD_VIDEO_FORCE_FAIL_PARAM)
    return url.toString()
  } catch {
    return raw
  }
}

export function forceAdWorkspaceFromHeaders(headers: Headers, env: Env = process.env): string | null {
  if (!adVideoForceFailEnabled(env)) return null
  if (headers.get(AD_VIDEO_FORCE_FAIL_HEADER) !== AD_VIDEO_FORCE_FAIL_VALUE) return null
  const workspaceId = headers.get(AD_VIDEO_FORCE_WORKSPACE_HEADER)?.trim() ?? ''
  if (!WORKSPACE_ID.test(workspaceId)) return null
  return workspaceId
}

export function forceAdVideoHeaders(
  workspaceId: string | null | undefined,
  env: Env = process.env,
): Record<string, string> | undefined {
  if (!workspaceId || !adVideoForceFailEnabled(env)) return undefined
  return {
    [AD_VIDEO_FORCE_FAIL_HEADER]: AD_VIDEO_FORCE_FAIL_VALUE,
    [AD_VIDEO_FORCE_WORKSPACE_HEADER]: workspaceId,
  }
}

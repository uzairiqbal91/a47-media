import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import type { DeskReadResult } from '@/lib/api/v1/desk-read-schemas'

export const V1_UNAUTHORIZED_BODY = { error: 'Unauthorized' as const }
export const V1_NOT_FOUND_BODY = { error: 'not_found' as const }
export const V1_FORBIDDEN_BODY = { error: 'Forbidden' as const }
export const V1_SERVER_ERROR_BODY = { error: 'server_error' as const }

function safeCompare(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

/**
 * Phase 1 machine Bearer for `/api/v1` desk reads.
 * Literal `Authorization: Bearer <token>` only. Cookies are ignored.
 * Reuses `MASTER_LENS_EXPORT_TOKEN` (same contract as master-lens.md).
 */
export function verifyMachineBearerToken(req: NextRequest): boolean {
  const expectedToken = process.env.MASTER_LENS_EXPORT_TOKEN
  if (!expectedToken) {
    console.error('[api/v1] MASTER_LENS_EXPORT_TOKEN is not set; rejecting all requests')
    return false
  }

  const header = req.headers.get('authorization')
  if (!header) return false

  const PREFIX = 'Bearer '
  if (!header.startsWith(PREFIX)) return false

  const candidate = header.slice(PREFIX.length)
  if (candidate.length !== expectedToken.length) return false
  return safeCompare(candidate, expectedToken)
}

export function requestSourceIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'unknown'
  )
}

export function logV1Request(fields: Record<string, string | number>): void {
  console.log(JSON.stringify({ source_ip: fields.ip ?? fields.source_ip, ...fields }))
}

export function unauthorizedResponse(): NextResponse {
  return NextResponse.json(V1_UNAUTHORIZED_BODY, { status: 401 })
}

export function notFoundResponse(): NextResponse {
  return NextResponse.json(V1_NOT_FOUND_BODY, { status: 404 })
}

export function forbiddenResponse(): NextResponse {
  return NextResponse.json(V1_FORBIDDEN_BODY, { status: 403 })
}

export function serverErrorResponse(): NextResponse {
  return NextResponse.json(V1_SERVER_ERROR_BODY, { status: 500 })
}

export function deskReadHttpResponse<T>(result: DeskReadResult<T>): NextResponse {
  if (result.ok) return NextResponse.json(result.data)
  switch (result.reason) {
    case 'not_found':
      return notFoundResponse()
    case 'forbidden':
      return forbiddenResponse()
    case 'server_error':
      return serverErrorResponse()
    default: {
      const _exhaustive: never = result.reason
      return serverErrorResponse()
    }
  }
}

// ENG-2304: the one JSON error shape of the A47 Media API and of unknown /api paths:
//   { "error": { "code": "rate_limited", "message": "…", "hint": "…", "docs": "https://…/developers#api" } }
// `code` is stable and machine-readable; `message` says what happened; `hint` says what to do next.
import { NextResponse } from 'next/server'

export type ApiErrorCode =
  | 'not_found'
  | 'method_not_allowed'
  | 'unauthorized'
  | 'invalid_token'
  | 'insufficient_scope'
  | 'tool_not_allowed'
  | 'unknown_tool'
  | 'invalid_body'
  | 'invalid_arguments'
  | 'tool_error'
  | 'rate_limited'
  | 'server_error'

export type ApiErrorBody = {
  error: { code: ApiErrorCode; message: string; hint: string; docs: string }
}

export const API_DOCS_PATH = '/developers#api'

export function apiErrorBody(origin: string, code: ApiErrorCode, message: string, hint: string): ApiErrorBody {
  return { error: { code, message, hint, docs: `${origin.replace(/\/$/, '')}${API_DOCS_PATH}` } }
}

export function apiError(
  origin: string,
  status: number,
  code: ApiErrorCode,
  message: string,
  hint: string,
  init: { headers?: Record<string, string>; extra?: Record<string, unknown> } = {},
): NextResponse {
  return NextResponse.json(
    { ...apiErrorBody(origin, code, message, hint), ...init.extra },
    { status, headers: { 'Cache-Control': 'no-store', ...init.headers } },
  )
}

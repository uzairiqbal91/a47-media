// ============================================================================
// MASTER LENS EXPORT ENDPOINT — STABLE CONTRACT FOR INTERNAL CONSUMER APPS
// ============================================================================
//
// Returns the workspace's CURRENT DEFINITIVE Master Lens as raw Markdown.
// Designed for server-to-server consumption by a separate internal A47 app.
//
// AUTH MODEL (v1):
//   Bearer token only. Sends `Authorization: Bearer <token>` where <token>
//   matches `process.env.MASTER_LENS_EXPORT_TOKEN`. Compared in constant time
//   via timingSafeEqual. Cookie sessions are IGNORED — this is not a route
//   the in-browser Clients UI calls.
//
//   The normalization is strict: only the literal ASCII prefix `Bearer `
//   (capital B, single space) is accepted. Lowercase `bearer`, double space,
//   missing prefix, or extra-trailing-whitespace tokens all return 401.
//
//   Token rotation runbook (manual, env-var swap on both apps):
//     1. Generate a new token (e.g. `openssl rand -hex 32`)
//     2. Deploy consumer app first with the new token configured
//     3. Verify consumer is sending the new token
//     4. Update this app's MASTER_LENS_EXPORT_TOKEN and redeploy
//     5. Remove old token from consumer app
//   Expected outage window: ~1-3 minutes of possible 401s during step 4.
//
// VERSION SELECTION:
//   The endpoint returns the lens with `is_definitive = true` (the most
//   recently promoted version). It explicitly does NOT filter on `is_current`
//   — a workspace may have a NEW draft (`is_current=true, is_definitive=false`)
//   alongside the prior PROMOTED version (`is_current=false, is_definitive=true`).
//   We serve the promoted one. Drafts never reach this endpoint.
//
// RESPONSE:
//   200 → `Content-Type: text/markdown; charset=utf-8` with the markdown body.
//         Response headers carry version metadata:
//           X-Lens-Version: <integer version_number>
//           X-Lens-Updated: <ISO 8601 timestamp>
//           Last-Modified: <RFC 1123 HTTP date>
//           Cache-Control: private, no-cache
//   401 → `{ error: 'Unauthorized' }` — missing/wrong bearer token, or env
//         var unset. No body detail beyond that.
//   404 → `{ error: 'not_found' }` — workspace doesn't exist, is archived,
//         or has no definitive Master Lens. The three cases SHARE the same
//         body shape to prevent enumeration by a leaked-token attacker.
//   500 → `{ error: 'server_error' }` — env var misconfigured, DB error.
//
// LOGGING:
//   Per-request structured log line with workspace_id, status_code, and
//   source IP. Body content is NEVER logged. Token is NEVER logged.
//
// SCHEMA STABILITY:
//   This endpoint is the contract surface for the internal consumer app.
//   Body content matches the OUTPUT STRUCTURE in src/lib/ai/prompt-assets/master-lens.md.
//   Legacy lenses generated before May 2026 still contain a `## Metadata`
//   block; new lenses do not. Consumers must tolerate both shapes.
// ============================================================================
import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ workspaceId: string }> }

function safeCompare(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

function verifyBearerToken(req: NextRequest): boolean {
  const expectedToken = process.env.MASTER_LENS_EXPORT_TOKEN
  if (!expectedToken) {
    // Env misconfiguration — log and reject every request until fixed.
    console.error(
      '[master-lens.md] MASTER_LENS_EXPORT_TOKEN is not set; rejecting all requests'
    )
    return false
  }

  const header = req.headers.get('authorization')
  if (!header) return false

  // Strict normalization: ONLY the literal "Bearer <token>" form is accepted.
  // We do not accept lowercase "bearer", multiple spaces, or extra padding.
  const PREFIX = 'Bearer '
  if (!header.startsWith(PREFIX)) return false

  const candidate = header.slice(PREFIX.length)
  if (candidate.length !== expectedToken.length) return false
  return safeCompare(candidate, expectedToken)
}

function sourceIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'unknown'
  )
}

function logRequest(args: {
  workspaceId: string
  status: number
  ip: string
}): void {
  console.log(
    JSON.stringify({
      route: '/api/v1/clients/[workspaceId]/master-lens.md',
      workspace_id: args.workspaceId,
      status: args.status,
      source_ip: args.ip,
    })
  )
}

const NOT_FOUND_BODY = { error: 'not_found' as const }
const UNAUTHORIZED_BODY = { error: 'Unauthorized' as const }
const SERVER_ERROR_BODY = { error: 'server_error' as const }

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const ip = sourceIp(req)

  if (!verifyBearerToken(req)) {
    logRequest({ workspaceId, status: 401, ip })
    return NextResponse.json(UNAUTHORIZED_BODY, { status: 401 })
  }

  try {
    const supabase = await createServiceClient()

    // Verify workspace exists and is not archived.
    const { data: workspace, error: workspaceError } = await supabase
      .from('client_workspaces')
      .select('id, slug, name')
      .eq('id', workspaceId)
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)
      .maybeSingle()

    if (workspaceError) {
      console.error('[master-lens.md] workspace lookup failed', workspaceError)
      logRequest({ workspaceId, status: 500, ip })
      return NextResponse.json(SERVER_ERROR_BODY, { status: 500 })
    }
    if (!workspace) {
      logRequest({ workspaceId, status: 404, ip })
      return NextResponse.json(NOT_FOUND_BODY, { status: 404 })
    }

    // Fetch the definitive Master Lens. NOTE: we filter on is_definitive=true,
    // NOT on is_current=true. The promote RPC clears is_definitive on prior
    // rows before setting it on the target, so exactly one row matches per
    // (lens_id, lens_type). The promoted row may NOT be the current draft if
    // a regenerate happened after promotion — we still serve the promoted one.
    const { data: lensRow, error: lensError } = await supabase
      .from('lens_versions')
      .select(
        'version_number, created_at, json_payload, lens_id, lenses!inner(client_workspace_id, archived_at)'
      )
      .eq('lens_type', 'master')
      .eq('is_definitive', true)
      .eq('lenses.client_workspace_id', workspaceId)
      .is('lenses.archived_at', null)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (lensError) {
      console.error('[master-lens.md] lens lookup failed', lensError)
      logRequest({ workspaceId, status: 500, ip })
      return NextResponse.json(SERVER_ERROR_BODY, { status: 500 })
    }
    if (!lensRow) {
      logRequest({ workspaceId, status: 404, ip })
      return NextResponse.json(NOT_FOUND_BODY, { status: 404 })
    }

    const jsonPayload = lensRow.json_payload as
      | { master_lens_md?: unknown }
      | null
    const masterLensMd =
      jsonPayload && typeof jsonPayload.master_lens_md === 'string'
        ? jsonPayload.master_lens_md
        : null

    if (!masterLensMd) {
      console.error(
        '[master-lens.md] definitive lens row exists but master_lens_md is missing or non-string',
        { workspaceId, version: lensRow.version_number }
      )
      logRequest({ workspaceId, status: 500, ip })
      return NextResponse.json(SERVER_ERROR_BODY, { status: 500 })
    }

    const updatedAt = new Date(lensRow.created_at as string)
    logRequest({ workspaceId, status: 200, ip })
    return new Response(masterLensMd, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'X-Lens-Version': String(lensRow.version_number),
        'X-Lens-Updated': updatedAt.toISOString(),
        'Last-Modified': updatedAt.toUTCString(),
        'Cache-Control': 'private, no-cache',
      },
    })
  } catch (err) {
    console.error('[master-lens.md] unhandled error', err)
    logRequest({ workspaceId, status: 500, ip })
    return NextResponse.json(SERVER_ERROR_BODY, { status: 500 })
  }
}

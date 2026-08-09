import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  saveComplianceConfig,
  loadComplianceConfig,
  ComplianceConfigError,
} from '@/lib/clients/compliance-config'

/**
 * POST /api/w/[workspaceId]/onboarding-basics  (O4 — the onboarding "Basics" step)
 *
 * Captures the two settings the onboarding flow gathers that don't already live in the pipeline:
 *   - `content_language` — the language the agent should WRITE in (O7 injects it into the prompt).
 *     Stored on `client_workspaces.content_language`; null clears it.
 *   - `regulated` — whether this client sits under a compliance regime. Regulated ==
 *     `compliance_workspace_config` carrying a jurisdiction + regulator (Assumed default). Turning
 *     it on requires both; turning it off is a no-op for a fresh client (it simply has no config).
 *
 * STAFF-ONLY: configuring a client (esp. its compliance posture) is a staff capability. Uses the
 * same `createStaffWorkspaceSession` gate as the sibling guideline routes.
 *
 * Body: `{ content_language?: string | null, regulated: boolean, jurisdiction?: string, regulator?: string }`
 * 200 → { ok: true, content_language, regulated }
 * 400 → invalid body, or regulated without jurisdiction+regulator, or a compliance trigger message
 * 401 → unauthenticated · 403 → not staff / workspace missing
 */

export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

// A lenient ISO-ish language code ('en', 'ms', 'zh-Hant', …) — bounded, not an allowlist, so new
// languages need no code change. Empty / null clears the column.
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const body = (await request.json().catch(() => ({}))) as {
    content_language?: unknown
    regulated?: unknown
    jurisdiction?: unknown
    regulator?: unknown
  }

  // ─── content_language ───
  let contentLanguage: string | null = null
  if (body.content_language === null || body.content_language === undefined || body.content_language === '') {
    contentLanguage = null
  } else if (typeof body.content_language === 'string' && LANG_RE.test(body.content_language.trim())) {
    contentLanguage = body.content_language.trim()
  } else {
    return NextResponse.json(
      { error: 'invalid_body', detail: 'content_language must be an ISO-ish code (e.g. "en", "ms") or null' },
      { status: 400 },
    )
  }

  const regulated = body.regulated === true

  const { error: langErr } = await session.client
    .from('client_workspaces')
    .update({ content_language: contentLanguage })
    .eq('id', workspaceId)
  if (langErr) {
    console.error('[onboarding-basics] failed to save content_language', {
      workspaceId,
      error: langErr.message,
    })
    return NextResponse.json({ error: 'Failed to save language' }, { status: 500 })
  }

  // ─── regulated → compliance_workspace_config ───
  // ENG-288 — surfaced in the response so the onboarding UI can tell the operator, rather than
  // leaving a regulated-but-unpublishable workspace to be discovered at publish time.
  let needsApprovers = false
  if (regulated) {
    const jurisdiction =
      typeof body.jurisdiction === 'string' ? body.jurisdiction.trim() : ''
    const regulator = typeof body.regulator === 'string' ? body.regulator.trim() : ''
    if (!jurisdiction || !regulator) {
      return NextResponse.json(
        {
          error: 'regulated_requires_jurisdiction',
          detail: 'A regulated client needs both a jurisdiction and a regulator.',
        },
        { status: 400 },
      )
    }
    // Preserve any existing residency/brand-pack/approver state; only set the two fields the
    // onboarding basics step owns.
    const existing = await loadComplianceConfig(session.client, workspaceId)
    // ENG-288 — a regulated workspace with no approver can never publish ANYTHING, and this step is
    // how one gets created. `/api/clients/[workspaceId]/compliance-config` refuses that combination
    // outright; this route cannot, because approvers are appointed on a different page and a hard 400
    // here would strand the onboarding sequence. So it proceeds and says so, loudly, in the response
    // and in the log.
    //
    // The failure this closes was SILENCE, not permissiveness. Daman Markets was marked regulated on
    // 2026-08-04 through this step with zero approvers, generated 19 articles over 5 days, and every
    // one of them was correctly and invisibly unpublishable — the only symptom being a per-piece
    // `not_approved` error that reads like a one-off.
    if (existing.approvers.length === 0) {
      console.warn(
        '[onboarding-basics] REGULATED WORKSPACE WITH NO APPROVERS — nothing in it can publish until one is granted',
        { workspaceId, jurisdiction, regulator },
      )
    }
    needsApprovers = existing.approvers.length === 0
    try {
      await saveComplianceConfig(
        session.client,
        workspaceId,
        {
          jurisdiction,
          regulator,
          dataResidencyRegion: existing.dataResidencyRegion,
          brandPackReady: existing.brandPackReady,
          approvers: existing.approvers,
        },
        user.id,
      )
    } catch (err) {
      if (err instanceof ComplianceConfigError) {
        // The DB trigger raises a readable message (e.g. "resolve the not_regulated pieces first").
        return NextResponse.json({ error: 'compliance_rejected', detail: err.message }, { status: 400 })
      }
      throw err
    }
  } else {
    // Turning regulated OFF must actually take effect — clear the jurisdiction + regulator so the
    // client is no longer regulated (regulated == presence of jurisdiction/regulator). Without
    // this, toggling off is a silent no-op and the compliance publish gate stays active. No-op when
    // there was never a config. Clearing a jurisdiction (vs. setting one) never trips the
    // exempt-pieces trigger. Approvers/residency are preserved so re-enabling restores them.
    const existing = await loadComplianceConfig(session.client, workspaceId)
    if (existing.jurisdiction || existing.regulator) {
      try {
        await saveComplianceConfig(
          session.client,
          workspaceId,
          {
            jurisdiction: null,
            regulator: null,
            dataResidencyRegion: existing.dataResidencyRegion,
            brandPackReady: existing.brandPackReady,
            approvers: existing.approvers,
          },
          user.id,
        )
      } catch (err) {
        if (err instanceof ComplianceConfigError) {
          return NextResponse.json({ error: 'compliance_rejected', detail: err.message }, { status: 400 })
        }
        throw err
      }
    }
  }

  return NextResponse.json({ ok: true, content_language: contentLanguage, regulated, needsApprovers })
}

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
import { normalizeLanguageMenu } from '@/lib/i18n/language-menu'
import { normalizeWebsiteUrl } from '@/lib/clients/website-url'
import {
  resolveSelectableJurisdiction,
  UnselectableJurisdictionError,
} from '@/lib/compliance/jurisdiction-pairs'

/**
 * POST /api/w/[workspaceId]/onboarding-basics  (O4 — the onboarding "Basics" step)
 *
 * Captures the settings the onboarding flow gathers that don't already live in the pipeline:
 *   - `content_languages` — the MENU of languages this client's pieces may be written in (ENG-404
 *     R1/R2). English is always a member.
 *   - `content_language` — the MAIN language, unchanged in meaning: automated pipeline pieces are
 *     written in it (R4), and O7 injects it into the prompt. It must be a member of the menu.
 *     Clearing it clears the menu too, returning the workspace to the directive-free state.
 *   - `website_url` — the client's website (ENG-404 R16/KD9), moved here from the Sources step so
 *     it is typed once, up front, and read by BOTH the colours ingest and the fact research.
 *   - `regulated` — whether this client sits under a compliance regime. Regulated ==
 *     `compliance_workspace_config` carrying a jurisdiction + regulator (Assumed default). Turning
 *     it on requires both; turning it off is a no-op for a fresh client (it simply has no config).
 *
 * ENG-404 R26 — this is the PERMANENT settings surface for the language menu, main language and
 * website, not a one-shot wizard step: it stays reachable (and writable) after onboarding, behind
 * the same staff gate.
 *
 * STAFF-ONLY: configuring a client (esp. its compliance posture) is a staff capability. Uses the
 * same `createStaffWorkspaceSession` gate as the sibling guideline routes. That gate's session
 * client is the SERVICE client, which is what lets this route write the three server-managed
 * columns (`content_language`, `content_languages`, `website_url`) at all — a user-JWT write to any
 * of them is refused by `client_workspaces_block_client_writes` with 42501.
 *
 * Body: `{ content_language?: string | null, content_languages?: string[] | null,
 *          website_url?: string | null, regulated: boolean, jurisdiction?: string, regulator?: string }`
 *
 * Every optional key follows absent-vs-cleared: OMIT it to leave the column alone, send `null` (or
 * `''`/`[]`) to clear it. The language pair is one unit — omitting both leaves both columns as they
 * are.
 * 200 → { ok: true, content_language, content_languages, website_url, regulated }
 * 400 → invalid body, or regulated without jurisdiction+regulator, or a compliance trigger message
 * 401 → unauthenticated · 403 → not staff / workspace missing
 */

export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }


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
    content_languages?: unknown
    website_url?: unknown
    regulated?: unknown
    jurisdiction?: unknown
    regulator?: unknown
  }

  // ─── language menu + main language (ENG-404 R1, R2, R4) ───
  //
  // One helper owns all three rules (English pinned, main ∈ menu, unset stays unset) because the
  // chat tool and the generation-time resolver enforce the same ones — see lib/i18n/language-menu.
  const language = normalizeLanguageMenu({
    menu: body.content_languages === undefined ? undefined : (body.content_languages as string[] | null),
    main: body.content_language === undefined ? undefined : (body.content_language as string | null),
  })
  if (!language.ok) {
    return NextResponse.json({ error: 'invalid_body', detail: language.error }, { status: 400 })
  }
  const contentLanguage = language.main
  const contentLanguages = language.menu

  // ─── website_url (ENG-404 R16) ───
  //
  // Shape-validated here, not merely trimmed: the stored value steers an outbound fetch (the
  // colours ingest today, the company-fact research next), so a non-http(s) or malformed value must
  // never reach the column. The fetch itself still goes through safe-fetch — this is the first of
  // the two checks, not a replacement for it.
  const website = normalizeWebsiteUrl(body.website_url)
  if (!website.ok) {
    return NextResponse.json({ error: 'invalid_body', detail: website.error }, { status: 400 })
  }

  const regulated = body.regulated === true

  // Each of the three columns is written only when the caller MENTIONED it. R26 makes this the
  // permanent settings surface, so a caller that posts `{regulated, jurisdiction}` alone — to add a
  // compliance regime, say — must not thereby clear the client's languages or website. Writing
  // `normalizeLanguageMenu`'s nulls unconditionally did exactly that: it dropped the WRITE-IN
  // directive from every future prompt, with no error and no log.
  const columnUpdate: Record<string, unknown> = {
    ...(language.changed
      ? { content_language: contentLanguage, content_languages: contentLanguages }
      : {}),
    ...(website.changed ? { website_url: website.url } : {}),
  }

  if (Object.keys(columnUpdate).length > 0) {
    const { error: langErr } = await session.client
      .from('client_workspaces')
      .update(columnUpdate)
      .eq('id', workspaceId)
    if (langErr) {
      console.error('[onboarding-basics] failed to save basics', {
        workspaceId,
        error: langErr.message,
      })
      return NextResponse.json({ error: 'Failed to save language' }, { status: 500 })
    }
  }

  // ─── regulated → compliance_workspace_config ───
  // ENG-288 — surfaced in the response so the onboarding UI can tell the operator, rather than
  // leaving a regulated-but-unpublishable workspace to be discovered at publish time.
  let needsApprovers = false
  if (regulated) {
    const jurisdiction =
      typeof body.jurisdiction === 'string' ? body.jurisdiction.trim() : ''
    if (!jurisdiction) {
      return NextResponse.json(
        {
          error: 'regulated_requires_jurisdiction',
          detail: 'A regulated client needs a country and regulator.',
        },
        { status: 400 },
      )
    }

    // ENG-404 U4 (R5, R6; KTD3) — the posted key is validated against the APPROVED rulebooks, and
    // the regulator's display name comes from the matched rulebook rather than the request body.
    // The dropdown is an affordance; this is the check. A stale page whose regime was un-approved
    // since it loaded, or any caller bypassing the UI, must not be able to store a jurisdiction the
    // gate cannot resolve — that is the exact state the one regulated workspace is stuck in.
    let pair: Awaited<ReturnType<typeof resolveSelectableJurisdiction>>
    try {
      pair = await resolveSelectableJurisdiction(session.client, jurisdiction)
    } catch (err) {
      if (err instanceof UnselectableJurisdictionError) {
        return NextResponse.json(
          { error: 'jurisdiction_not_approved', detail: err.message },
          { status: 400 },
        )
      }
      throw err
    }
    const regulator = pair.regulatorName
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
          jurisdictionDisplay: {
            countryName: pair.countryName,
            regulatorName: pair.regulatorName,
          },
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

  // Echo back only what this request actually wrote. The form re-seeds itself from this response
  // (the server pins English into the menu and normalises its order), so reporting nulls for a pair
  // the request never touched would make the form clear a menu the database still holds.
  return NextResponse.json({
    ok: true,
    ...(language.changed
      ? { content_language: contentLanguage, content_languages: contentLanguages }
      : {}),
    ...(website.changed ? { website_url: website.url } : {}),
    regulated,
    needsApprovers,
  })
}

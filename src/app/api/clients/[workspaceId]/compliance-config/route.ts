import {
  resolveSelectableJurisdiction,
  UnselectableJurisdictionError,
} from '@/lib/compliance/jurisdiction-pairs'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  APPROVER_ROLES,
  ComplianceConfigError,
  loadComplianceConfig,
  saveComplianceConfig,
} from '@/lib/clients/compliance-config'

/**
 * GET/PUT /api/clients/[workspaceId]/compliance-config
 *
 * Staff-only — `createStaffWorkspaceSession`, not `resolveWorkspaceActor`. The actor
 * predicate's owner arm would let a self-serve user declare their own workspace regulated
 * and appoint their own approvers, which is precisely the separation of duties the gate
 * exists to enforce. Configuring compliance for a client is an agency action.
 *
 * No new SECURITY DEFINER RPC: the writes go through the service client behind this check.
 * (Had one been needed it would carry the full REVOKE footer — on this project
 * `REVOKE FROM PUBLIC` alone is insufficient, and `CREATE OR REPLACE` re-applies the default
 * grants.)
 */

const bodySchema = z.object({
  jurisdiction: z.string().trim().max(120).nullable().optional(),
  regulator: z.string().trim().max(120).nullable().optional(),
  dataResidencyRegion: z.string().trim().max(120).nullable().optional(),
  brandPackReady: z.boolean().default(false),
  approvers: z
    .array(
      z.object({
        approverId: z.string().uuid(),
        role: z.enum(APPROVER_ROLES),
      }),
    )
    .max(20)
    .default([]),
})

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) return staffSessionErrorResponse(session)

  const config = await loadComplianceConfig(session.client, workspaceId)

  // The staff roster, so the form can offer approvers by name rather than by uuid.
  const { data: staff } = await session.client
    .from('publishers')
    .select('id, name, display_name')
    .eq('is_staff', true)
    .order('name', { ascending: true })

  return NextResponse.json({ config, staff: staff ?? [] })
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) return staffSessionErrorResponse(session)

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid compliance config', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  // A jurisdiction with no approver is a workspace that can never publish: the gate demands
  // an independent human approval, and there would be nobody able to give it. Refuse it here
  // rather than let the operator discover it at the publish chokepoint.
  const { jurisdiction, approvers } = parsed.data
  if (jurisdiction && approvers.length === 0) {
    return NextResponse.json(
      {
        error:
          'A regulated workspace needs at least one approver. Without one, nothing in it can ever publish — the gate requires an independent human approval.',
      },
      { status: 400 },
    )
  }

  // Self-grant is enforced inside `saveComplianceConfig` (ENG-288), scoped to rows being
  // INSERTED — not the whole desired set. Checking `approvers` here used to lock out any staff
  // member who was already an approver from ever saving this form again (Daman Markets: Andre
  // and Amna both hit "cannot grant yourself" on a no-op re-save). The shared function refuses
  // a fresh self-appointment and allows an already-active self through; do not re-add a
  // whole-set check above it. The DB trigger still exempts `service_role`, so the function is
  // the real guard for every caller of this writer.

  // ENG-404 U4 (R5, R6; KTD3) — a jurisdiction may only be one of the APPROVED rulebook keys, and
  // the regulator's display name comes from the matched rulebook rather than the request body. The
  // dropdown is an affordance; this is the check. Both save routes validate identically, through
  // the same function — a per-route rule is how one of six publish surfaces went ungated.
  //
  // ─── But only on a CHANGE, or this page stops saving at all ───
  //
  // The form posts the whole config, jurisdiction included, on every save. Validating the STORED
  // value on each one locks out precisely the workspaces that need this page most: a client whose
  // jurisdiction is legacy free text ("United Arab Emirates (UAE) Mainland"), or whose rulebook has
  // since been superseded or un-approved, could no longer save an approver, a residency region or
  // brand-pack readiness — the 400 would refuse the entire config over a field they did not touch.
  // Every rulebook migration lands `is_approved = false`, so that is also the default state of any
  // fresh environment. An UNCHANGED jurisdiction is therefore passed through with its stored
  // regulator and display names, and only a NEW one is resolved against the approved rulebooks.
  const existing = await loadComplianceConfig(session.client, workspaceId)
  const unchangedJurisdiction = Boolean(jurisdiction) && jurisdiction === existing.jurisdiction

  let pair: Awaited<ReturnType<typeof resolveSelectableJurisdiction>> | null = null
  if (jurisdiction && !unchangedJurisdiction) {
    try {
      pair = await resolveSelectableJurisdiction(session.client, jurisdiction)
    } catch (err) {
      if (err instanceof UnselectableJurisdictionError) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      throw err
    }
  }

  try {
    const config = await saveComplianceConfig(
      session.client,
      workspaceId,
      {
        jurisdiction: jurisdiction ?? null,
        regulator: pair ? pair.regulatorName : unchangedJurisdiction ? existing.regulator : null,
        jurisdictionDisplay: pair
          ? { countryName: pair.countryName, regulatorName: pair.regulatorName }
          : unchangedJurisdiction
            ? (existing.jurisdictionDisplay ?? null)
            : null,
        dataResidencyRegion: parsed.data.dataResidencyRegion ?? null,
        brandPackReady: parsed.data.brandPackReady,
        approvers,
      },
      user.id,
    )

    return NextResponse.json({ config })
  } catch (e) {
    if (e instanceof ComplianceConfigError) {
      // Includes the exempt-pieces trigger's own message, verbatim — "resolve the
      // not_regulated pieces first" is actionable; "failed to save" is not.
      return NextResponse.json({ error: e.message }, { status: 409 })
    }
    throw e
  }
}

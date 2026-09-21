/**
 * POST /api/compliance/[pieceId]/approve — the binding human approval (U4 / R3, R4).
 * Only a configured workspace approver may approve; separation of duties (approver != creator/
 * last-editor), approver authority, the resolved approver name, ruleset-version pinning, and the
 * approved-artifact hash are all enforced inside the atomic RPC. is_staff is never sufficient.
 *
 * Body: { expectedVersion?: number } — optimistic-concurrency guard.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import {
  approvePiece,
  gateErrorToHttp,
  loadPiece,
  readComplianceGateBody,
  resolveActorContext,
  sessionActorFromUser,
} from '@/lib/compliance/gate';

type Params = { params: Promise<{ pieceId: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { pieceId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const session = sessionActorFromUser(user);
  const { expectedVersion } = readComplianceGateBody(await req.json().catch(() => ({})));

  const service = await createServiceClient();
  try {
    const piece = await loadPiece(service, pieceId);
    const actor = await resolveActorContext(service, piece, session.userId);
    // Gate the route to approvers (the RPC re-checks SoD + authority authoritatively).
    if (!actor.isApprover) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const result = await approvePiece(service, {
      pieceId,
      userId: session.userId,
      actorEmail: session.actorEmail,
      expectedVersion,
    });
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    const { status, body: errBody } = gateErrorToHttp(e);
    return NextResponse.json(errBody, { status });
  }
}

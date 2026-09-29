/**
 * POST /api/compliance/[pieceId]/reject — reject a queued piece with a reason (U4 / R7).
 * Only a configured workspace approver may reject. Actor identity comes from the session,
 * never the request body. The rejection is recorded as a plain audit row.
 *
 * Body: { reason: string, expectedVersion?: number }
 */
import { NextRequest, NextResponse, after } from 'next/server';
import { recordRejectionLearning } from '@/lib/learning/record-rejection';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import {
  gateErrorToHttp,
  loadPiece,
  readComplianceGateBody,
  rejectPiece,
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
  const { reason, expectedVersion } = readComplianceGateBody(await req.json().catch(() => ({})));

  const service = await createServiceClient();
  try {
    const piece = await loadPiece(service, pieceId);
    const actor = await resolveActorContext(service, piece, session.userId);
    if (!actor.isApprover) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const result = await rejectPiece(service, {
      pieceId,
      userId: session.userId,
      actorEmail: session.actorEmail,
      reason,
      expectedVersion,
    });
    // ENG-892 — the gate had no learning hook, so a regulated client's rejections taught nothing.
    after(() =>
      recordRejectionLearning({
        client: service,
        workspaceId: piece.client_workspace_id,
        contentOutputId: piece.content_output_id,
        createdBy: session.userId,
        rejectionReason: reason,
      }),
    );
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    const { status, body: errBody } = gateErrorToHttp(e);
    return NextResponse.json(errBody, { status });
  }
}

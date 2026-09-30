/**
 * POST /api/compliance/[pieceId]/retract — compelled takedown (U6 / R10, AE16).
 * Best-effort per-platform delete, recorded per-platform outcome, the piece marked retracted with
 * history preserved, an audit row written even if every delete fails, and any still-live channel
 * surfaced for manual escalation. Staff or a workspace approver may retract.
 *
 * Body: { reason: string } — required, stored on the audit row.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import {
  gateErrorToHttp,
  loadPiece,
  readComplianceGateBody,
  resolveActorContext,
  sessionActorFromUser,
} from '@/lib/compliance/gate';
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates';
import { retractPiece } from '@/lib/compliance/publish-state';

type Params = { params: Promise<{ pieceId: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { pieceId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const session = sessionActorFromUser(user);
  const { reason: rawReason } = readComplianceGateBody(await req.json().catch(() => ({})));
  const reason = rawReason.trim();
  if (!reason) {
    return NextResponse.json(
      { error: 'A reason is required to retract a published piece.' },
      { status: 400 },
    );
  }

  const service = await createServiceClient();
  // An external (review-only) user may approve or reject, not submit or retract (ENG-925).
  const externalDenial = await forbidIfExternal(service, user.id);
  if (externalDenial) return externalDenial;
  try {
    const piece = await loadPiece(service, pieceId);
    const actor = await resolveActorContext(service, piece, session.userId);
    if (!actor.isStaff && !actor.isApprover) {
      return NextResponse.json(
        { error: 'Only staff or a workspace approver can retract a published piece.' },
        { status: 403 },
      );
    }
    const result = await retractPiece(service, {
      pieceId,
      actorId: session.userId,
      actorEmail: session.actorEmail,
      reason,
    });
    // 200 even when channels remain live — the retraction is recorded; stillLive flags manual work.
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    const { status, body: errBody } = gateErrorToHttp(e);
    return NextResponse.json(errBody, { status });
  }
}

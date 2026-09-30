/**
 * POST /api/compliance/[pieceId]/submit — move a draft into the approval queue (U4 / R1, R14).
 * Staff or the piece creator may submit. Disclaimer injection + advisory check run server-side.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import {
  gateErrorToHttp,
  loadPiece,
  resolveActorContext,
  sessionActorFromUser,
  submitForApproval,
} from '@/lib/compliance/gate';
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates';

type Params = { params: Promise<{ pieceId: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const { pieceId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const service = await createServiceClient();
  // An external (review-only) user may approve or reject, not submit or retract (ENG-925).
  const externalDenial = await forbidIfExternal(service, user.id);
  if (externalDenial) return externalDenial;
  try {
    const piece = await loadPiece(service, pieceId);
    const session = sessionActorFromUser(user);
    const actor = await resolveActorContext(service, piece, session.userId);
    if (!actor.isStaff && !actor.isCreator) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const result = await submitForApproval(service, {
      pieceId,
      userId: session.userId,
      actorEmail: session.actorEmail,
    });
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    const { status, body } = gateErrorToHttp(e);
    return NextResponse.json(body, { status });
  }
}

/**
 * POST /api/compliance/[pieceId]/reject — reject a queued piece with a reason (U4 / R7).
 * Only a configured workspace approver may reject; the rejection (actor, reason, content hash via
 * the audit content) is recorded in the hash-chained audit log. The piece returns to revisable state.
 *
 * Body: { reason: string, expectedVersion?: number }
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { gateErrorToHttp, loadPiece, rejectPiece, resolveActorContext } from '@/lib/compliance/gate';

type Params = { params: Promise<{ pieceId: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { pieceId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const reason = typeof body?.reason === 'string' ? body.reason : '';
  const expectedVersion = typeof body?.expectedVersion === 'number' ? body.expectedVersion : undefined;

  const service = await createServiceClient();
  try {
    const piece = await loadPiece(service, pieceId);
    const actor = await resolveActorContext(service, piece, user.id);
    if (!actor.isApprover) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const result = await rejectPiece(service, { pieceId, userId: user.id, reason, expectedVersion });
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    const { status, body: errBody } = gateErrorToHttp(e);
    return NextResponse.json(errBody, { status });
  }
}

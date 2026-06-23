/**
 * GET /api/compliance/queue/[workspaceId] — the approval queue for a workspace (U4).
 * Returns pieces in_approval_queue with creator name, a content preview, and the latest advisory
 * report. Access: staff or a configured workspace approver (RLS would also scope this, but the
 * service client bypasses RLS, so the check is explicit).
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';

type Params = { params: Promise<{ workspaceId: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params;
  // Validate the path param before any DB use, for parity with the sibling feed route's
  // validate-before-use posture.
  if (!UUID_RE.test(workspaceId)) {
    return NextResponse.json({ error: 'Invalid workspace id' }, { status: 400 });
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const service = await createServiceClient();

  // Access: staff OR a configured approver for this workspace.
  const [{ data: pub }, { data: appr }] = await Promise.all([
    service.from('publishers').select('is_staff').eq('id', user.id).maybeSingle(),
    service
      .from('compliance_workspace_approvers')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .eq('approver_id', user.id)
      .is('revoked_at', null)
      .maybeSingle(),
  ]);
  if (!pub?.is_staff && !appr) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { data: pieces, error } = await service
    .from('compliance_pieces')
    .select('id, status, version, language, created_by, content_output_id, updated_at')
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'in_approval_queue')
    .order('updated_at', { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const list = pieces ?? [];
  const creatorIds = Array.from(new Set(list.map((p) => p.created_by).filter(Boolean)));
  const outputIds = Array.from(new Set(list.map((p) => p.content_output_id).filter(Boolean)));
  const pieceIds = list.map((p) => p.id);

  const [{ data: creators }, { data: outputs }, { data: auditRows }] = await Promise.all([
    creatorIds.length
      ? service.from('publishers').select('id, display_name, name').in('id', creatorIds)
      : Promise.resolve({ data: [] as any[] }),
    outputIds.length
      ? service.from('content_outputs').select('id, content').in('id', outputIds)
      : Promise.resolve({ data: [] as any[] }),
    pieceIds.length
      ? service
          .from('compliance_audit_log')
          .select('compliance_piece_id, action, content, created_at')
          .in('compliance_piece_id', pieceIds)
          .eq('action', 'submit')
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const nameById = new Map((creators ?? []).map((c: any) => [c.id, c.display_name || c.name || 'Unknown']));
  const contentById = new Map((outputs ?? []).map((o: any) => [o.id, o.content]));
  const advisoryByPiece = new Map<string, unknown>();
  for (const row of auditRows ?? []) {
    if (!advisoryByPiece.has(row.compliance_piece_id)) {
      advisoryByPiece.set(row.compliance_piece_id, (row.content as any)?.detail?.advisoryReport ?? null);
    }
  }

  function preview(content: unknown): string {
    if (!content || typeof content !== 'object') return '';
    const parts: string[] = [];
    const walk = (v: unknown) => {
      if (parts.length >= 2) return;
      if (typeof v === 'string') parts.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          if (k === '__compliance_disclaimer') continue;
          walk(val);
        }
      }
    };
    walk(content);
    return parts.join(' · ').slice(0, 200);
  }

  return NextResponse.json({
    pieces: list.map((p) => ({
      id: p.id,
      status: p.status,
      version: p.version,
      language: p.language,
      creatorName: nameById.get(p.created_by) ?? 'Unknown',
      isOwnPiece: p.created_by === user.id,
      preview: preview(contentById.get(p.content_output_id)),
      advisoryReport: advisoryByPiece.get(p.id) ?? null,
    })),
  });
}

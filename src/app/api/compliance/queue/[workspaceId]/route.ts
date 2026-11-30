/**
 * GET /api/compliance/queue/[workspaceId] — the approval queue for a workspace (U4).
 * Returns pieces in_approval_queue with creator name, a content preview, and the latest advisory
 * report. Access: staff or a configured workspace approver (RLS would also scope this, but the
 * service client bypasses RLS, so the check is explicit).
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { queryInChunks } from '@/lib/db/query-in-chunks';

/** ENG-2488 — the reply when the approval queue cannot be read. */
const QUEUE_READ_FAILED = 'Could not load the approval queue. Please try again.';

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
  if (error) {
    // ENG-2488 — database messages stay in the log, never in the reply.
    console.error('[compliance/queue] queue read failed:', error.message);
    return NextResponse.json({ error: QUEUE_READ_FAILED }, { status: 500 });
  }

  const list = pieces ?? [];
  const creatorIds = Array.from(new Set(list.map((p) => p.created_by).filter(Boolean)));
  const outputIds = Array.from(new Set(list.map((p) => p.content_output_id).filter(Boolean)));
  const pieceIds = list.map((p) => p.id);

  // ID sets can exceed the PostgREST `.in()` URL limit, so batch each in chunks of 50.
  let creators: any[];
  let outputs: any[];
  let auditRows: any[];
  try {
    [creators, outputs, auditRows] = await Promise.all([
      queryInChunks(creatorIds, async (chunk) => {
        const { data, error } = await service
          .from('publishers')
          .select('id, display_name, name')
          .in('id', chunk);
        if (error) throw new Error(error.message);
        return data ?? [];
      }),
      queryInChunks(outputIds, async (chunk) => {
        const { data, error } = await service.from('content_outputs').select('id, content').in('id', chunk);
        if (error) throw new Error(error.message);
        return data ?? [];
      }),
      queryInChunks(pieceIds, async (chunk) => {
        const { data, error } = await service
          .from('compliance_audit_log')
          .select('compliance_piece_id, action, content, created_at')
          .in('compliance_piece_id', chunk)
          .eq('action', 'submit')
          .order('created_at', { ascending: false });
        if (error) throw new Error(error.message);
        return data ?? [];
      }),
    ]);
  } catch (e) {
    console.error('[compliance/queue] queue details read failed:', e instanceof Error ? e.message : String(e));
    return NextResponse.json({ error: QUEUE_READ_FAILED }, { status: 500 });
  }

  // Chunks are each sorted created_at desc, but the merged set is not — re-sort so the first
  // audit row per piece is the latest submit across all chunks.
  auditRows.sort((a: any, b: any) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));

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

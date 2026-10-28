'use client';

/**
 * ApprovalQueue (U4) — the firm approver's queue for a workspace. Lists pieces awaiting the
 * binding human approval, shows each piece's advisory flags, and exposes Approve / Reject.
 * Separation of duties is enforced server-side (the RPC); the UI also disables Approve on a
 * piece the current user created/last-edited and surfaces the server's 403 reason if hit.
 */

import { useCallback, useEffect, useState } from 'react';
import { QueueBatchBar, SelectAllCheckbox, useQueueBatch } from '@/components/mission-control/queue-batch';

interface AdvisoryFlag {
  ruleId: string;
  severity: 'warn' | 'fail';
  phrase: string;
  match: string;
}
interface AdvisoryReport {
  status: 'pass' | 'warn' | 'fail';
  flags: AdvisoryFlag[];
}
interface QueuePiece {
  id: string;
  status: string;
  version: number;
  language: string;
  creatorName: string;
  isOwnPiece: boolean;
  preview: string;
  advisoryReport: AdvisoryReport | null;
}

export function ApprovalQueue({ workspaceId }: { workspaceId: string }) {
  const [pieces, setPieces] = useState<QueuePiece[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/compliance/queue/${workspaceId}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `HTTP ${res.status}`);
      const json = await res.json();
      setPieces(json.pieces ?? []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const batch = useQueueBatch(
    pieces.map((piece) => ({
      id: piece.id,
      label: piece.preview || 'Approval',
      kind: 'compliance_approval' as const,
      expectedVersion: piece.version,
    })),
  );

  async function act(piece: QueuePiece, kind: 'approve' | 'reject', reason?: string) {
    setBusyId(piece.id);
    setError(null);
    try {
      const res = await fetch(`/api/compliance/${piece.id}/${kind}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: piece.version, reason }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      setRejectingId(null);
      setRejectReason('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <p className="text-sm text-neutral-500">Loading approval queue…</p>;

  const shown = pieces.filter((piece) => batch.isOpen(piece.id));
  const ownCount = shown.filter((p) => p.isOwnPiece).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {shown.length > 0 && (
            <SelectAllCheckbox
              checked={batch.allSelected}
              indeterminate={batch.someSelected}
              onChange={batch.selectAll}
            />
          )}
          <h2 className="font-heading text-xl text-neutral-900">Approval queue</h2>
        </div>
        <button onClick={() => void load()} className="text-sm text-neutral-500 hover:text-neutral-900">
          Refresh
        </button>
      </div>

      <QueueBatchBar batch={batch} />

      {error && (
        <div className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm text-primary">
          {error}
        </div>
      )}

      {/* ENG-288 — separation of duties, explained where an operator meets it.
          `gate.ts` refuses an approver who is the piece's creator or last editor. Per piece that was
          only ever a `title` tooltip on a disabled button — invisible unless you hover. When EVERY
          piece in the queue is your own (the single-approver case: Daman Markets had one approver and
          19 unapprovable articles), the queue rendered a full list of work that could never move, with
          no statement of why or what would fix it. That reads as a per-piece failure repeated N times,
          which is exactly what it is not. */}
      {ownCount > 0 && (
        <div className="mb-4 rounded-md border border-warning/30 bg-warning/[0.08] p-3 text-sm text-warning">
          {ownCount === shown.length ? (
            <>
              <strong>None of these can be approved by you.</strong> An approver may not clear a piece
              they wrote or last edited — that separation is the point of the approval. This workspace
              needs a second approver before {shown.length === 1 ? 'this piece' : 'any of these'} can
              publish.
            </>
          ) : (
            <>
              {ownCount} of these {shown.length} {ownCount === 1 ? 'is' : 'are'} yours, so{' '}
              {ownCount === 1 ? 'it needs' : 'they need'} another approver — you may not clear a piece
              you wrote or last edited.
            </>
          )}
        </div>
      )}

      {shown.length === 0 ? (
        <p className="text-sm text-neutral-500">Nothing awaiting approval.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((piece) => {
            const advisory = piece.advisoryReport;
            const flagCount = advisory?.flags?.length ?? 0;
            return (
              <li key={piece.id} className="rounded-md border border-neutral-200 p-4">
                <div className="flex items-start justify-between gap-4">
                  <label className="mt-1 flex shrink-0">
                    <input
                      type="checkbox"
                      checked={batch.selected.has(piece.id)}
                      onChange={(event) => batch.toggle(piece.id, event.target.checked)}
                      aria-label={`Select ${piece.preview || 'approval'}`}
                      className="h-4 w-4 accent-primary"
                    />
                  </label>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-neutral-900">{piece.preview || '(no preview)'}</p>
                    <p className="mt-1 text-xs text-neutral-500">
                      by {piece.creatorName} · {piece.language.toUpperCase()} · v{piece.version}
                    </p>
                    {batch.reasonFor(piece.id) && (
                      <p className="mt-1 text-xs text-destructive">{batch.reasonFor(piece.id)}</p>
                    )}
                    {advisory && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <AdvisoryBadge status={advisory.status} />
                        {flagCount > 0 && (
                          <span className="text-xs text-neutral-500">
                            {flagCount} flag{flagCount === 1 ? '' : 's'}
                            {advisory.flags.slice(0, 3).map((f) => ` · “${f.match}”`).join('')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <button
                      disabled={busyId === piece.id || piece.isOwnPiece}
                      title={piece.isOwnPiece ? 'You cannot approve a piece you created or last edited' : undefined}
                      onClick={() => void act(piece, 'approve')}
                      className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Approve
                    </button>
                    {/* Visible, not hover-only: a disabled button with a `title` explains itself to a
                        mouse and to nobody else. */}
                    {piece.isOwnPiece && (
                      <span className="text-right text-xs text-neutral-500">yours — needs another approver</span>
                    )}
                    <button
                      disabled={busyId === piece.id}
                      onClick={() => setRejectingId(rejectingId === piece.id ? null : piece.id)}
                      className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:border-neutral-900 disabled:opacity-40"
                    >
                      Reject
                    </button>
                  </div>
                </div>

                {rejectingId === piece.id && (
                  <div className="mt-3 space-y-2 border-t border-neutral-100 pt-3">
                    <textarea
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Reason for rejection (recorded in the audit trail)"
                      rows={2}
                      className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => {
                          setRejectingId(null);
                          setRejectReason('');
                        }}
                        className="text-sm text-neutral-500 hover:text-neutral-900"
                      >
                        Cancel
                      </button>
                      <button
                        disabled={busyId === piece.id || rejectReason.trim().length === 0}
                        onClick={() => void act(piece, 'reject', rejectReason.trim())}
                        className="rounded-md border border-primary px-3 py-1.5 text-sm text-primary disabled:opacity-40"
                      >
                        Confirm reject
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function AdvisoryBadge({ status }: { status: 'pass' | 'warn' | 'fail' }) {
  const styles: Record<string, string> = {
    pass: 'bg-success/[0.08] text-success border-success/30',
    warn: 'bg-warning/[0.08] text-warning border-warning/30',
    fail: 'bg-destructive/[0.08] text-destructive border-destructive/30',
  };
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${styles[status]}`}>
      advisory: {status}
    </span>
  );
}

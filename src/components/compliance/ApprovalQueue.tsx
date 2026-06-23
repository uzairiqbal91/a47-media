'use client';

/**
 * ApprovalQueue (U4) — the firm approver's queue for a workspace. Lists pieces awaiting the
 * binding human approval, shows each piece's advisory flags, and exposes Approve / Reject.
 * Separation of duties is enforced server-side (the RPC); the UI also disables Approve on a
 * piece the current user created/last-edited and surfaces the server's 403 reason if hit.
 */

import { useCallback, useEffect, useState } from 'react';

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

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-[Fraunces,serif] text-xl text-neutral-900">Approval queue</h2>
        <button onClick={() => void load()} className="text-sm text-neutral-500 hover:text-neutral-900">
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-[#B8451E]/40 bg-[#B8451E]/5 px-3 py-2 text-sm text-[#B8451E]">
          {error}
        </div>
      )}

      {pieces.length === 0 ? (
        <p className="text-sm text-neutral-500">Nothing awaiting approval.</p>
      ) : (
        <ul className="space-y-3">
          {pieces.map((piece) => {
            const advisory = piece.advisoryReport;
            const flagCount = advisory?.flags?.length ?? 0;
            return (
              <li key={piece.id} className="rounded-md border border-neutral-200 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-neutral-900">{piece.preview || '(no preview)'}</p>
                    <p className="mt-1 text-xs text-neutral-500">
                      by {piece.creatorName} · {piece.language.toUpperCase()} · v{piece.version}
                    </p>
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
                      className="rounded-md bg-[#B8451E] px-3 py-1.5 text-sm text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Approve
                    </button>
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
                        className="rounded-md border border-[#B8451E] px-3 py-1.5 text-sm text-[#B8451E] disabled:opacity-40"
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
    pass: 'bg-green-50 text-green-700 border-green-200',
    warn: 'bg-amber-50 text-amber-700 border-amber-200',
    fail: 'bg-red-50 text-red-700 border-red-200',
  };
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${styles[status]}`}>
      advisory: {status}
    </span>
  );
}

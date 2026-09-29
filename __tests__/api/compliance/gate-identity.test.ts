/**
 * Reject / Retract identity: actor comes from the authenticated session, never the body.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getUser = vi.fn();
const afterMock = vi.fn();
const recordRejectionLearning = vi.fn(async (_params: unknown) => undefined);
const rejectPiece = vi.fn(async () => ({ seq: 1, pieceVersion: 2 }));
const retractPiece = vi.fn(async () => ({ retracted: true, channelOutcomes: [], stillLive: [] }));
const loadPiece = vi.fn(async () => ({
  id: 'piece-1',
  client_workspace_id: 'ws-1',
  content_output_id: 'out-1',
  status: 'in_approval_queue',
}));
const resolveActorContext = vi.fn(async () => ({
  isStaff: true,
  isApprover: true,
  isCreator: false,
  displayName: 'Kaho',
}));

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server');
  return { ...actual, after: (...args: unknown[]) => afterMock(...args) };
});

// ENG-892 — a compliance reject teaches the workspace too, after the response.
vi.mock('@/lib/learning/record-rejection', () => ({
  recordRejectionLearning: (params: unknown) => recordRejectionLearning(params),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser } })),
  createServiceClient: vi.fn(async () => ({})),
}));

vi.mock('@/lib/compliance/gate', async () => {
  const actual = await vi.importActual<typeof import('@/lib/compliance/gate')>('@/lib/compliance/gate');
  return {
    ...actual,
    loadPiece: (...a: unknown[]) => loadPiece(...a),
    resolveActorContext: (...a: unknown[]) => resolveActorContext(...a),
    rejectPiece: (...a: unknown[]) => rejectPiece(...a),
    gateErrorToHttp: actual.gateErrorToHttp,
    sessionActorFromUser: actual.sessionActorFromUser,
    readComplianceGateBody: actual.readComplianceGateBody,
  };
});

vi.mock('@/lib/compliance/publish-state', () => ({
  retractPiece: (...a: unknown[]) => retractPiece(...a),
}));

import { POST as rejectPost } from '@/app/api/compliance/[pieceId]/reject/route';
import { POST as retractPost } from '@/app/api/compliance/[pieceId]/retract/route';

const SESSION_USER = { id: 'session-user-id', email: 'kaho@a47.ai' };
const PARAMS = { params: Promise.resolve({ pieceId: 'piece-1' }) };

function buildRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: SESSION_USER } });
  loadPiece.mockResolvedValue({
    id: 'piece-1',
    client_workspace_id: 'ws-1',
    content_output_id: 'out-1',
    status: 'in_approval_queue',
  });
  resolveActorContext.mockResolvedValue({
    isStaff: true,
    isApprover: true,
    isCreator: false,
    displayName: 'Kaho',
  });
});

describe('compliance gate identity — session wins over request body', () => {
  it('reject uses session uid/email even when the body forges actor fields', async () => {
    const res = await rejectPost(
      buildRequest('http://localhost/api/compliance/piece-1/reject', {
        reason: 'off-brief',
        expectedVersion: 4,
        actorId: 'forged-actor',
        actorEmail: 'forged@evil.test',
        userId: 'forged-user',
      }),
      PARAMS,
    );
    expect(res.status).toBe(200);
    expect(rejectPiece).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        pieceId: 'piece-1',
        userId: 'session-user-id',
        actorEmail: 'kaho@a47.ai',
        reason: 'off-brief',
        expectedVersion: 4,
      }),
    );
    const passed = rejectPiece.mock.calls[0][1] as Record<string, unknown>;
    expect(passed.userId).not.toBe('forged-actor');
    expect(passed.actorEmail).not.toBe('forged@evil.test');

    // ENG-892 — the reason teaches the piece's own workspace, as the session user.
    expect(afterMock).toHaveBeenCalledTimes(1);
    await (afterMock.mock.calls[0][0] as () => Promise<void>)();
    expect(recordRejectionLearning).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: 'ws-1',
      contentOutputId: 'out-1',
      createdBy: 'session-user-id',
      rejectionReason: 'off-brief',
    }));
  });

  it('retract uses session uid/email even when the body forges actor fields', async () => {
    const res = await retractPost(
      buildRequest('http://localhost/api/compliance/piece-1/retract', {
        reason: 'legal hold',
        actorId: 'forged-actor',
        actorEmail: 'forged@evil.test',
      }),
      PARAMS,
    );
    expect(res.status).toBe(200);
    expect(retractPiece).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        pieceId: 'piece-1',
        actorId: 'session-user-id',
        actorEmail: 'kaho@a47.ai',
        reason: 'legal hold',
      }),
    );
    const passed = retractPiece.mock.calls[0][1] as Record<string, unknown>;
    expect(passed.actorId).not.toBe('forged-actor');
    expect(passed.actorEmail).not.toBe('forged@evil.test');
  });
});

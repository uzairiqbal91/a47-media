import { describe, expect, it } from 'vitest';
import {
  GateError,
  LEGAL_TRANSITIONS,
  assertTransition,
  computeArtifactHash,
  gateErrorToHttp,
  readComplianceGateBody,
  sessionActorFromUser,
} from '@/lib/compliance/gate';

describe('gate transition matrix (HTD spine)', () => {
  it('allows the core legal transitions', () => {
    expect(() => assertTransition('draft', 'in_approval_queue')).not.toThrow();
    expect(() => assertTransition('in_approval_queue', 'approved')).not.toThrow();
    expect(() => assertTransition('in_approval_queue', 'rejected')).not.toThrow();
    expect(() => assertTransition('in_approval_queue', 'draft')).not.toThrow();
    expect(() => assertTransition('rejected', 'draft')).not.toThrow();
    expect(() => assertTransition('approved', 'draft')).not.toThrow(); // edit voids approval
    expect(() => assertTransition('approved', 'publishing')).not.toThrow();
    expect(() => assertTransition('publishing', 'partially_published')).not.toThrow();
    expect(() => assertTransition('partially_published', 'publishing')).not.toThrow(); // retry
    expect(() => assertTransition('published', 'retracted')).not.toThrow();
  });

  it('rejects illegal transitions', () => {
    expect(() => assertTransition('draft', 'approved')).toThrow(GateError); // must queue first
    expect(() => assertTransition('draft', 'published')).toThrow(GateError);
    expect(() => assertTransition('published', 'draft')).toThrow(GateError); // post-publish edit forks instead
    expect(() => assertTransition('retracted', 'draft')).toThrow(GateError);
    expect(() => assertTransition('approved', 'published')).toThrow(GateError); // must go through publishing
  });

  it('terminal states have no outgoing transitions', () => {
    expect(LEGAL_TRANSITIONS.retracted).toEqual([]);
    expect(LEGAL_TRANSITIONS.not_regulated).toEqual([]);
    expect(LEGAL_TRANSITIONS.legacy_exempt).toEqual([]);
  });

  it('post-approval states are not directly editable (edit forks a new draft)', () => {
    for (const s of ['publishing', 'published', 'partially_published', 'publish_failed', 'retracted'] as const) {
      expect(LEGAL_TRANSITIONS[s]).not.toContain('draft');
    }
  });
});

describe('computeArtifactHash', () => {
  it('is deterministic and key-order independent', () => {
    const a = computeArtifactHash({ slides: ['a', 'b'], meta: { x: 1, y: 2 } });
    const b = computeArtifactHash({ meta: { y: 2, x: 1 }, slides: ['a', 'b'] });
    expect(a).toBe(b);
  });
  it('changes when content changes (catches post-approval edits)', () => {
    const a = computeArtifactHash({ slides: ['a', 'b'] });
    const b = computeArtifactHash({ slides: ['a', 'b!'] });
    expect(a).not.toBe(b);
  });
});

describe('session actor identity (never from the request body)', () => {
  it('takes email and uid from the authenticated session only', () => {
    expect(sessionActorFromUser({ id: 'user-1', email: '  kaho@a47.ai  ' })).toEqual({
      userId: 'user-1',
      actorEmail: 'kaho@a47.ai',
    });
  });

  it('drops blank session email rather than inventing one', () => {
    expect(sessionActorFromUser({ id: 'user-1', email: '   ' })).toEqual({
      userId: 'user-1',
      actorEmail: null,
    });
  });

  it('ignores forged actor fields on the request body', () => {
    const body = {
      reason: 'off-brief',
      expectedVersion: 3,
      actorId: 'forged-actor',
      actorEmail: 'forged@evil.test',
      userId: 'forged-user',
    };
    expect(readComplianceGateBody(body)).toEqual({ reason: 'off-brief', expectedVersion: 3 });
    expect(readComplianceGateBody(body)).not.toHaveProperty('actorId');
    expect(readComplianceGateBody(body)).not.toHaveProperty('actorEmail');
    expect(sessionActorFromUser({ id: 'session-user', email: 'real@a47.ai' })).toEqual({
      userId: 'session-user',
      actorEmail: 'real@a47.ai',
    });
  });
});

describe('gateErrorToHttp', () => {
  it('maps gate error codes to HTTP statuses', () => {
    expect(gateErrorToHttp(new GateError('not_found', 'x')).status).toBe(404);
    expect(gateErrorToHttp(new GateError('separation_of_duties', 'x')).status).toBe(403);
    expect(gateErrorToHttp(new GateError('not_approver', 'x')).status).toBe(403);
    expect(gateErrorToHttp(new GateError('preconditions', 'x')).status).toBe(409);
    expect(gateErrorToHttp(new GateError('illegal_transition', 'x')).status).toBe(409);
  });
  it('maps RPC stale/SoD error messages', () => {
    expect(gateErrorToHttp(new Error('stale compliance piece (expected version 1, got 2)')).status).toBe(409);
    expect(gateErrorToHttp(new Error('separation of duties: approver X ...')).status).toBe(403);
    expect(gateErrorToHttp(new Error('actor X is not a configured approver for workspace Y')).status).toBe(403);
  });
});

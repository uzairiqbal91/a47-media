/**
 * Behavioral coverage for the security-critical gate orchestration (R3/R4/R5).
 * The 63 pre-existing tests cover only pure sub-functions; these exercise the orchestration
 * functions themselves with a stubbed Supabase client + mocked audit/ruleset stores:
 *   - approvePiece separation-of-duties guards (creator/last-editor/non-approver/unresolved name)
 *   - onContentEdited edit-voids-approval routing across states
 *   - loadPieceArtifact format derivation (carousel/video/text) — the dimension fix
 *   - assertPublishAllowed non-regulated no-op + caption prohibited-phrase block (the caption fix)
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mocks for the DB-backed stores (the JS guards under test run BEFORE these) ──
/* eslint-disable @typescript-eslint/no-explicit-any */
const appendAuditAndTransition = vi.fn(async (..._a: any[]) => ({ seq: 1, entryHash: 'e', approvalId: 'a', pieceVersion: 2 }));
const assertChainHealthyForPublish = vi.fn(async (..._a: any[]) => {});
vi.mock('@/lib/compliance/audit-store', () => ({
  appendAuditAndTransition: (...a: unknown[]) => appendAuditAndTransition(...a),
  assertChainHealthyForPublish: (...a: unknown[]) => assertChainHealthyForPublish(...a),
}));

const FAIL_RULESET = {
  jurisdiction: 'UAE',
  baselineRulesetId: 'base',
  overrideRulesetId: null,
  rules: [
    {
      id: 'r1', jurisdiction: 'UAE', format: null, category: null,
      ruleType: 'prohibited_phrase' as const, pattern: 'guaranteed returns',
      disclaimerText: null, severity: 'fail' as const, overridable: false, source: 'baseline' as const,
    },
  ],
};
const loadResolvedRuleset = vi.fn(async (..._a: any[]) => FAIL_RULESET);
const hashResolvedRules = vi.fn((..._a: any[]) => 'RHASH');
const createRulesetSnapshot = vi.fn(async (..._a: any[]) => ({ id: 'snap1', contentHash: 'RHASH' }));
vi.mock('@/lib/compliance/ruleset-store', () => ({
  loadResolvedRuleset: (...a: unknown[]) => loadResolvedRuleset(...a),
  hashResolvedRules: (...a: unknown[]) => hashResolvedRules(...a),
  createRulesetSnapshot: (...a: unknown[]) => createRulesetSnapshot(...a),
}));

import { approvePiece, onContentEdited, loadPieceArtifact, GateError, isRegulatedVideoUnsupported, computeArtifactHash as gateComputeArtifactHash, rejectPiece } from '@/lib/compliance/gate';
import { assertPublishAllowed, PublishBlockedError } from '@/lib/compliance/publish-guard';

// ── A flexible chainable Supabase stub: each table returns its canned row regardless of filters ──
type Row = Record<string, unknown>;
function makeClient(rows: Record<string, Row | Row[] | null>, opts: { onUpdate?: (t: string, p: Row) => void } = {}) {
  const make = (table: string) => {
    const canned = rows[table] ?? null;
    const single = async () => {
      const data = Array.isArray(canned) ? (canned[0] ?? null) : canned;
      return { data, error: data ? null : { message: 'no rows' } };
    };
    const builder: Record<string, unknown> = {
      select: () => builder, eq: () => builder, neq: () => builder, is: () => builder,
      or: () => builder, order: () => builder, limit: () => builder,
      maybeSingle: async () => ({ data: Array.isArray(canned) ? (canned[0] ?? null) : canned, error: null }),
      single,
      update: (patch: Row) => { opts.onUpdate?.(table, patch); return builder; },
      insert: () => builder,
      then: (resolve: (v: { data: unknown; error: null }) => void) =>
        resolve({ data: Array.isArray(canned) ? canned : canned ? [canned] : [], error: null }),
    };
    return builder;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from: make, rpc: vi.fn(async () => ({ data: null, error: null })) } as any;
}

beforeEach(() => {
  appendAuditAndTransition.mockClear();
  assertChainHealthyForPublish.mockClear();
  loadResolvedRuleset.mockClear();
});

const PIECE = {
  id: 'p1', client_workspace_id: 'ws1', content_output_id: 'co1',
  created_by: 'creator', last_editor_id: null as string | null,
  status: 'in_approval_queue', language: 'en', version: 1, current_approval_id: null,
};

describe('approvePiece — separation of duties (R4, KTD5)', () => {
  it('rejects the creator approving their own piece', async () => {
    const client = makeClient({
      compliance_pieces: { ...PIECE },
      publishers: { display_name: 'Creator', name: null, is_staff: true },
      compliance_workspace_approvers: { id: 'appr-row' }, // is an approver
    });
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'creator' }))
      .rejects.toMatchObject({ code: 'separation_of_duties' });
    expect(appendAuditAndTransition).not.toHaveBeenCalled();
  });

  it('rejects the last editor approving the piece', async () => {
    const client = makeClient({
      compliance_pieces: { ...PIECE, created_by: 'someone', last_editor_id: 'editor' },
      publishers: { display_name: 'Editor', name: null, is_staff: true },
      compliance_workspace_approvers: { id: 'appr-row' },
    });
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'editor' }))
      .rejects.toMatchObject({ code: 'separation_of_duties' });
  });

  it('rejects a non-approver (is_staff is never sufficient)', async () => {
    const client = makeClient({
      compliance_pieces: { ...PIECE },
      publishers: { display_name: 'Staff', name: null, is_staff: true },
      compliance_workspace_approvers: null, // NOT an approver
    });
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'staffer' }))
      .rejects.toMatchObject({ code: 'not_approver' });
  });

  it('rejects when the approver name cannot be resolved (never "Unknown")', async () => {
    const client = makeClient({
      compliance_pieces: { ...PIECE },
      publishers: { display_name: null, name: null, is_staff: true },
      compliance_workspace_approvers: { id: 'appr-row' },
    });
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' }))
      .rejects.toMatchObject({ code: 'unresolved_approver' });
  });
});

describe('rejectPiece — session actor + reason persist on the audit append', () => {
  it('passes session uid/email and reason through; does not invent identity from detail', async () => {
    const client = makeClient({
      compliance_pieces: { ...PIECE },
      publishers: { display_name: 'Approver', name: null, is_staff: false },
      compliance_workspace_approvers: { id: 'appr-row' },
    });
    await rejectPiece(client, {
      pieceId: 'p1',
      userId: 'approver',
      actorEmail: 'approver@a47.ai',
      reason: 'off-brief',
      expectedVersion: 1,
    });
    expect(appendAuditAndTransition).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        action: 'reject',
        newStatus: 'rejected',
        actorId: 'approver',
        actorEmail: 'approver@a47.ai',
        decision: 'off-brief',
        detail: { reason: 'off-brief' },
      }),
    );
  });
});

describe('onContentEdited — edit voids approval (R5)', () => {
  it('no piece bound → no-op', async () => {
    const client = makeClient({ compliance_pieces: null });
    expect(await onContentEdited(client, 'co1', 'u1')).toEqual({ voided: false, reason: 'no_piece' });
  });

  it('approved piece → voids the approval back to draft', async () => {
    const client = makeClient({ compliance_pieces: { ...PIECE, status: 'approved' } });
    expect(await onContentEdited(client, 'co1', 'editor')).toEqual({ voided: true, reason: 'voided' });
    expect(appendAuditAndTransition).toHaveBeenCalledWith(
      client, expect.objectContaining({ action: 'edit_void', newStatus: 'draft' }),
    );
  });

  it('draft piece with a real editor → tracks last_editor_id (no clear), no audit', async () => {
    let updated: Row | null = null;
    const client = makeClient(
      { compliance_pieces: { ...PIECE, status: 'draft' } },
      { onUpdate: (_t, p) => { updated = p; } },
    );
    expect(await onContentEdited(client, 'co1', 'editor')).toEqual({ voided: false, reason: 'draft_tracked' });
    expect(updated).toMatchObject({ last_editor_id: 'editor' });
    expect(appendAuditAndTransition).not.toHaveBeenCalled();
  });

  it('published piece → records a post_publish_edit audit event (audit-only)', async () => {
    const client = makeClient({ compliance_pieces: { ...PIECE, status: 'published' } });
    expect(await onContentEdited(client, 'co1', 'editor'))
      .toEqual({ voided: false, reason: 'post_publish_edit_audited' });
    expect(appendAuditAndTransition).toHaveBeenCalledWith(
      client, expect.objectContaining({ action: 'post_publish_edit', newStatus: null }),
    );
  });

  it('not_regulated piece → no-op', async () => {
    const client = makeClient({ compliance_pieces: { ...PIECE, status: 'not_regulated' } });
    expect(await onContentEdited(client, 'co1', 'u1')).toEqual({ voided: false, reason: 'terminal_or_unregulated' });
  });
});

describe('loadPieceArtifact — format derivation (dimension fix)', () => {
  const base = {
    id: 'co1', content: null, carousel_copy: null, carousel_structure: null, language: 'en',
    generated_image_urls: null, hero_image: null, infographic_image: null, video_url: null, audio_file: null,
  };
  it('carousel_copy present → carousel', async () => {
    const art = await loadPieceArtifact(makeClient({ content_outputs: { ...base, carousel_copy: { slides: [] } } }), 'co1');
    expect(art.format).toBe('carousel');
  });
  it('video_url present → video', async () => {
    const art = await loadPieceArtifact(makeClient({ content_outputs: { ...base, video_url: 'v.mp4' } }), 'co1');
    expect(art.format).toBe('video');
  });
  it('plain content jsonb → text', async () => {
    const art = await loadPieceArtifact(makeClient({ content_outputs: { ...base, content: { text: 'hi' } } }), 'co1');
    expect(art.format).toBe('text');
  });
});

describe('assertPublishAllowed — no-op + caption pre-screen (caption fix)', () => {
  it('non-regulated content (no piece, no jurisdiction) is a strict no-op', async () => {
    const client = makeClient({
      content_outputs: { id: 'co1', run_id: 'r1' },
      runs: { client_workspace_id: null },
      compliance_pieces: null,
    });
    expect(await assertPublishAllowed(client, 'co1', 'u1', 'anything goes here')).toEqual({ regulated: false });
    expect(assertChainHealthyForPublish).not.toHaveBeenCalled();
  });

  it('blocks a regulated publish whose caption contains a prohibited phrase', async () => {
    const artifactRow = {
      id: 'co1', run_id: 'r1', content: { text: 'clean approved body' }, carousel_copy: null,
      carousel_structure: null, language: 'en', generated_image_urls: null, hero_image: null,
      infographic_image: null, video_url: null, audio_file: null,
    };
    // The approved hash must match the (clean) artifact so we get past the hash check to the caption scan.
    const approvedHash = gateComputeArtifactHash({ content: artifactRow.content, language: 'en', media: { generated_image_urls: null, hero_image: null, infographic_image: null } });
    const client = makeClient({
      content_outputs: artifactRow,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      compliance_approvals: { approved_artifact_hash: approvedHash, ruleset_snapshot_id: 'snap1', superseded_at: null },
      compliance_ruleset_snapshots: { content_hash: 'RHASH' }, // matches hashResolvedRules → no stale re-queue
    });
    await expect(assertPublishAllowed(client, 'co1', 'u1', 'GUARANTEED RETURNS, act now'))
      .rejects.toMatchObject({ code: 'caption_prohibited' });
  });

  it('allows a regulated publish whose caption is clean', async () => {
    const artifactRow = {
      id: 'co1', run_id: 'r1', content: { text: 'clean approved body' }, carousel_copy: null,
      carousel_structure: null, language: 'en', generated_image_urls: null, hero_image: null,
      infographic_image: null, video_url: null, audio_file: null,
    };
    const approvedHash = gateComputeArtifactHash({ content: artifactRow.content, language: 'en', media: { generated_image_urls: null, hero_image: null, infographic_image: null } });
    const client = makeClient({
      content_outputs: artifactRow,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      compliance_approvals: { approved_artifact_hash: approvedHash, ruleset_snapshot_id: 'snap1', superseded_at: null },
      compliance_ruleset_snapshots: { content_hash: 'RHASH' },
    });
    const clearance = await assertPublishAllowed(client, 'co1', 'u1', 'a perfectly compliant educational caption');
    expect(clearance.regulated).toBe(true);
  });
});

describe('regulated video is fail-closed until content-addressed identity lands (#264)', () => {
  const videoRow = {
    id: 'co1', run_id: 'r1', content: null, carousel_copy: null, carousel_structure: null,
    language: 'en', generated_image_urls: null, hero_image: null, infographic_image: null,
    video_url: 'https://cdn.example/clip.mp4', audio_file: null,
  };

  it('isRegulatedVideoUnsupported is true only for video', () => {
    expect(isRegulatedVideoUnsupported('video')).toBe(true);
    expect(isRegulatedVideoUnsupported('carousel')).toBe(false);
    expect(isRegulatedVideoUnsupported('text')).toBe(false);
    expect(isRegulatedVideoUnsupported('audio')).toBe(false);
  });

  it('approvePiece refuses a video piece (security boundary)', async () => {
    const client = makeClient({
      compliance_pieces: { ...PIECE, created_by: 'creator', last_editor_id: null },
      publishers: { display_name: 'Approver', name: null, is_staff: true },
      compliance_workspace_approvers: { id: 'appr-row' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      content_outputs: videoRow,
    });
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' }))
      .rejects.toMatchObject({ code: 'regulated_video_unsupported' });
    expect(appendAuditAndTransition).not.toHaveBeenCalled();
  });

  it('assertPublishAllowed refuses a video piece — before the hash check (backstop)', async () => {
    const client = makeClient({
      content_outputs: videoRow,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      // Deliberately a non-matching hash: the video guard must fire FIRST, not hash_mismatch.
      compliance_approvals: { approved_artifact_hash: 'IRRELEVANT', ruleset_snapshot_id: 'snap1', superseded_at: null },
    });
    await expect(assertPublishAllowed(client, 'co1', 'u1'))
      .rejects.toMatchObject({ code: 'regulated_video_unsupported' });
  });

  // Bypass guard: a DUAL-populated output (carousel_copy AND video_url) derives format='carousel',
  // so a format-only video guard would let its unhashed video bytes through approve + publish. The
  // guard keys off hasVideo (video_url present), so it must still fire here.
  const dualRow = {
    id: 'co1', run_id: 'r1', content: null,
    carousel_copy: { slides: [{ text: 'looks like a clean carousel' }] }, carousel_structure: null,
    language: 'en', generated_image_urls: null, hero_image: null, infographic_image: null,
    video_url: 'https://cdn.example/sneaky.mp4', audio_file: null,
  };

  it('loadPieceArtifact flags hasVideo on a dual carousel+video output (format stays carousel)', async () => {
    const client = makeClient({ content_outputs: dualRow });
    const art = await loadPieceArtifact(client, 'co1');
    expect(art.format).toBe('carousel'); // precedence unchanged (ruleset dimension)
    expect(art.hasVideo).toBe(true);     // but the guard signal is set
  });

  it('approvePiece refuses a dual carousel+video output (no format bypass)', async () => {
    const client = makeClient({
      compliance_pieces: { ...PIECE, created_by: 'creator', last_editor_id: null },
      publishers: { display_name: 'Approver', name: null, is_staff: true },
      compliance_workspace_approvers: { id: 'appr-row' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      content_outputs: dualRow,
    });
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' }))
      .rejects.toMatchObject({ code: 'regulated_video_unsupported' });
    expect(appendAuditAndTransition).not.toHaveBeenCalled();
  });

  it('assertPublishAllowed refuses a dual carousel+video output (backstop, no format bypass)', async () => {
    const client = makeClient({
      content_outputs: dualRow,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      compliance_approvals: { approved_artifact_hash: 'IRRELEVANT', ruleset_snapshot_id: 'snap1', superseded_at: null },
    });
    await expect(assertPublishAllowed(client, 'co1', 'u1'))
      .rejects.toMatchObject({ code: 'regulated_video_unsupported' });
  });
});

// Touch the imported error classes so the import is retained for instanceof use in future cases.
void PublishBlockedError;
void GateError;

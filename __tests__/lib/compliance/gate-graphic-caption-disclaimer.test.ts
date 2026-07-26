/**
 * ENG-185 — a regulated graphic's caption is disclaimer-scanned, and cannot ship without it.
 *
 * Three enforcement points, all exercised here against the orchestration functions themselves:
 *   submit   → injects the required disclaimer into `infographic_image` (never into `content`)
 *   approve  → refuses a caption that does not carry it
 *   publish  → refuses the caption ACTUALLY being posted if it does not carry it
 *
 * The publish check is the binding one and is deliberately not a re-read of what we stored: five of
 * the six publish surfaces take the caption from the request body, so the operator can retype or
 * delete whatever submit injected, and the approval hash binds `infographic_image` — not the string
 * in that request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const appendAuditAndTransition = vi.fn(async (..._a: any[]) => ({ seq: 1, entryHash: 'e', approvalId: 'a', pieceVersion: 2 }));
const assertChainHealthyForPublish = vi.fn(async (..._a: any[]) => {});
vi.mock('@/lib/compliance/audit-store', () => ({
  appendAuditAndTransition: (...a: unknown[]) => appendAuditAndTransition(...a),
  assertChainHealthyForPublish: (...a: unknown[]) => assertChainHealthyForPublish(...a),
}));

const DISCLAIMER = 'Capital at risk. Past performance is not a guide to future performance.';

/** A ruleset requiring one disclaimer on every format (format: null = wildcard). */
const DISCLAIMER_RULESET: ResolvedRuleset = {
  jurisdiction: 'UAE',
  baselineRulesetId: 'base',
  overrideRulesetId: null,
  rules: [
    {
      id: 'd1', jurisdiction: 'UAE', format: null, category: null,
      ruleType: 'required_disclaimer' as const, pattern: null, disclaimerText: DISCLAIMER,
      severity: 'fail' as const, overridable: false, source: 'baseline' as const,
    },
  ],
};

/** A ruleset with a disclaimer scoped to TEXT only — a graphic must not inherit it. */
const TEXT_ONLY_RULESET: ResolvedRuleset = {
  ...DISCLAIMER_RULESET,
  rules: [{ ...DISCLAIMER_RULESET.rules[0], format: 'text' }],
};

let activeRuleset: ResolvedRuleset = DISCLAIMER_RULESET;
const loadResolvedRuleset = vi.fn(async (..._a: any[]) => activeRuleset);
const hashResolvedRules = vi.fn((..._a: any[]) => 'RHASH');
const createRulesetSnapshot = vi.fn(async (..._a: any[]) => ({ id: 'snap1', contentHash: 'RHASH' }));
vi.mock('@/lib/compliance/ruleset-store', () => ({
  loadResolvedRuleset: (...a: unknown[]) => loadResolvedRuleset(...a),
  hashResolvedRules: (...a: unknown[]) => hashResolvedRules(...a),
  createRulesetSnapshot: (...a: unknown[]) => createRulesetSnapshot(...a),
}));

import {
  approvePiece,
  computeArtifactHash,
  loadPieceArtifact,
  submitForApproval,
} from '@/lib/compliance/gate';
import { assertPublishAllowed } from '@/lib/compliance/publish-guard';
import { COMPLIANCE_DISCLAIMER_KEY, buildDisclaimerBlock } from '@/lib/compliance/disclaimers';
import type { ResolvedRuleset } from '@/lib/compliance/ruleset';

type Row = Record<string, unknown>;

/**
 * Chainable Supabase stub. `content_outputs` is stateful — `update` mutates the canned row — so the
 * re-read inside the graphic's `persistScanContent` sees what a previous write left behind.
 */
function makeClient(rows: Record<string, Row | Row[] | null>, opts: { onUpdate?: (t: string, p: Row) => void } = {}) {
  const make = (table: string) => {
    const canned = rows[table] ?? null;
    const value = () => (Array.isArray(canned) ? (canned[0] ?? null) : canned);
    const builder: Record<string, unknown> = {
      select: () => builder, eq: () => builder, neq: () => builder, is: () => builder,
      or: () => builder, order: () => builder, limit: () => builder,
      maybeSingle: async () => ({ data: value(), error: null }),
      single: async () => {
        const data = value();
        return { data, error: data ? null : { message: 'no rows' } };
      },
      update: (patch: Row) => {
        opts.onUpdate?.(table, patch);
        const target = value();
        if (target) Object.assign(target, patch);
        return builder;
      },
      insert: () => builder,
      then: (resolve: (v: { data: unknown; error: null; count: number }) => void) => {
        const list = Array.isArray(canned) ? canned : canned ? [canned] : [];
        // `count` matters: checkSubmitPreconditions asks for a head-count of approvers, and a stub
        // that omits it fails submit with "missing approver" long before the code under test runs.
        return resolve({ data: list, error: null, count: list.length });
      },
    };
    return builder;
  };
  return { from: make, rpc: vi.fn(async () => ({ data: null, error: null })) } as any;
}

const PIECE = {
  id: 'p1', client_workspace_id: 'ws1', content_output_id: 'co1',
  created_by: 'creator', last_editor_id: null as string | null,
  status: 'in_approval_queue', language: 'en', version: 1, current_approval_id: null,
};

const CAPTION = 'Port fees jump 40% across Gulf terminals.';

function graphicRow(infographic: Row): Row {
  return {
    id: 'co1', run_id: 'r1', content: 'INFOGRAPHIC_FORMAT', carousel_copy: null,
    carousel_structure: null, language: 'en', generated_image_urls: null, hero_image: null,
    infographic_image: infographic, video_url: null, audio_file: null,
  };
}

/** The block submit would have injected, for seeding an already-submitted row. */
const INJECTED_BLOCK = buildDisclaimerBlock(DISCLAIMER_RULESET.rules, 'snap1');

beforeEach(() => {
  activeRuleset = DISCLAIMER_RULESET;
  appendAuditAndTransition.mockClear();
  assertChainHealthyForPublish.mockClear();
  createRulesetSnapshot.mockClear();
});

describe('submit — the disclaimer lands on infographic_image, never on content', () => {
  it('injects the block AND the caption text, leaving the sentinel intact', async () => {
    const row = graphicRow({ caption: CAPTION, status: 'completed', image_url: 'https://cdn/x.png' });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(
      {
        compliance_pieces: { ...PIECE, status: 'draft' },
        compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
        compliance_workspace_approvers: { id: 'appr-row' },
        content_outputs: row,
      },
      { onUpdate: (t, p) => patches.push([t, p]) },
    );

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    const written = patches.filter(([t]) => t === 'content_outputs');
    expect(written).toHaveLength(1);
    expect(Object.keys(written[0][1])).toEqual(['infographic_image']);

    const next = written[0][1].infographic_image as Row;
    expect(next[COMPLIANCE_DISCLAIMER_KEY]).toMatchObject({ kind: 'compliance_disclaimer' });
    expect(next.caption).toContain(CAPTION);
    expect(next.caption).toContain(DISCLAIMER);
    // The render bookkeeping the graphics-queue cron owns survives the write.
    expect(next).toMatchObject({ status: 'completed', image_url: 'https://cdn/x.png' });
    // And the sentinel — two other readers classify by it.
    expect(row.content).toBe('INFOGRAPHIC_FORMAT');
  });

  it('is idempotent — a second submit does not stack a second copy of the disclaimer', async () => {
    const row = graphicRow({ caption: `${CAPTION}\n\n${DISCLAIMER}`, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(
      {
        compliance_pieces: { ...PIECE, status: 'draft' },
        compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
        compliance_workspace_approvers: { id: 'appr-row' },
        content_outputs: row,
      },
      { onUpdate: (t, p) => patches.push([t, p]) },
    );

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    expect(patches.filter(([t]) => t === 'content_outputs')).toHaveLength(0);
    expect((row.infographic_image as Row).caption).toBe(`${CAPTION}\n\n${DISCLAIMER}`);
  });

  it('re-injects when the caption was stripped but the block is still valid', async () => {
    // The block on its own is not enough: it is a jsonb key nobody reads. If the caption lost the
    // disclaimer, the piece is not compliant however intact the record looks.
    const row = graphicRow({ caption: CAPTION, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(
      {
        compliance_pieces: { ...PIECE, status: 'draft' },
        compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
        compliance_workspace_approvers: { id: 'appr-row' },
        content_outputs: row,
      },
      { onUpdate: (t, p) => patches.push([t, p]) },
    );

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    const next = patches.filter(([t]) => t === 'content_outputs')[0][1].infographic_image as Row;
    expect(next.caption).toContain(DISCLAIMER);
  });

  it('a TEXT-scoped disclaimer rule does not reach a graphic (the dimension is `graphic`, not `text`)', async () => {
    activeRuleset = TEXT_ONLY_RULESET;
    const row = graphicRow({ caption: CAPTION });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(
      {
        compliance_pieces: { ...PIECE, status: 'draft' },
        compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
        compliance_workspace_approvers: { id: 'appr-row' },
        content_outputs: row,
      },
      { onUpdate: (t, p) => patches.push([t, p]) },
    );

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    expect(patches.filter(([t]) => t === 'content_outputs')).toHaveLength(0);
    expect((row.infographic_image as Row).caption).toBe(CAPTION);
  });
});

describe('approve — a caption without its disclaimer is not approvable', () => {
  const approverRows = (infographic: Row) => ({
    compliance_pieces: { ...PIECE, created_by: 'creator', last_editor_id: null },
    publishers: { display_name: 'Approver', name: null, is_staff: true },
    compliance_workspace_approvers: { id: 'appr-row' },
    compliance_workspace_config: { jurisdiction: 'UAE' },
    content_outputs: graphicRow(infographic),
  });

  it('refuses when the block is valid but the caption does not carry the text', async () => {
    const client = makeClient(approverRows({ caption: CAPTION, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK }));
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' }))
      .rejects.toMatchObject({ code: 'disclaimer_invalid' });
    expect(appendAuditAndTransition).not.toHaveBeenCalled();
  });

  it('refuses a graphic with NO caption at all — nothing to disclaim on is a refusal, not an exemption', async () => {
    const client = makeClient(approverRows({ status: 'pending', [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK }));
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' }))
      .rejects.toMatchObject({ code: 'disclaimer_invalid' });
  });

  it('approves once the caption carries it', async () => {
    const client = makeClient(
      approverRows({ caption: `${CAPTION}\n\n${DISCLAIMER}`, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK }),
    );
    await approvePiece(client, { pieceId: 'p1', userId: 'approver' });
    expect(appendAuditAndTransition).toHaveBeenCalledWith(
      client, expect.objectContaining({ action: 'approve', newStatus: 'approved' }),
    );
  });
});

describe('publish — the caption ACTUALLY being posted is what is checked', () => {
  async function publishClientFor(infographic: Row) {
    const row = graphicRow(infographic);
    // Pin the approval to this exact artifact so we reach the caption check, not hash_mismatch.
    const art = await loadPieceArtifact(makeClient({ content_outputs: row }), 'co1');
    const approvedHash = computeArtifactHash(art.hashInput);
    return makeClient({
      content_outputs: row,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      compliance_approvals: { approved_artifact_hash: approvedHash, ruleset_snapshot_id: 'snap1', superseded_at: null },
      compliance_ruleset_snapshots: { content_hash: 'RHASH' },
    });
  }

  const APPROVED = { caption: `${CAPTION}\n\n${DISCLAIMER}`, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK };

  it('refuses a request caption with the disclaimer deleted, even though the STORED one has it', async () => {
    // The operator edited the composer. Nothing in the approval binds that string — this check is
    // the only thing between it and the client's feed.
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1', CAPTION))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('allows a request caption that carries it, reworded around it', async () => {
    const client = await publishClientFor(APPROVED);
    const clearance = await assertPublishAllowed(client, 'co1', 'u1', `${DISCLAIMER}\n\nPort fees are up.`);
    expect(clearance.regulated).toBe(true);
  });

  it('matching ignores case and whitespace, so a reflowed caption is not falsely refused', async () => {
    const client = await publishClientFor(APPROVED);
    const reflowed = `${CAPTION}\n\n${DISCLAIMER.toUpperCase().replace(/ /g, '  ')}`;
    await expect(assertPublishAllowed(client, 'co1', 'u1', reflowed)).resolves.toMatchObject({ regulated: true });
  });

  it('falls back to the STORED caption for a surface that passes none (agent / dry run)', async () => {
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1')).resolves.toMatchObject({ regulated: true });
  });

  it('…and that fallback still refuses when the stored caption lacks the disclaimer', async () => {
    const client = await publishClientFor({ caption: CAPTION });
    await expect(assertPublishAllowed(client, 'co1', 'u1'))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('refuses a graphic with no caption anywhere', async () => {
    const client = await publishClientFor({ status: 'completed', image_url: 'https://cdn/x.png' });
    await expect(assertPublishAllowed(client, 'co1', 'u1'))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('fails CLOSED when the jurisdiction was cleared after the piece was created', async () => {
    // The piece keeps enforcing after config drift (an existing invariant); with no resolvable
    // ruleset we cannot derive what is required, so the answer is refuse, not publish.
    const row = graphicRow(APPROVED);
    const art = await loadPieceArtifact(makeClient({ content_outputs: row }), 'co1');
    const client = makeClient({
      content_outputs: row,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: null, // jurisdiction cleared
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      compliance_approvals: {
        approved_artifact_hash: computeArtifactHash(art.hashInput),
        ruleset_snapshot_id: 'snap1',
        superseded_at: null,
      },
      compliance_ruleset_snapshots: { content_hash: 'RHASH' },
    });
    await expect(assertPublishAllowed(client, 'co1', 'u1', APPROVED.caption))
      .rejects.toMatchObject({ code: 'caption_unscannable' });
  });

  it('a ruleset that changed since approval re-queues, rather than reporting a caption defect', async () => {
    // A newly-added disclaimer rule makes every approved caption "missing" it. That is staleness,
    // and the re-queue is the actionable answer — reporting it as a caption problem would leave the
    // piece sitting in `approved` with nothing prompting a re-approval.
    const row = graphicRow({ caption: CAPTION });
    const art = await loadPieceArtifact(makeClient({ content_outputs: row }), 'co1');
    const client = makeClient({
      content_outputs: row,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      compliance_approvals: {
        approved_artifact_hash: computeArtifactHash(art.hashInput),
        ruleset_snapshot_id: 'snap1',
        superseded_at: null,
      },
      compliance_ruleset_snapshots: { content_hash: 'A-DIFFERENT-HASH' },
    });
    await expect(assertPublishAllowed(client, 'co1', 'u1', CAPTION))
      .rejects.toMatchObject({ code: 'ruleset_stale' });
  });

  it('a graphic in a jurisdiction with no disclaimer rule publishes unchanged', async () => {
    activeRuleset = TEXT_ONLY_RULESET; // scoped to text — nothing required of a graphic
    const client = await publishClientFor({ caption: CAPTION });
    await expect(assertPublishAllowed(client, 'co1', 'u1', CAPTION)).resolves.toMatchObject({ regulated: true });
  });

  // ── The fallback discriminates on PRESENCE, not truthiness ───────────────────────────────────
  //
  // An EMPTY caption is not "this surface passed none" — it is "this surface will post nothing",
  // and nothing carries no disclaimer. Truthiness conflated the two: the guard silently verified the
  // STORED disclaimer-bearing caption and cleared a publish whose payload was empty. Reachable on
  // the ordinary path — `UnifiedPostModal` omits `text` when the box is cleared, and `extractCaption`
  // had no graphic branch — so an image shipped to a regulated client's live account with no
  // disclaimer while the audit trail recorded a clean clearance.
  it('refuses an EMPTY request caption even though the stored one carries the disclaimer', async () => {
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1', ''))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('refuses a WHITESPACE-ONLY request caption on the same grounds', async () => {
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1', '   \n  '))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('null is still "passed none" — the dry-run surfaces keep their stored-caption fallback', async () => {
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1', null)).resolves.toMatchObject({ regulated: true });
  });

  // ── Enforcement keys off the CONDITION, never the precedence-derived label ────────────────────
  //
  // `docs/solutions/security-issues/fail-closed-compliance-guards-two-bypass-classes.md` Rule 1.
  // A populated `audio_file` used to flip `format` to 'audio' while the graphic branch still ran —
  // disarming all three caption controls on a row whose caption `extractBestText` returns FIRST and
  // still ships. Same shape as the `hasVideo` bug the same file already documents.
  it('a graphic that ALSO carries audio_file is still caption-enforced', async () => {
    const infographic = { caption: CAPTION };
    const row = { ...graphicRow(infographic), audio_file: 'https://cdn/a.mp3' };
    const art = await loadPieceArtifact(makeClient({ content_outputs: row }), 'co1');
    expect(art.isGraphic).toBe(true);
    const client = makeClient({
      content_outputs: row,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'approved', current_approval_id: 'appr1' },
      compliance_approvals: {
        approved_artifact_hash: computeArtifactHash(art.hashInput),
        ruleset_snapshot_id: 'snap1',
        superseded_at: null,
      },
      compliance_ruleset_snapshots: { content_hash: 'RHASH' },
    });
    await expect(assertPublishAllowed(client, 'co1', 'u1', CAPTION))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  // ── mediaCaptionText: the disclaimer must be on the part that ships WITH the image ───────────
  it('refuses when the media-bearing segment lacks the disclaimer, even though the thread has it', async () => {
    // X posts a thread and attaches the picture to segment 1 only. The 5th argument narrows the
    // disclaimer check to that segment while the 4th still carries the whole thread for the
    // prohibited-phrase pre-screen. Without the guard honouring it, this passes.
    const client = await publishClientFor(APPROVED);
    await expect(
      assertPublishAllowed(client, 'co1', 'u1', `Port fees are up.\n\n${DISCLAIMER}`, 'Port fees are up.'),
    ).rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('…and says WHY: the disclaimer is present, just not on the tweet with the picture', async () => {
    // "does not carry the required disclaimer" would be false on its face here — the operator is
    // looking at the disclaimer in the composer. On X this is the ordinary outcome for any caption
    // over ~200 chars, so the message has to name the real constraint or it is unactionable.
    const client = await publishClientFor(APPROVED);
    await expect(
      assertPublishAllowed(client, 'co1', 'u1', `Port fees are up.\n\n${DISCLAIMER}`, 'Port fees are up.'),
    ).rejects.toMatchObject({ message: expect.stringContaining('posts with the image') });
  });

  it('allows when the media-bearing segment carries it', async () => {
    const client = await publishClientFor(APPROVED);
    const single = `Port fees are up. ${DISCLAIMER}`;
    await expect(assertPublishAllowed(client, 'co1', 'u1', single, single)).resolves.toMatchObject({
      regulated: true,
    });
  });

  it('the publish pre-screen does not block on a phrase that only occurs inside the disclaimer', async () => {
    // Sibling of the submit-side test. Removing `stripDisclaimerTexts` from publish-guard left the
    // WHOLE suite green, so the branch deciding whether a firm's own mandated wording can block its
    // own publish had no coverage at the chokepoint at all.
    activeRuleset = {
      ...DISCLAIMER_RULESET,
      rules: [
        {
          id: 'd1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'required_disclaimer' as const, pattern: null,
          disclaimerText: 'There is no risk-free investment.',
          severity: 'fail' as const, overridable: false, source: 'baseline' as const,
        },
        {
          id: 'pp1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'prohibited_phrase' as const, pattern: 'no risk', disclaimerText: null,
          severity: 'fail' as const, overridable: true, source: 'baseline' as const,
        },
      ],
    };
    const compliant = `${CAPTION}\n\nThere is no risk-free investment.`;
    const client = await publishClientFor({ caption: compliant });
    await expect(assertPublishAllowed(client, 'co1', 'u1', compliant)).resolves.toMatchObject({ regulated: true });
  });

  it('…but the SAME phrase written outside the disclaimer still blocks', async () => {
    // The negative half. Without it the test above would also pass if the strip removed everything.
    activeRuleset = {
      ...DISCLAIMER_RULESET,
      rules: [
        {
          id: 'd1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'required_disclaimer' as const, pattern: null,
          disclaimerText: 'There is no risk-free investment.',
          severity: 'fail' as const, overridable: false, source: 'baseline' as const,
        },
        {
          id: 'pp1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'prohibited_phrase' as const, pattern: 'no risk', disclaimerText: null,
          severity: 'fail' as const, overridable: true, source: 'baseline' as const,
        },
      ],
    };
    const offending = `Our fund carries no risk whatsoever.\n\nThere is no risk-free investment.`;
    const client = await publishClientFor({ caption: offending });
    await expect(assertPublishAllowed(client, 'co1', 'u1', offending))
      .rejects.toMatchObject({ code: 'caption_prohibited' });
  });

  it('a graphic that ALSO carries carousel_copy keeps its caption on the artifact', async () => {
    // The carousel branch used to claim such a row and hand back `graphicCaption: null`, which
    // silently disarmed every caption control while the caption still shipped.
    const row = { ...graphicRow({ caption: CAPTION }), carousel_copy: { caption: 'slides' } };
    const art = await loadPieceArtifact(makeClient({ content_outputs: row }), 'co1');
    expect(art.isGraphic).toBe(true);
    expect(art.graphicCaption).toBe(CAPTION);
  });

  // ── Drift on a re-entrant channel is named as drift ───────────────────────────────────────────
  it('a further channel on a PUBLISHED piece reports ruleset staleness, not a caption defect', async () => {
    // The stale re-queue only fires from `approved` (the transition matrix has no
    // published → in_approval_queue edge). Without this, channel 2 of a multi-channel publish was
    // told its caption was defective — blaming the operator for the caption that was approved.
    const row = graphicRow({ caption: CAPTION });
    const art = await loadPieceArtifact(makeClient({ content_outputs: row }), 'co1');
    const client = makeClient({
      content_outputs: row,
      runs: { client_workspace_id: 'ws1' },
      compliance_workspace_config: { jurisdiction: 'UAE' },
      compliance_pieces: { ...PIECE, status: 'published', current_approval_id: 'appr1' },
      compliance_approvals: {
        approved_artifact_hash: computeArtifactHash(art.hashInput),
        ruleset_snapshot_id: 'snap1',
        superseded_at: null,
      },
      compliance_ruleset_snapshots: { content_hash: 'A-DIFFERENT-HASH' },
    });
    await expect(assertPublishAllowed(client, 'co1', 'u1', CAPTION))
      .rejects.toMatchObject({ code: 'ruleset_stale' });
  });
});

describe('the gate never authors published copy, and never self-blocks on its own disclaimer', () => {
  it('submit REFUSES a graphic with no caption instead of inventing a disclaimer-only one', async () => {
    // `composeDisclosedCaption(null, block)` returns the disclaimer alone, so a caption-less graphic
    // used to leave submit captioned solely with a legal warning — and that also made approve's
    // documented "nothing to disclaim on is a refusal" guard unreachable through the real flow.
    const row = graphicRow({ status: 'completed', image_url: 'https://cdn/x.png' });
    const client = makeClient({
      compliance_pieces: { ...PIECE, status: 'draft' },
      compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
      compliance_workspace_approvers: { id: 'appr-row' },
      content_outputs: row,
    });
    await expect(submitForApproval(client, { pieceId: 'p1', userId: 'creator' }))
      .rejects.toMatchObject({ code: 'graphic_caption_missing' });
    // …and the row is untouched: no caption was manufactured.
    expect((row.infographic_image as Row).caption).toBeUndefined();
  });

  it('submit applies the 2,200-char ceiling, clamping the body and keeping the disclaimer whole', async () => {
    // The helper's own clamp test picks its own `maxChars`, which proves nothing about the GATE —
    // dropping `GRAPHIC_CAPTION_MAX_CHARS` from the call site left the suite fully green. This is
    // the end-to-end assertion: it is the reason `caption-limits.ts` was extracted at all.
    const long = 'x'.repeat(3000);
    const row = graphicRow({ caption: long });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(
      {
        compliance_pieces: { ...PIECE, status: 'draft' },
        compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
        compliance_workspace_approvers: { id: 'appr-row' },
        content_outputs: row,
      },
      { onUpdate: (t, p) => patches.push([t, p]) },
    );

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    const next = patches.filter(([t]) => t === 'content_outputs')[0][1].infographic_image as Row;
    const caption = next.caption as string;
    expect(caption.length).toBeLessThanOrEqual(2200);
    expect(caption).toContain(DISCLAIMER); // the disclaimer is never what gets cut
  });

  it('the advisory scan does not flag a prohibited phrase that only occurs inside the disclaimer', async () => {
    // A firm may mandate a disclaimer whose wording contains a phrase its own ruleset prohibits (the
    // AE-DFSA baseline ships `no risk`, and a firm may raise it to `fail`). Scanning the gate's own
    // injected text would make the piece unpublishable and blame the operator's copy for it.
    activeRuleset = {
      ...DISCLAIMER_RULESET,
      rules: [
        {
          id: 'd1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'required_disclaimer' as const, pattern: null,
          disclaimerText: 'There is no risk-free investment.',
          severity: 'fail' as const, overridable: false, source: 'baseline' as const,
        },
        {
          id: 'p1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'prohibited_phrase' as const, pattern: 'no risk', disclaimerText: null,
          severity: 'fail' as const, overridable: true, source: 'baseline' as const,
        },
      ],
    };
    const row = graphicRow({ caption: CAPTION });
    const client = makeClient({
      compliance_pieces: { ...PIECE, status: 'draft' },
      compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
      compliance_workspace_approvers: { id: 'appr-row' },
      content_outputs: row,
    });
    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    // The caption now literally contains "no risk-free investment" because the gate put it there.
    const written = (row.infographic_image as Row).caption as string;
    expect(written).toContain('no risk-free investment');

    const detail = appendAuditAndTransition.mock.calls.at(-1)?.[1] as {
      detail?: { advisoryReport?: { status?: string; flags?: unknown[] } };
    };
    // Assert on the REAL key. Reading a misspelt one compares `undefined !== 'fail'` and passes
    // whatever the code does — the vacuity this whole review round was about.
    expect(detail?.detail?.advisoryReport).toBeDefined();
    expect(detail?.detail?.advisoryReport?.flags).toEqual([]);
    expect(detail?.detail?.advisoryReport?.status).not.toBe('fail');
  });

  it('…but a NON-graphic still gets the phrase flagged when the operator wrote it', async () => {
    // The strip is graphic-scoped on purpose. On every other format the reserved-key skip already
    // excludes the disclaimer, so stripping there could only remove the OPERATOR's own wording —
    // quietly narrowing the advisory report on formats this change is not about.
    activeRuleset = {
      ...DISCLAIMER_RULESET,
      rules: [
        {
          id: 'd1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'required_disclaimer' as const, pattern: null,
          disclaimerText: 'There is no risk-free investment.',
          severity: 'fail' as const, overridable: false, source: 'baseline' as const,
        },
        {
          id: 'pp1', jurisdiction: 'UAE', format: null, category: null,
          ruleType: 'prohibited_phrase' as const, pattern: 'no risk', disclaimerText: null,
          severity: 'fail' as const, overridable: true, source: 'baseline' as const,
        },
      ],
    };
    // A plain TEXT piece whose editorial body quotes the mandated wording VERBATIM — which is the
    // only text an unconditional strip could remove on a non-graphic. If the body merely contained
    // the phrase without the disclaimer, stripping would be a no-op and this test would pass either
    // way (it did, on the first attempt).
    const row: Row = {
      id: 'co1', run_id: 'r1',
      content: { body: 'Our house view: There is no risk-free investment. Plan accordingly.' },
      carousel_copy: null,
      carousel_structure: null, language: 'en', generated_image_urls: null, hero_image: null,
      infographic_image: null, video_url: null, audio_file: null,
    };
    const client = makeClient({
      compliance_pieces: { ...PIECE, status: 'draft' },
      compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
      compliance_workspace_approvers: { id: 'appr-row' },
      content_outputs: row,
    });
    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    const detail = appendAuditAndTransition.mock.calls.at(-1)?.[1] as {
      detail?: { advisoryReport?: { status?: string } };
    };
    expect(detail?.detail?.advisoryReport?.status).toBe('fail');
  });
});

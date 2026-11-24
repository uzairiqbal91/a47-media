/**
 * ENG-451 — a regulated CAROUSEL's caption is disclaimer-scanned, and cannot ship without it.
 *
 * Every assertion here failed before ENG-451, because all three caption controls were gated on
 * `art.isGraphic` — a SHAPE test (`content === 'INFOGRAPHIC_FORMAT' || infographic_image.caption`)
 * wearing the docblock of a hazard-presence test. A carousel carries the identical hazard: a caption
 * that ships beside the media and that the approved-artifact hash does not bind, because five of the
 * six publish surfaces take it from the request body. `isGraphic` is false for a carousel, so submit
 * never composed, approve never refused, and the publish chokepoint skipped entirely.
 *
 * `publish-guard.ts` asserted the opposite — "for a carousel the disclaimer rides in the rendered
 * slides, not the caption". Nothing implemented it: the block injected at submit lands on
 * `carousel_copy.__compliance_disclaimer`, and no renderer reads that key.
 *
 * The asymmetry these tests pin down is deliberate and load-bearing. A graphic's caption is its
 * ENTIRE published text, so a missing one is refused at submit and at approve. A carousel's is
 * optional commentary beside slides that carry their own copy — 933 of 1101 carousels in production
 * have none — so refusing there would block ~85% of them. The publish chokepoint refuses either way,
 * because by then "no caption anywhere" means nothing carries the disclaimer.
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

function makeClient(rows: Record<string, Row | Row[] | null>, opts: { onUpdate?: (t: string, p: Row) => void; beforeCopyWrite?: () => void } = {}) {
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
        return resolve({ data: list, error: null, count: list.length });
      },
    };
    return builder;
  };
  // ENG-2325 — `write_carousel_copy`, as the database does it.
  const rpc = vi.fn(async (name: string, args: Row) => {
    if (name !== 'write_carousel_copy') return { data: null, error: null };
    opts.beforeCopyWrite?.();
    const row = rows.content_outputs as Row;
    const saved = (row.carousel_copy ?? {}) as Row;
    if (args.p_caption_from != null && (saved.caption ?? '') !== args.p_caption_from) return { data: false, error: null };
    const copy = args.p_caption_from == null && 'caption' in saved
      ? { ...(args.p_copy as Row), caption: saved.caption }
      : args.p_copy as Row;
    opts.onUpdate?.('content_outputs', { carousel_copy: copy });
    row.carousel_copy = copy;
    return { data: true, error: null };
  });
  return { from: make, rpc } as any;
}

const PIECE = {
  id: 'p1', client_workspace_id: 'ws1', content_output_id: 'co1',
  created_by: 'creator', last_editor_id: null as string | null,
  status: 'in_approval_queue', language: 'en', version: 1, current_approval_id: null,
};

const CAPTION = 'Port fees jump 40% across Gulf terminals.';
const SLIDES = [{ headline: 'Port fees jump 40%', body: 'Across every Gulf terminal.' }];

/** A carousel row. `caption: null` is the ORDINARY case — 933 of 1101 production carousels. */
function carouselRow(carouselCopy: Row): Row {
  return {
    id: 'co1', run_id: 'r1', content: 'CAROUSEL_FORMAT', carousel_copy: carouselCopy,
    carousel_structure: { slides: SLIDES }, language: 'en',
    generated_image_urls: ['https://cdn/s1.png'], hero_image: null,
    video_url: null, audio_file: null,
  };
}

function textRow(): Row {
  return {
    id: 'co1', run_id: 'r1', content: { body: 'An ordinary article.' }, carousel_copy: null,
    carousel_structure: null, language: 'en', generated_image_urls: null, hero_image: null,
    video_url: null, audio_file: null,
  };
}

const INJECTED_BLOCK = buildDisclaimerBlock(DISCLAIMER_RULESET.rules, 'snap1');

const submitRows = (row: Row) => ({
  compliance_pieces: { ...PIECE, status: 'draft' },
  compliance_workspace_config: { jurisdiction: 'UAE', brand_pack_ready: true },
  compliance_workspace_approvers: { id: 'appr-row' },
  content_outputs: row,
});

const approverRows = (row: Row) => ({
  compliance_pieces: { ...PIECE, created_by: 'creator', last_editor_id: null },
  // `approvePiece` resolves the approver's display name and refuses rather than record "Unknown".
  publishers: { display_name: 'Approver', name: null, is_staff: true },
  compliance_workspace_approvers: { id: 'appr-row' },
  compliance_workspace_config: { jurisdiction: 'UAE' },
  content_outputs: row,
});

beforeEach(() => {
  activeRuleset = DISCLAIMER_RULESET;
  appendAuditAndTransition.mockClear();
  createRulesetSnapshot.mockClear();
});

describe('the artifact names the hazard, not the shape', () => {
  it('a carousel carries a publishable caption and exposes it', async () => {
    const art = await loadPieceArtifact(makeClient({ content_outputs: carouselRow({ caption: CAPTION, slides: SLIDES }) }), 'co1');
    expect(art.carriesPublishableCaption).toBe(true);
    expect(art.publishableCaption).toBe(CAPTION);
  });

  it('a caption-less carousel still CARRIES a caption slot — the hazard is the shape, the value is not', async () => {
    const art = await loadPieceArtifact(makeClient({ content_outputs: carouselRow({ slides: SLIDES }) }), 'co1');
    expect(art.carriesPublishableCaption).toBe(true);
    expect(art.publishableCaption).toBeNull();
  });

  it('an empty-string caption reads as absent, never as "a caption that ships blank"', async () => {
    const art = await loadPieceArtifact(makeClient({ content_outputs: carouselRow({ caption: '   ', slides: SLIDES }) }), 'co1');
    expect(art.publishableCaption).toBeNull();
  });

  it('a text piece carries no caption beside its media, so the controls stay off it', async () => {
    const art = await loadPieceArtifact(makeClient({ content_outputs: textRow() }), 'co1');
    expect(art.carriesPublishableCaption).toBe(false);
    expect(art.publishableCaption).toBeNull();
  });
});

describe('submit — the disclaimer is composed into the carousel caption', () => {
  it('appends it to the caption and keeps the slide copy', async () => {
    const row = carouselRow({ caption: CAPTION, slides: SLIDES });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(submitRows(row), { onUpdate: (t, p) => patches.push([t, p]) });

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    const written = patches.filter(([t]) => t === 'content_outputs');
    expect(written).toHaveLength(1);
    expect(Object.keys(written[0][1])).toEqual(['carousel_copy']);

    const next = written[0][1].carousel_copy as Row;
    expect(next[COMPLIANCE_DISCLAIMER_KEY]).toMatchObject({ kind: 'compliance_disclaimer' });
    expect(next.caption).toContain(CAPTION);
    expect(next.caption).toContain(DISCLAIMER);
    // The slides are the approved artifact; composing a caption must not disturb them.
    expect(next.slides).toEqual(SLIDES);
  });

  it('ENG-2325 — a caption edited while it is being submitted is never overwritten: submit again', async () => {
    const row = carouselRow({ caption: CAPTION, slides: SLIDES });
    const client = makeClient(submitRows(row), {
      beforeCopyWrite: () => { (row.carousel_copy as Row).caption = 'Edited meanwhile.'; },
    });
    await expect(submitForApproval(client, { pieceId: 'p1', userId: 'creator' })).rejects.toMatchObject({ code: 'caption_changed' });
    expect(row.carousel_copy).toEqual({ caption: 'Edited meanwhile.', slides: SLIDES });
    expect(appendAuditAndTransition).not.toHaveBeenCalled();

    // The second submit reads the edited caption and adds the disclaimer to it.
    const again = makeClient(submitRows(row));
    await submitForApproval(again, { pieceId: 'p1', userId: 'creator' });
    expect((row.carousel_copy as Row).caption).toBe(`Edited meanwhile.\n${DISCLAIMER}`);
  });

  it('is idempotent — a second submit does not stack a second copy', async () => {
    const row = carouselRow({
      caption: `${CAPTION}\n\n${DISCLAIMER}`, slides: SLIDES, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK,
    });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(submitRows(row), { onUpdate: (t, p) => patches.push([t, p]) });

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    expect(patches.filter(([t]) => t === 'content_outputs')).toHaveLength(0);
  });

  it('does NOT refuse a caption-less carousel — that rule is graphic-only, and 85% of carousels have no caption', async () => {
    const row = carouselRow({ slides: SLIDES });
    const client = makeClient(submitRows(row));
    await expect(submitForApproval(client, { pieceId: 'p1', userId: 'creator' })).resolves.toBeDefined();
  });

  it('and authors nothing into a caption that does not exist — the gate never writes published copy', async () => {
    const row = carouselRow({ slides: SLIDES });
    const patches: Array<[string, Row]> = [];
    const client = makeClient(submitRows(row), { onUpdate: (t, p) => patches.push([t, p]) });

    await submitForApproval(client, { pieceId: 'p1', userId: 'creator' });

    const written = patches.filter(([t]) => t === 'content_outputs');
    // The structured block is still recorded; the caption key is not invented.
    const next = written[0]?.[1].carousel_copy as Row | undefined;
    expect(next?.[COMPLIANCE_DISCLAIMER_KEY]).toMatchObject({ kind: 'compliance_disclaimer' });
    expect(next?.caption ?? null).toBeNull();
  });
});

describe('approve — a carousel caption without its disclaimer is not approvable', () => {
  it('refuses when the caption lacks it', async () => {
    const client = makeClient(approverRows(carouselRow({ caption: CAPTION, slides: SLIDES, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK })));
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' }))
      .rejects.toMatchObject({ code: 'disclaimer_invalid' });
  });

  it('allows one that carries it', async () => {
    const client = makeClient(approverRows(carouselRow({
      caption: `${CAPTION}\n\n${DISCLAIMER}`, slides: SLIDES, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK,
    })));
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' })).resolves.toBeDefined();
  });

  it('does NOT refuse a caption-less carousel — it is caught at publish, where it can still be fixed', async () => {
    const client = makeClient(approverRows(carouselRow({ slides: SLIDES, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK })));
    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' })).resolves.toBeDefined();
  });
});

describe('publish — the binding control, on the caption ACTUALLY being posted', () => {
  async function publishClientFor(carouselCopy: Row) {
    const row = carouselRow(carouselCopy);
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

  const APPROVED = { caption: `${CAPTION}\n\n${DISCLAIMER}`, slides: SLIDES, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK };

  it('refuses a request caption with the disclaimer deleted, even though the STORED one carries it', async () => {
    // THE bug. Before ENG-451 this published cleanly: `isGraphic` was false, so the whole check was
    // skipped and the operator's retyped caption shipped with no disclaimer at all.
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1', CAPTION))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('allows a request caption that carries it', async () => {
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1', `${DISCLAIMER}\n\nPort fees are up.`))
      .resolves.toMatchObject({ regulated: true });
  });

  it('refuses a caption-less carousel that ships no caption either — nothing carries the disclaimer', async () => {
    // Submit and approve both let this through by design. This is the one place it is caught, and
    // the reason the publish control alone keys on the SLOT rather than on the stored value.
    const client = await publishClientFor({ slides: SLIDES, [COMPLIANCE_DISCLAIMER_KEY]: INJECTED_BLOCK });
    await expect(assertPublishAllowed(client, 'co1', 'u1'))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('refuses an EMPTY request caption rather than falling back to the stored one', async () => {
    // Presence, not truthiness: '' means "this surface will post an empty caption", which carries
    // no disclaimer. The truthiness form silently substituted the stored caption and cleared it.
    const client = await publishClientFor(APPROVED);
    await expect(assertPublishAllowed(client, 'co1', 'u1', ''))
      .rejects.toMatchObject({ code: 'caption_missing_disclaimer' });
  });

  it('a workspace whose ruleset no longer resolves refuses rather than shipping unscanned', async () => {
    const client = await publishClientFor(APPROVED);
    loadResolvedRuleset.mockResolvedValueOnce(null as any);
    await expect(assertPublishAllowed(client, 'co1', 'u1', `${CAPTION}\n\n${DISCLAIMER}`))
      .rejects.toMatchObject({ code: 'caption_unscannable' });
  });
});

/**
 * ENG-393 — submitting a regulated TEXT piece must never reduce the stored article.
 *
 * `loadPieceArtifact`'s generic branch built its scan target as
 *   `data.content && typeof data.content === 'object' ? data.content : {}`
 * and `persistScanContent` writes that object straight over the `content` column. A body stored as
 * a bare markdown string — a shape `resolveArticleBody` fully supports — therefore fell through to
 * `{}`, and the first submit replaced the entire article with a lone disclaimer key.
 *
 * This is the same defect ENG-185 caught for the GRAPHIC sentinel and fixed with its own branch
 * (`gate.ts`: "the generic branch below would have handed `persistScanContent` the `content` column
 * and overwritten the sentinel"). The generic branch kept the hole for real prose.
 *
 * The invariant these tests pin is one sentence: **submit never reduces the body.**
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

const loadResolvedRuleset = vi.fn(async (..._a: any[]) => DISCLAIMER_RULESET);
const hashResolvedRules = vi.fn((..._a: any[]) => 'RHASH');
const createRulesetSnapshot = vi.fn(async (..._a: any[]) => ({ id: 'snap1', contentHash: 'RHASH' }));
vi.mock('@/lib/compliance/ruleset-store', () => ({
  loadResolvedRuleset: (...a: unknown[]) => loadResolvedRuleset(...a),
  hashResolvedRules: (...a: unknown[]) => hashResolvedRules(...a),
  createRulesetSnapshot: (...a: unknown[]) => createRulesetSnapshot(...a),
}));

import { submitForApproval } from '@/lib/compliance/gate';
import { COMPLIANCE_DISCLAIMER_KEY } from '@/lib/compliance/disclaimers';
import { resolveArticleBody } from '@/lib/content/article-body';
import type { ResolvedRuleset } from '@/lib/compliance/ruleset';

type Row = Record<string, unknown>;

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

const PROSE = '## Gulf ports\n\nPort fees jumped 40% across Gulf terminals this quarter.\n\nAnalysts expect the increase to hold.';

/** A TEXT row: no carousel, no graphic, no video, no audio → the generic branch. */
function textRow(content: unknown): Row {
  return {
    id: 'co1', run_id: 'r1', content, carousel_copy: null,
    carousel_structure: null, language: 'en', generated_image_urls: null, hero_image: null,
    infographic_image: null, video_url: null, audio_file: null,
  };
}

async function submit(content: unknown) {
  const row = textRow(content);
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
  return { patches: patches.filter(([t]) => t === 'content_outputs'), row };
}

beforeEach(() => {
  appendAuditAndTransition.mockClear();
  createRulesetSnapshot.mockClear();
});

describe('submit never reduces a string-bodied article (ENG-393)', () => {
  it('KEEPS the prose — the article is still readable after the disclaimer lands', async () => {
    const { patches } = await submit(PROSE);

    expect(patches).toHaveLength(1);
    const written = patches[0][1].content;

    // The one assertion that matters: the article survived, and every reader can still find it.
    expect(resolveArticleBody(written)?.body).toBe(PROSE);
    // …and it is genuinely the prose, not a truthy stub that happens to resolve.
    expect(JSON.stringify(written)).toContain('Port fees jumped 40%');
  });

  it('still attaches the disclaimer block — preserving the body did not disarm the gate', async () => {
    const { patches } = await submit(PROSE);
    const written = patches[0][1].content as Row;
    expect(written[COMPLIANCE_DISCLAIMER_KEY]).toMatchObject({ kind: 'compliance_disclaimer' });
  });

  it('an OBJECT-bodied piece is written exactly as before — no shape churn', async () => {
    const objectContent = { content: { body: PROSE }, headline: 'Gulf ports' };
    const { patches } = await submit(objectContent);
    const written = patches[0][1].content as Row;

    expect(resolveArticleBody(written)?.body).toBe(PROSE);
    // Sibling keys survive untouched — the disclaimer is added, nothing is replaced.
    expect(written.headline).toBe('Gulf ports');
    expect(written[COMPLIANCE_DISCLAIMER_KEY]).toMatchObject({ kind: 'compliance_disclaimer' });
  });

  it('a row with no content at all writes no prose and invents none', async () => {
    const { patches } = await submit(null);
    const written = patches[0][1].content as Row;
    expect(resolveArticleBody(written)).toBeNull();
    expect(written[COMPLIANCE_DISCLAIMER_KEY]).toMatchObject({ kind: 'compliance_disclaimer' });
  });

  it('REFUSES a format marker rather than wrapping or overwriting it', async () => {
    // Genuinely reachable: the ladder claims a carousel with `data.content === 'CAROUSEL_FORMAT'`,
    // an EXACT match, so a whitespace-padded marker is classified `text` and lands in the generic
    // branch. Wrapping it would break the very equality test that classifies the row, and writing
    // over it is the ENG-185 disaster. `isFormatSentinel` trims, so this arm catches it.
    await expect(submit('  CAROUSEL_FORMAT  ')).rejects.toThrow(/format marker/i);
  });
});

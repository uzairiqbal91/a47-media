/**
 * Single publish chokepoint (U6 / R1, R3, R9, KTD7) — the one helper EVERY publish route calls
 * FIRST. It is the structural defense against the single-owner→multi-party gate bypass: a
 * regulated piece may not publish via ANY route without a valid independent approval, an
 * unchanged artifact, and a fresh ruleset.
 *
 * Regulated-ness DERIVES from the workspace jurisdiction (resolved server-side from the
 * content_output's run), never from the request. For non-regulated content this is a strict
 * no-op so the existing publish flow is unchanged.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { assertChainHealthyForPublish } from './audit-store';
import { runAdvisoryCheck } from './check';
import {
  type CompliancePiece,
  computeArtifactHash,
  isRegulatedVideoUnsupported,
  loadPiece,
  loadPieceArtifact,
  REGULATED_VIDEO_BLOCK_MESSAGE,
} from './gate';
import { appendAuditAndTransition } from './audit-store';
import { requiredDisclaimers } from './disclaimers';
import { captionCarriesDisclaimers, stripDisclaimerTexts } from './graphic-caption';
import type { ResolvedRuleset } from './ruleset';
import { hashResolvedRules, loadResolvedRuleset } from './ruleset-store';

type DbClient = SupabaseClient<any, any, any>;

// 'published' is publishable too: an additional approved channel may publish after a prior channel
// already rolled the piece up to 'published' (sequential multi-channel). Re-entry is hash-guarded.
const PUBLISHABLE_STATES = new Set(['approved', 'publishing', 'partially_published', 'publish_failed', 'published']);

export class PublishBlockedError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PublishBlockedError';
    this.code = code;
  }
}

export interface PublishClearance {
  regulated: boolean;
  piece?: CompliancePiece;
  workspaceId?: string;
  jurisdiction?: string;
}

async function resolveWorkspace(client: DbClient, contentOutputId: string): Promise<{ workspaceId: string | null; jurisdiction: string | null }> {
  const { data: output } = await client.from('content_outputs').select('run_id').eq('id', contentOutputId).maybeSingle();
  if (!output?.run_id) return { workspaceId: null, jurisdiction: null };
  const { data: run } = await client.from('runs').select('client_workspace_id').eq('id', output.run_id).maybeSingle();
  const workspaceId = (run?.client_workspace_id as string) ?? null;
  if (!workspaceId) return { workspaceId: null, jurisdiction: null };
  const { data: cfg } = await client
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle();
  return { workspaceId, jurisdiction: (cfg?.jurisdiction as string) ?? null };
}

/**
 * Gate a publish of `contentOutputId`. Returns {regulated:false} (proceed normally) for
 * non-regulated content; for regulated content it throws PublishBlockedError unless the piece is
 * approved (or retryable), the artifact hash matches the approval, and the ruleset is fresh. A
 * stale ruleset re-queues the piece for re-approval (and still refuses this publish).
 */
export async function assertPublishAllowed(
  client: DbClient,
  contentOutputId: string,
  actorId: string,
  captionText?: string | null,
  /**
   * The portion of `captionText` that ships ALONGSIDE THE MEDIA, when a surface splits the caption.
   * Only X does: it posts a thread, and `body.media` rides the first segment only, so a graphic's
   * disclaimer sitting in segment 2 is a reply to the picture rather than a caption on it.
   *
   * Deliberately a SECOND input rather than a replacement for `captionText`: the prohibited-phrase
   * pre-screen must still see the WHOLE thread (narrowing it would stop catching a banned phrase in
   * segment 2), while the disclaimer check must see only what accompanies the image. Defaults to
   * `captionText`, so every non-splitting surface is unchanged.
   */
  mediaCaptionText?: string | null,
): Promise<PublishClearance> {
  const { workspaceId, jurisdiction } = await resolveWorkspace(client, contentOutputId);

  // Look up the piece FIRST. Regulated-ness = (a compliance piece exists) OR (the workspace has a
  // jurisdiction). Clearing the workspace jurisdiction AFTER a piece exists must NOT fail the gate
  // open — once content was regulated, its piece keeps enforcing regardless of later config drift.
  const { data: pieceRow } = await client
    .from('compliance_pieces')
    .select('id, client_workspace_id, content_output_id, created_by, last_editor_id, status, language, version, current_approval_id')
    .eq('content_output_id', contentOutputId)
    .maybeSingle();

  if (!pieceRow && !jurisdiction) return { regulated: false }; // truly non-regulated — strict no-op

  const piece = pieceRow as CompliancePiece | null;
  const effWorkspaceId = piece?.client_workspace_id ?? workspaceId;
  if (!effWorkspaceId) {
    throw new PublishBlockedError('no_compliance_piece', 'regulated content has no resolvable workspace binding');
  }

  // Fail-closed: a broken audit chain blocks publishes for the workspace (P0). Throws.
  await assertChainHealthyForPublish(client, effWorkspaceId);

  if (!piece) {
    // jurisdiction configured but no piece → fail-closed (laundering / intake gap).
    throw new PublishBlockedError('no_compliance_piece', 'regulated content has no compliance piece — cannot publish');
  }

  if (!PUBLISHABLE_STATES.has(piece.status)) {
    throw new PublishBlockedError('not_approved', `piece is ${piece.status}; an independent approval is required before publishing`);
  }
  if (!piece.current_approval_id) {
    throw new PublishBlockedError('no_approval', 'no live approval record');
  }

  const { data: approval } = await client
    .from('compliance_approvals')
    .select('approved_artifact_hash, ruleset_snapshot_id, superseded_at')
    .eq('id', piece.current_approval_id)
    .maybeSingle();
  if (!approval || approval.superseded_at) {
    throw new PublishBlockedError('no_approval', 'the approval has been superseded (edited after approval)');
  }

  const art = await loadPieceArtifact(client, contentOutputId);

  // Fail-closed backstop (#264): a regulated video piece must never publish until content-addressed
  // video identity lands — video_url is excluded from the hash, so the check below cannot bind the
  // served bytes. Catches any piece approved before the submit/approve guards existed. Gate on
  // hasVideo too: a dual-populated output (carousel_copy + video_url) derives format='carousel' but
  // still ships unhashed video, so format alone would let it slip past this backstop.
  if (isRegulatedVideoUnsupported(art.format) || art.hasVideo) {
    throw new PublishBlockedError('regulated_video_unsupported', REGULATED_VIDEO_BLOCK_MESSAGE);
  }

  // R3 / AE7: a re-render or edit since approval (different bytes) must refuse, not ship.
  const currentHash = computeArtifactHash(art.hashInput);
  if (currentHash !== approval.approved_artifact_hash) {
    throw new PublishBlockedError('hash_mismatch', 'artifact changed since approval — refuse to ship divergent bytes');
  }

  // Resolve the in-force ruleset once (config not cleared) for the caption pre-screen + stale check.
  let resolved: ResolvedRuleset | null = null;
  if (jurisdiction) resolved = await loadResolvedRuleset(client, effWorkspaceId, jurisdiction);

  // R2/R3: pre-screen the to-be-published social caption/commentary. The caption is supplied at
  // publish time (request body) and is NOT part of the approved-artifact hash — so without this a
  // regulated piece could ship a non-compliant caption ("guaranteed returns") alongside
  // approved-clean slides.
  //
  // ENG-451 removed a claim that stood here: "for a carousel the disclaimer rides in the rendered
  // slides, not the caption". Nothing implemented it. The block injected at submit lands on
  // `carousel_copy.__compliance_disclaimer` and NO renderer reads that key — slide copy is fixed at
  // generation, long before submit injects. It was the sentence that justified skipping this work.
  // Block on a 'fail'-severity prohibited phrase. ('warn' still ships — the advisory-only model.)
  //
  // ENG-185: for a graphic the shipping caption now CONTAINS the mandated disclaimer, so scan the
  // editorial remainder — otherwise a firm whose disclaimer wording matches a phrase its own ruleset
  // prohibits gets a `caption_prohibited` refusal for text the gate itself injected.
  if (captionText && captionText.trim() && jurisdiction && resolved) {
    const screened = art.carriesPublishableCaption
      ? stripDisclaimerTexts(
          captionText,
          requiredDisclaimers(resolved, { jurisdiction, format: art.format, category: null }),
        )
      : captionText;
    const report = runAdvisoryCheck(screened, resolved, { jurisdiction, format: art.format, category: null });
    if (report.status === 'fail') {
      const phrases = Array.from(new Set(report.flags.filter((f) => f.severity === 'fail').map((f) => f.match)));
      throw new PublishBlockedError(
        'caption_prohibited',
        `the social caption contains a prohibited phrase (${phrases.join(', ')}) — cannot publish a regulated piece with non-compliant caption text`,
      );
    }
  }

  // R3 / KTD4: ANY ruleset change since approval re-queues for re-approval (don't ship stale).
  // We compare the pinned snapshot's content hash against the currently-resolved ruleset — this
  // catches a newly-added prohibited-phrase rule or a tightened rule, not just a disclaimer-text
  // drift (a disclaimer-only check would let a fresh prohibited-phrase rule ship unenforced).
  // Only runs when the workspace still has a resolvable jurisdiction (config not cleared).
  //
  // Drift is computed for EVERY publishable state, but only `approved` is re-queued (the transition
  // matrix has no published/partially_published → in_approval_queue edge, and adding one would change
  // R9 multi-channel re-entry for every format). The re-entrant states still need to KNOW, so the
  // graphic caption check below can name drift as drift instead of blaming the operator's caption.
  let rulesetDrifted = false;
  if (jurisdiction && resolved) {
    const currentRulesetHash = hashResolvedRules(resolved);
    const { data: snap } = await client
      .from('compliance_ruleset_snapshots')
      .select('content_hash')
      .eq('id', approval.ruleset_snapshot_id)
      .maybeSingle();
    const pinnedRulesetHash = (snap?.content_hash as string) ?? null;
    rulesetDrifted = !!pinnedRulesetHash && pinnedRulesetHash !== currentRulesetHash;
  }
  if (piece.status === 'approved' && jurisdiction && resolved) {
    if (rulesetDrifted) {
      await appendAuditAndTransition(client, {
        clientWorkspaceId: effWorkspaceId,
        compliancePieceId: piece.id,
        expectedVersion: piece.version,
        newStatus: 'in_approval_queue',
        action: 'requeue_stale_ruleset',
        actorId,
        detail: { reason: 'ruleset changed since approval' },
      });
      throw new PublishBlockedError('ruleset_stale', 'ruleset changed since approval — re-queued for re-approval');
    }
  }

  // ENG-185 / R1: a regulated piece must not ship a caption that lacks its required disclaimers.
  //
  // This is the binding control, and it deliberately does NOT trust what we stored. Five of the six
  // publish surfaces take the caption from the request body, so the operator can retype or delete
  // anything the gate injected at submit — the approved-artifact hash binds the stored row, not
  // the string in this request. What is checked here is the caption that is ABOUT TO SHIP.
  //
  // FAIL CLOSED, in both directions:
  //   - no resolvable ruleset (jurisdiction cleared after the piece was created) → we cannot derive
  //     what is required, so we refuse rather than publish an unscanned regulated caption;
  //   - no caption at all → nothing carries the disclaimer, which is a refusal, not an exemption.
  //
  // `art.publishableCaption` is the fallback for the two surfaces that pass no caption of their own
  // (the agent's publish_content and the content-feed dry run): they are not overriding the caption,
  // so the stored one is what would ship, and checking it is honest rather than vacuous.
  //
  // ENG-451: this is THE BINDING CONTROL, and it is the one place keyed on
  // `carriesPublishableCaption` rather than on the caption's presence. Submit and approve both let a
  // caption-less carousel through — refusing there would block ~85% of carousels, which carry no
  // caption by design. Here there is no such escape: if nothing is about to ship carrying the
  // disclaimer, that is a refusal, not an exemption. Before ENG-451 a carousel skipped the whole
  // check because the control was keyed on the (since retired) infographic shape.
  //
  // LAST, deliberately: a ruleset that gained a disclaimer since approval is staleness, and the
  // re-queue above is the actionable answer to it. Running this first would report the same drift as
  // a caption defect and leave the piece sitting in 'approved' with nothing prompting a re-approval.
  if (art.carriesPublishableCaption) {
    if (!resolved) {
      throw new PublishBlockedError(
        'caption_unscannable',
        "the workspace has no resolvable compliance ruleset, so the caption cannot be checked for required disclaimers — refusing to publish",
      );
    }
    const required = requiredDisclaimers(resolved, {
      jurisdiction: resolved.jurisdiction,
      format: art.format,
      category: null,
    });
    if (required.length > 0) {
      // Discriminate on PRESENCE, never on truthiness. `''` is not "this surface passed no caption",
      // it is "this surface will post an empty caption" — and an empty post carries no disclaimer.
      // The truthiness form silently substituted the STORED caption and cleared the publish: an
      // operator who cleared the composer box shipped an image with no disclaimer while the audit
      // trail recorded a clean clearance. `extractCaption` returns '' for a graphic, and
      // UnifiedPostModal omits `text` entirely when the box is empty, so this was the ordinary path,
      // not a crafted request. The two surfaces that genuinely pass nothing (the agent's
      // publish_content and the content-feed dry run) call with three arguments and still fall back.
      // `mediaCaptionText` narrows this to the part that accompanies the image where a surface
      // splits the caption (X's thread). It defaults to `captionText`, so every other surface is
      // unchanged — and `undefined` still means "this surface passed no caption of its own".
      const shippedFull = captionText === undefined || captionText === null ? art.publishableCaption : captionText;
      const shipped = mediaCaptionText === undefined || mediaCaptionText === null ? shippedFull : mediaCaptionText;
      const check = captionCarriesDisclaimers(shipped, required);
      if (!check.ok) {
        // A re-entrant channel (published / partially_published / publish_failed) never reached the
        // re-queue above, so a disclaimer the ruleset gained AFTER approval would arrive here looking
        // like a caption defect — blaming the operator for a caption that is exactly what was
        // approved, with no remediation they can perform. Name the real cause.
        if (rulesetDrifted) {
          throw new PublishBlockedError(
            'ruleset_stale',
            'ruleset changed since approval — this piece must be re-approved before publishing to a further channel',
          );
        }
        // The caption DOES carry the disclaimer — it just did not land on the part that ships with
        // the image. Saying "does not carry the required disclaimer" here would be false on its face:
        // the operator is looking at the disclaimer in the composer. On X this is the ordinary
        // outcome for any caption over roughly 200 characters, because a 280-char tweet cannot hold
        // both the copy and the notice, so the message has to name the real constraint.
        if (mediaCaptionText != null && captionCarriesDisclaimers(shippedFull, required).ok) {
          throw new PublishBlockedError(
            'caption_missing_disclaimer',
            `the required disclaimer (${check.missing.join('; ')}) is in the caption but not in the part that posts with the image — on X the caption is split into a thread and only the first tweet carries the picture. A blank line starts a new tweet, and so does exceeding 280 characters: remove any blank line from the caption and shorten it so the copy and the disclaimer fit in one tweet.`,
          );
        }
        throw new PublishBlockedError(
          'caption_missing_disclaimer',
          `the caption does not carry the required disclaimer (${check.missing.join('; ')}) — cannot publish a regulated graphic without it`,
        );
      }
    }
  }

  return { regulated: true, piece, workspaceId: effWorkspaceId, jurisdiction: jurisdiction ?? undefined };
}

/** Map a publish-guard error to an HTTP response shape (framework-agnostic). */
export function publishBlockedToHttp(e: unknown): { status: number; body: { error: string; code?: string } } | null {
  if (e instanceof PublishBlockedError) {
    const conflictCodes = new Set([
      'hash_mismatch',
      'ruleset_stale',
      'not_approved',
      'caption_prohibited',
      // ENG-185 — both are "this caption, in this state, cannot ship", i.e. a state conflict the
      // operator resolves by fixing the caption. Same 409 class as caption_prohibited.
      'caption_missing_disclaimer',
      'caption_unscannable',
      'regulated_video_unsupported',
    ]);
    const status = conflictCodes.has(e.code) ? 409 : 403;
    return { status, body: { error: e.message, code: e.code } };
  }
  if (e instanceof Error && /chain verification failed/i.test(e.message)) {
    return { status: 409, body: { error: e.message, code: 'audit_chain_broken' } };
  }
  return null;
}

export { loadPiece };

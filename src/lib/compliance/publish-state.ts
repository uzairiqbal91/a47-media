/**
 * Per-channel → piece-level publish rollup (U6 / R9). content_output_posts stays the per-platform
 * source of truth (the publishing route and gate implementations); this derives the piece-level rollup
 * (published / partially_published / publish_failed) and applies it through the gate RPC, so the
 * rollup transition is itself audited. Retry re-posts only the failed channels and re-rolls up
 * WITHOUT re-approval (the approval + artifact hash are unchanged).
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { appendAuditAndTransition } from './audit-store';
import { type CompliancePiece, GateError, loadPiece } from './gate';
import { PublishBlockedError } from './publish-guard';
import { deletePlatformPost } from '@/lib/social/platform-delete';

type DbClient = SupabaseClient<any, any, any>;

const SUCCESS = new Set(['completed']);
const FAILED = new Set(['failed']);

async function pieceForOutput(client: DbClient, contentOutputId: string): Promise<CompliancePiece | null> {
  const { data } = await client
    .from('compliance_pieces')
    .select('id, client_workspace_id, content_output_id, created_by, last_editor_id, status, language, version, current_approval_id')
    .eq('content_output_id', contentOutputId)
    .maybeSingle();
  return (data as CompliancePiece) ?? null;
}

/**
 * The states a publish may start from. 'published' is included so a later additional channel can
 * re-enter publishing (R9) under the same hash-guarded approval; already-completed channels are not
 * re-posted by the per-platform routes.
 */
const PUBLISHABLE = new Set(['approved', 'partially_published', 'publish_failed', 'published']);

/**
 * Move a regulated piece into `publishing` at the start of a publish (or a retry of failed
 * channels). A no-op when it is already publishing. Returns the piece (or null if the content is
 * not a regulated piece).
 *
 * ENG-2338 — any other state REFUSES. Both callers run this straight after `assertPublishAllowed`
 * passed, so a piece found in `draft` (or any state a publish cannot start from) had its approval
 * withdrawn in between. Returning quietly let the post go out with the approved words and left the
 * piece a draft with a live post that could not be retracted. Nothing has been sent at this point, so
 * the refusal strands nothing; both routes map `PublishBlockedError` to the 409 `not_approved` gives.
 *
 * `cleared` is the piece the guard checked. A different approval now (withdrawn and approved again in
 * between) refuses too, since the guard checked the old one's hash and caption; and a withdrawal that
 * lands between this read and the transition (the RPC's stale-version error) refuses the same way.
 */
export async function beginPublishing(
  client: DbClient,
  contentOutputId: string,
  actorId: string | null,
  cleared?: Pick<CompliancePiece, 'current_approval_id'> | null,
): Promise<CompliancePiece | null> {
  const piece = await pieceForOutput(client, contentOutputId);
  if (!piece) return null;
  if (piece.status === 'publishing') return piece;
  if (!PUBLISHABLE.has(piece.status)) throw withdrawn(`piece is ${piece.status}`);
  if (cleared && cleared.current_approval_id !== piece.current_approval_id) {
    throw withdrawn('the approval changed after it was checked');
  }

  try {
    await appendAuditAndTransition(client, {
      clientWorkspaceId: piece.client_workspace_id,
      compliancePieceId: piece.id,
      expectedVersion: piece.version,
      newStatus: 'publishing',
      action: 'publish_start',
      actorId,
      detail: { from: piece.status },
    });
  } catch (error) {
    if (/stale compliance piece/i.test(error instanceof Error ? error.message : String(error))) {
      throw withdrawn('the piece changed while publishing was starting');
    }
    throw error;
  }
  return { ...piece, status: 'publishing', version: piece.version + 1 };
}

function withdrawn(why: string): PublishBlockedError {
  return new PublishBlockedError(
    'not_approved',
    `${why}; its approval was withdrawn before publishing started, so nothing was posted`,
  );
}

/** Latest content_output_posts row per platform. */
async function latestPerPlatform(client: DbClient, contentOutputId: string): Promise<Array<{ platform: string; status: string }>> {
  const { data } = await client
    .from('content_output_posts')
    .select('platform, status, updated_at')
    .eq('content_output_id', contentOutputId)
    .order('updated_at', { ascending: false });
  const seen = new Map<string, string>();
  for (const row of data ?? []) {
    if (!seen.has(row.platform)) seen.set(row.platform, row.status);
  }
  return Array.from(seen.entries()).map(([platform, status]) => ({ platform, status }));
}

export interface RollupResult {
  applied: boolean;
  status?: 'published' | 'partially_published' | 'publish_failed';
  pending?: number;
  channels?: Array<{ platform: string; status: string }>;
}

/** Pure rollup classification (R9). null rollup ⇒ wait (no channels yet, or some still uploading). */
export function classifyChannels(channels: Array<{ platform: string; status: string }>): {
  pending: number;
  ok: number;
  failed: number;
  rollup: 'published' | 'partially_published' | 'publish_failed' | null;
} {
  const ok = channels.filter((c) => SUCCESS.has(c.status)).length;
  const failed = channels.filter((c) => FAILED.has(c.status)).length;
  // Anything not a known success/failure (uploading, queued, or any future/unknown status) counts
  // as pending → wait, never roll up prematurely to published.
  const pending = channels.length - ok - failed;
  if (channels.length === 0 || pending > 0) return { pending, ok, failed, rollup: null };
  const rollup = failed === 0 ? 'published' : ok === 0 ? 'publish_failed' : 'partially_published';
  return { pending, ok, failed, rollup };
}

/**
 * Recompute the piece-level rollup from settled content_output_posts and apply it. Acts only on a
 * piece in `publishing`; if any channel is still uploading it waits (returns applied:false). Safe
 * to call from the synchronous direct routes AND the poll-postforme cron as statuses settle.
 */
export async function rollupFromPosts(client: DbClient, contentOutputId: string, actorId: string | null): Promise<RollupResult> {
  const piece = await pieceForOutput(client, contentOutputId);
  if (!piece || piece.status !== 'publishing') return { applied: false };

  const channels = await latestPerPlatform(client, contentOutputId);
  const { pending, ok, failed, rollup } = classifyChannels(channels);
  if (!rollup) return { applied: false, pending, channels };
  const status = rollup;

  await appendAuditAndTransition(client, {
    clientWorkspaceId: piece.client_workspace_id,
    compliancePieceId: piece.id,
    expectedVersion: piece.version,
    newStatus: status,
    action: 'publish_rollup',
    actorId,
    detail: { channels, ok, failed },
  });
  return { applied: true, status, channels };
}

export interface RetractResult {
  retracted: boolean;
  channelOutcomes: Array<{ platform: string; deleted: boolean; error?: string }>;
  stillLive: string[];
}

/**
 * Compelled takedown (U6 / R10, AE16). Best-effort per-platform delete of every live channel,
 * with a recorded per-platform outcome; the piece is marked retracted and the audit row is
 * written EVEN IF every delete fails; any still-live channel is surfaced for manual escalation.
 *
 * Legacy direct LinkedIn + X posts are deleted via stored owner tokens. PostForMe platforms
 * (IG / TikTok / YT / FB, and PostForMe-published LinkedIn / X) are unsupported and stay in
 * `stillLive` for a manual takedown. A 404 (already gone) counts as deleted.
 */
export async function retractPiece(
  client: DbClient,
  args: { pieceId: string; actorId: string; actorEmail?: string | null; reason?: string },
): Promise<RetractResult> {
  const piece = await loadPiece(client, args.pieceId);
  if (!['published', 'partially_published', 'publish_failed'].includes(piece.status)) {
    throw new GateError(
      'illegal_transition',
      `piece ${args.pieceId} is ${piece.status}; nothing to retract`,
    );
  }

  const channelOutcomes: RetractResult['channelOutcomes'] = [];
  if (piece.content_output_id) {
    const { data: posts } = await client
      .from('content_output_posts')
      .select('platform, external_id, publisher_id, payload')
      .eq('content_output_id', piece.content_output_id)
      .eq('status', 'completed');
    for (const post of posts ?? []) {
      // Real per-platform delete via the OWNER's stored token (LinkedIn/X); PostForMe platforms
      // record unsupported. A 404 (already gone) counts as deleted (idempotent). The X payload
      // carries the full thread (tweet_ids) so every reply is deleted, not just the head.
      const outcome = await deletePlatformPost(
        client,
        post.platform as string,
        post.publisher_id as string,
        (post.external_id as string) ?? null,
        (post.payload as Record<string, unknown>) ?? null,
      );
      channelOutcomes.push({ platform: post.platform, deleted: outcome.deleted, error: outcome.error });
    }
  }
  const stillLive = channelOutcomes.filter((c) => !c.deleted).map((c) => c.platform);

  // The audit row + retracted transition are written even when every delete failed (R10/AE16).
  await appendAuditAndTransition(client, {
    clientWorkspaceId: piece.client_workspace_id,
    compliancePieceId: piece.id,
    expectedVersion: piece.version,
    newStatus: 'retracted',
    action: 'retract',
    decision: args.reason ?? null,
    actorId: args.actorId,
    actorEmail: args.actorEmail ?? null,
    detail: { reason: args.reason ?? null, channelOutcomes, stillLive },
  });

  return { retracted: true, channelOutcomes, stillLive };
}

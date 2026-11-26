/**
 * Per-platform post deletion for compliance takedown (U6 / R10, AE16).
 *
 * Best-effort delete of a single published post, keyed by content_output_posts.external_id and the
 * OWNING publisher's stored OAuth token (the retract actor is staff/approver, not the token owner).
 *   - LinkedIn: DELETE /rest/posts/{urn} with the owner's token (valid ~60d).
 *   - X:        DELETE /2/tweets/{id} with the owner's token, refreshed first (X tokens expire ~2h).
 *   - PostForMe / Postiz platforms (youtube/tiktok/facebook/instagram, and linkedin/x via those
 *     vendors): neither vendor removes the live network post. Postiz DELETE is calendar-only.
 *     Recorded as unsupported → surfaced for manual takedown.
 * A 404 (already gone) counts as deleted (idempotent retract). Never throws — returns an outcome.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { OAUTH_TOKENS_BUCKET, downloadTokenData } from './oauth-tokens-storage';
import { deletePost as deletePostizPost } from '@/lib/social/postiz-client';
import { isPostizConfigured } from '@/lib/social/social-vendor';
import { isPostformePostPayload, isPostizPostPayload } from '@/lib/social/social-post-payload';

type DbClient = SupabaseClient<any, any, any>;

export interface DeleteOutcome {
  deleted: boolean;
  error?: string;
}

const POSTFORME_PLATFORMS = new Set(['youtube', 'tiktok', 'facebook', 'instagram']);

/**
 * The takedown outcome for a post Post for Me owns: it exposes no per-post
 * delete API, so a human has to remove it on the platform.
 */
function manualTakedown(platform: string): DeleteOutcome {
  return {
    deleted: false,
    error: `automated delete unsupported for ${platform} (post is managed by Post for Me, which exposes no delete API) — manual takedown required`,
  };
}

/**
 * Was this post published through Post for Me rather than a retired direct
 * integration?
 *
 * This MUST be decided from the post's own provenance, never from whether the
 * owner happens to still have a stored OAuth token:
 *
 *   - Token absence is not a usable signal — `downloadTokenData` THROWS when the
 *     object is missing, so a `!token` branch is unreachable.
 *   - Token presence is actively dangerous. Since ENG-89 a linkedin/x
 *     `content_output_posts.external_id` is a Post for Me post id (`sp_...`), not
 *     a LinkedIn URN or a tweet id. An owner who still holds a legacy token would
 *     take the direct path, LinkedIn would 404 on an id it never issued, and
 *     `res.status === 404` is treated as "already gone" — so a compliance retract
 *     would report a takedown that never happened while the post stayed live.
 *
 * `payload.postforme_post_id` is written by /api/social/post at submission time;
 * the `sp_` prefix is the belt-and-braces check for rows that predate it.
 */
function isPostForMePost(externalId: string, payload?: Record<string, unknown> | null): boolean {
  return isPostformePostPayload(externalId, payload);
}

function manualVendorTakedown(platform: string, vendor: 'Post for Me' | 'Postiz'): DeleteOutcome {
  return {
    deleted: false,
    error: `automated delete unsupported for ${platform} (${vendor} does not remove the live post) — manual takedown required`,
  };
}

export async function deletePlatformPost(
  client: DbClient,
  platform: string,
  ownerUserId: string,
  externalId: string | null,
  payload?: Record<string, unknown> | null,
): Promise<DeleteOutcome> {
  if (!externalId) return { deleted: false, error: 'no external_id recorded for this channel — manual takedown required' };
  try {
    // Provenance first: a Post for Me-published linkedin/x post can never be
    // deleted through the direct APIs below, and attempting it reports a FALSE
    // takedown (404 reads as "already gone"). See isPostForMePost.
    if (isPostizPostPayload(payload)) {
      const postizId = typeof payload?.postiz_post_id === 'string' && payload.postiz_post_id
        ? payload.postiz_post_id
        : externalId
      if (isPostizConfigured() && postizId) {
        try {
          await deletePostizPost(postizId)
        } catch (e) {
          // Calendar delete is best-effort. The live post is still up either way.
          console.error('[platform-delete] Postiz calendar delete failed:', (e as Error).message)
        }
      }
      return manualVendorTakedown(platform, 'Postiz')
    }
    if ((platform === 'linkedin' || platform === 'x') && isPostForMePost(externalId, payload)) {
      return manualTakedown(platform);
    }
    if (platform === 'linkedin') return await deleteLinkedIn(client, ownerUserId, externalId);
    if (platform === 'x') return await deleteX(client, ownerUserId, externalId, payload);
    if (POSTFORME_PLATFORMS.has(platform)) {
      return { deleted: false, error: `automated delete unsupported for ${platform} (no PostForMe delete API) — manual takedown required` };
    }
    return { deleted: false, error: `unknown platform ${platform} — manual takedown required` };
  } catch (e) {
    return { deleted: false, error: (e as Error).message };
  }
}

async function deleteLinkedIn(client: DbClient, ownerUserId: string, urn: string): Promise<DeleteOutcome> {
  // Reached only for a legacy direct-integration post (see the provenance gate
  // in deletePlatformPost). A missing token THROWS out of downloadTokenData and
  // is reported verbatim by the caller's catch.
  const token = (await downloadTokenData(client, ownerUserId, 'linkedin')) as Record<string, unknown>;
  const access_token = token?.access_token as string | undefined;
  if (!access_token) return { deleted: false, error: 'LinkedIn token missing — reconnect required for delete' };

  const res = await fetch(`https://api.linkedin.com/rest/posts/${encodeURIComponent(urn)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${access_token}`,
      'Linkedin-Version': '202602',
      'X-Restli-Protocol-Version': '2.0.0',
    },
  });
  if (res.ok || res.status === 404) return { deleted: true };
  const body = await res.text().catch(() => '');
  return { deleted: false, error: `LinkedIn delete HTTP ${res.status}: ${body.slice(0, 200)}` };
}

async function deleteX(
  client: DbClient,
  ownerUserId: string,
  tweetId: string,
  payload?: Record<string, unknown> | null,
): Promise<DeleteOutcome> {
  // Legacy direct-integration tweets only — see the provenance gate above.
  const token = (await downloadTokenData(client, ownerUserId, 'x')) as Record<string, unknown>;
  if (!token?.access_token) return { deleted: false, error: 'X token missing — reconnect required for delete' };
  const access_token = await refreshXTokenIfNeeded(client, ownerUserId, token);

  // A thread stores every tweet id in payload.tweet_ids — delete them all, not just the head, or
  // reply tweets stay live (and would be falsely reported as taken down).
  const threadIds = Array.isArray(payload?.tweet_ids)
    ? (payload!.tweet_ids as unknown[]).map(String).filter(Boolean)
    : [];
  const ids = threadIds.length > 0 ? Array.from(new Set(threadIds)) : [tweetId];

  const survivors: string[] = [];
  for (const id of ids) {
    const res = await fetch(`https://api.x.com/2/tweets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!(res.ok || res.status === 404)) survivors.push(id);
  }
  if (survivors.length === 0) return { deleted: true };
  return { deleted: false, error: `X: ${survivors.length}/${ids.length} tweets not deleted (${survivors.join(', ')})` };
}

/** The same refresh the old /api/x/post did, before ENG-2391 removed it (X tokens expire ~2h). Falls back to the stored token if the
 * client credentials/refresh are unavailable (the delete then 401s and is recorded as not-deleted). */
async function refreshXTokenIfNeeded(client: DbClient, userId: string, token: Record<string, unknown>): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = Number(token.expires_at ?? 0);
  if (expiresAt - now > 300) return String(token.access_token);

  if (!process.env.X_CLIENT_ID || !process.env.X_CLIENT_SECRET || !token.refresh_token) {
    return String(token.access_token ?? '');
  }
  const credentials = Buffer.from(`${process.env.X_CLIENT_ID}:${process.env.X_CLIENT_SECRET}`).toString('base64');
  const refreshRes = await fetch('https://api.twitter.com/2/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${credentials}` },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: String(token.refresh_token) }).toString(),
  });
  if (!refreshRes.ok) return String(token.access_token ?? '');
  const refreshData = (await refreshRes.json().catch(() => ({}))) as Record<string, unknown>;

  // Never persist a malformed/empty token to the OWNER's storage (a 200 with a bad body would
  // otherwise corrupt their credential + break their future posts). Fall back to the stored token.
  if (typeof refreshData.access_token !== 'string' || refreshData.access_token.length === 0) {
    return String(token.access_token ?? '');
  }

  const updated = {
    ...token,
    access_token: refreshData.access_token,
    refresh_token: refreshData.refresh_token ?? token.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (Number(refreshData.expires_in) || 7200),
  };
  await client.storage
    .from(OAUTH_TOKENS_BUCKET)
    .upload(`${userId}/x/token.json`, Buffer.from(JSON.stringify(updated, null, 2), 'utf8'), {
      contentType: 'application/json',
      upsert: true,
    });
  return String(refreshData.access_token);
}

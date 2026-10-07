/**
 * ENG-577 — `read_social_account`: what ONE named account posted recently, ranked by likes.
 *
 * ── Why this exists when the reader already did ──
 *
 * `listRecentPostsForAccount` (ENG-558) has run in production since the daily editorial card
 * shipped, and `APIFY_TOKEN` has been set in Production the whole time. Its only caller was
 * `morning-pack-loader.ts`, over a workspace's SAVED watch-list, unattended. So when an operator
 * asked the chat agent to read an account it had every tool except this one, decided from its own
 * knowledge that "Instagram's feed is dynamic and requires authentication", and asked the operator
 * to go and take screenshots. The capability was live; nothing exposed it.
 *
 * ── This is DISCOVERY, exactly like `scan_trending` ──
 *
 * What comes back is chatter: captions and permalinks an operator can open. It carries no
 * article_id, no `source_urls`, and nothing here may be cited or published. `lib/net/social-hosts.ts`
 * already refuses instagram.com as a search-supplied source, so a post surfaced here cannot become
 * one by being re-fetched — the same mechanical guarantee `scan_trending` rests on, and the reason
 * this file does not need a policy sentence to be true.
 *
 * The ONE citable route to an Instagram post is unchanged and is not this: the operator pastes a
 * specific video and `research_topic` reads it through `operator-video-source.ts` (ENG-568, D4 —
 * citable only because a human chose it). An account listing is the agent finding posts on its own,
 * which stays uncitable.
 *
 * ── Ranked by LIKES, not by engagement ──
 *
 * `AccountPost.engagement` is likes + comments and answers "does this have traction", which is what
 * the morning card needs. It cannot answer "the most LIKED posts": a post with 400 likes and 900
 * comments beats a 1,000-like post on the sum and loses on the question. ENG-577 split the halves
 * out at the parse site; this ranks on `likes` and says so in `ranked_by`.
 *
 * A post whose likes the actor did not report sorts LAST and keeps a null — never a zero. Ranking a
 * missing number as zero is how an unread field silently becomes a factual claim about somebody's
 * account.
 *
 * ── Metering ──
 *
 * One credit, deducted BEFORE the vendor call and refunded only if the read throws — the same
 * ladder as `scan_trending`, for the same reason: Apify bills a run that returned nothing, so a
 * retry that cannot prove the first request never left would charge the operator twice for one
 * question. An empty-but-successful read is therefore CHARGED and is not an error.
 *
 * The Apify dollars are recorded separately through the {@link CostSink}, into
 * `workspace_cost_ledger`, exactly as the morning run records them.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { READ_SOCIAL_ACCOUNT_CREDIT_COST } from '@/lib/agent/tool-costs'
import { chargeAgentTool } from '@/lib/usage/workspace-billing'
import {
  ACCOUNT_POSTS_MAX,
  ACCOUNT_POSTS_WINDOW_HOURS,
  readRecentPostsForAccount,
  type AccountPost,
} from '@/lib/ingest/instagram-account-posts'

/** Posts one call may return. The ceiling is the reader's own. */
export const MAX_ACCOUNT_POSTS_RETURNED = ACCOUNT_POSTS_MAX

export interface ReadAccountPostsInput {
  workspaceId: string
  /**
   * The acting human. ENG-1144: the charge goes to whoever pays for the WORKSPACE (its client
   * account; A47 when none is picked), never to this person.
   */
  publisherUserId: string
  /** ENG-1144 — the agent turn, so a turn staff chose to run on A47 is not charged to the client. */
  taskId?: string | null
  /** A profile URL (`https://www.instagram.com/lovindubai/`) or a bare `@handle`. */
  account: string
  limit: number
  /** Hours back. A DURATION from the model; the timestamp is derived from our clock downstream. */
  windowHours: number
  idempotencyKey: string
}

export interface AccountPostRow {
  rank: number
  account: string
  owner_confirmed: boolean
  post_url: string
  posted_at: string | null
  post_type: string | null
  likes: number | null
  comments: number | null
  caption: string
}

export interface ReadAccountPostsPayload {
  platform: 'instagram'
  account: string
  /** The window ACTUALLY used, after clamping. Never the one that was asked for. */
  window_hours: number
  status: 'ok' | 'nothing_in_window' | 'unavailable' | 'indeterminate' | 'not_configured'
  ranked_by: 'likes'
  posts_returned: number
  posts: AccountPostRow[]
  note: string
}

export type ReadAccountPostsServiceResult =
  | { ok: true; result: ReadAccountPostsPayload; charged: boolean }
  | {
    ok: false
    reason: 'invalid_account' | 'insufficient_credits' | 'charge_failed' | 'read_failed'
    message: string
    charged: boolean
    refunded: boolean
  }

/**
 * `@handle` | `handle` | profile URL → a bare handle, or a refusal the operator can act on.
 *
 * A POST url is refused by name rather than crawled as a handle. `/p/DAbc123/` would otherwise be
 * normalised into the profile `@p` — a real Instagram account belonging to somebody else — and the
 * operator would be shown a stranger's posts as though they were the ones they asked about.
 */
export type AccountRefRefusal =
  /** Nothing was typed. */
  | 'empty'
  /** A URL we could not parse at all. */
  | 'not_a_url'
  /** A URL on some other host — tiktok.com, x.com, a personal site. */
  | 'wrong_host'
  /** instagram.com itself, with no account in the path. */
  | 'site_root'
  /** A link to ONE post, reel or story rather than to an account. */
  | 'single_post'
  /** Not a handle and not a link — punctuation, a sentence, a phone number. */
  | 'not_a_handle'

/**
 * ENG-597 — `reason` accompanies `message` so a SECOND audience can render its own wording.
 *
 * `message` is written for the model behind `read_social_account`: it names sibling tools
 * (`read_image_url`, `watch_video`) and instructs the model how to reply. The setup wizard's handle
 * check reaches this same parser and shows the refusal to a CLIENT, for whom "use read_image_url"
 * is not an instruction, it is a leak. Both audiences need the same DECISION and different words,
 * and two parsers would be the thing that drifts — so the decision is returned as a code and each
 * caller renders it. `message` is unchanged, so the agent tool is untouched.
 */
export function parseInstagramAccountRef(
  raw: string,
): { ok: true; handle: string } | { ok: false; reason: AccountRefRefusal; message: string } {
  const value = (raw ?? '').trim()
  if (!value) return { ok: false, reason: 'empty', message: 'No account was given.' }

  if (/^https?:\/\//i.test(value)) {
    let parsed: URL
    try {
      parsed = new URL(value)
    } catch {
      return { ok: false, reason: 'not_a_url', message: `${value} is not a URL I can read.` }
    }
    const host = parsed.hostname.replace(/\.$/, '').toLowerCase()
    if (!/^(?:www\.)?instagram\.com$/.test(host)) {
      return {
        ok: false,
        reason: 'wrong_host',
        message:
          `Only Instagram accounts can be read this way, and ${host} is not one. `
          + 'TikTok, X, LinkedIn and YouTube accounts cannot be listed by this tool — say that '
          + 'plainly rather than offering a workaround.',
      }
    }
    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments.length === 0) {
      return { ok: false, reason: 'site_root', message: 'That is instagram.com itself, not an account.' }
    }
    const first = segments[0].toLowerCase()
    if (['p', 'reel', 'reels', 'tv', 'share', 's', 'explore', 'stories'].includes(first)) {
      return {
        ok: false,
        reason: 'single_post',
        message:
          'That is a link to ONE post, not to an account. This tool lists what an account posted; '
          + 'to read a single Instagram post use read_image_url, a single X post read_social_post, and a single video watch_video.',
      }
    }
    return { ok: true, handle: first }
  }

  const handle = value.replace(/^@+/, '').replace(/\/+$/, '').trim().toLowerCase()
  if (!handle || !/^[a-z0-9._]+$/.test(handle)) {
    return {
      ok: false,
      reason: 'not_a_handle',
      message: `"${value}" is not an Instagram handle or profile link.`,
    }
  }
  return { ok: true, handle }
}

/** Likes desc; a null (not reported) always sorts last and is never treated as 0. */
function byLikesDesc(a: AccountPost, b: AccountPost): number {
  if (a.likes === b.likes) return 0
  if (a.likes === null) return 1
  if (b.likes === null) return -1
  return b.likes - a.likes
}

function noteFor(
  status: ReadAccountPostsPayload['status'],
  handle: string,
  windowHours: number,
  returned: number,
  detail: string | null,
): string {
  switch (status) {
    case 'ok':
      return (
        `${returned} post(s) from @${handle} in the last ${windowHours}h, ranked by likes. `
        + 'These are leads, not sources: they can be described and opened, never cited or published. '
        + 'A post whose likes Instagram did not report shows null and is ranked last — do not call it zero.'
      )
    case 'nothing_in_window':
      return (
        `No posts from @${handle} could be read in the last ${windowHours}h. That usually means the `
        + 'account did not post, but a private, renamed or deleted account reads exactly the same '
        + 'way — so say "nothing I could read", never "they posted nothing". Offer a longer window '
        + `(up to ${ACCOUNT_POSTS_WINDOW_HOURS}h) before concluding anything.`
      )
    case 'unavailable':
      return (
        `@${handle} could not be read (${detail ?? 'the read did not complete'}). This is NOT the `
        + 'account being quiet and must never be reported as such. Say the read failed and offer to '
        + 'try again.'
      )
    case 'indeterminate':
      return (
        `The read of @${handle} ended in an unknown state (${detail ?? 'no final status'}); it may `
        + 'still be running. Do not retry it silently and do not report the account as quiet — tell '
        + 'the operator it was inconclusive.'
      )
    case 'not_configured':
      return 'Instagram account reading is not configured in this environment. Nothing was charged.'
  }
}

/**
 * Read one account's recent posts, ranked by likes.
 *
 * Order, and it is load-bearing: validate the account (free), then meter, then read, then refund if
 * the read throws. Everything answerable without a vendor call returns before any charge — so a
 * charge here always corresponds to a real Apify run.
 */
export async function readAccountPostsForWorkspace(
  serviceClient: SupabaseClient,
  input: ReadAccountPostsInput,
): Promise<ReadAccountPostsServiceResult> {
  const ref = parseInstagramAccountRef(input.account)
  if (!ref.ok) {
    return {
      ok: false,
      reason: 'invalid_account',
      message: ref.message,
      charged: false,
      refunded: false,
    }
  }

  const limit = Math.max(1, Math.min(Math.round(input.limit || 0) || 5, MAX_ACCOUNT_POSTS_RETURNED))
  const windowHours = Math.max(
    1,
    Math.min(
      Math.round(input.windowHours || 0) || ACCOUNT_POSTS_WINDOW_HOURS,
      ACCOUNT_POSTS_WINDOW_HOURS,
    ),
  )

  // Meter BEFORE the vendor call, to whoever pays for the workspace (ENG-1144). A refusal means NO
  // charge landed.
  const metered = await chargeAgentTool(serviceClient, {
    workspaceId: input.workspaceId,
    actorUserId: input.publisherUserId,
    taskId: input.taskId ?? null,
    kind: 'read_social_account',
    cents: READ_SOCIAL_ACCOUNT_CREDIT_COST,
    dedupeId: dedupeUuidFromIdempotencyKey(input.idempotencyKey || randomUUID()),
    description: `Agent account read (read_social_account, @${ref.handle})`,
  })
  if (!metered.ok) {
    const insufficient = metered.reason === 'out_of_usage'
    return {
      ok: false,
      reason: insufficient ? 'insufficient_credits' : 'charge_failed',
      message: metered.error,
      charged: false,
      refunded: false,
    }
  }
  const chargedTo = metered.charge.chargedTo
  const usageRef = metered.charge.usageRef

  try {
    const outcome = await readRecentPostsForAccount(
      { handle: ref.handle, limit, windowHours },
      {
        service: serviceClient,
        workspaceId: input.workspaceId,
        actorUserId: input.publisherUserId,
      },
    )

    // `no_handle` cannot reach here — the ref parsed — so it is folded into `unavailable` rather
    // than given a status of its own that no caller could ever produce.
    const status: ReadAccountPostsPayload['status'] =
      outcome.status === 'no_handle' ? 'unavailable' : outcome.status

    const posts = outcome.status === 'ok' ? [...outcome.posts].sort(byLikesDesc) : []
    const detail = 'detail' in outcome ? outcome.detail : null

    return {
      ok: true,
      charged: true,
      result: {
        platform: 'instagram',
        account: `@${ref.handle}`,
        window_hours: outcome.windowHours,
        status,
        ranked_by: 'likes',
        posts_returned: posts.length,
        posts: posts.map((post, index) => ({
          rank: index + 1,
          account: post.account,
          owner_confirmed: post.ownerConfirmed,
          post_url: post.postUrl,
          posted_at: post.postedAt,
          post_type: post.postType,
          likes: post.likes,
          comments: post.comments,
          caption: post.caption,
        })),
        note: noteFor(status, ref.handle, outcome.windowHours, posts.length, detail),
      },
    }
  } catch (e) {
    // `readRecentPostsForAccount` catches its own vendor failures, so reaching here means something
    // outside that try threw. Refund, for the same reason scan_trending does.
    let refundError: { message: string } | null = null
    if (chargedTo && metered.charge.cents > 0) {
      const refunded = await serviceClient.rpc('refund_credits', {
        p_publisher_id: chargedTo,
        p_amount: metered.charge.cents,
        p_description: 'read_social_account refund — read failed',
        p_related_id: null,
        p_video_gen_id: null,
        // ENG-1142 — back to the bucket the charge came from.
        p_usage_ref: usageRef,
      })
      refundError = refunded.error
      if (refundError) console.error('[read_social_account] refund failed:', refundError.message)
    }
    return {
      ok: false,
      reason: 'read_failed',
      message: `Reading @${ref.handle} failed (${(e as Error).message}). The usage was refunded.`,
      charged: chargedTo !== null,
      refunded: chargedTo !== null && !refundError,
    }
  }
}

/**
 * ENG-775 — `read_social_post`: read ONE social post back to the operator, for free, as context.
 *
 * ─── Why this exists ───
 *
 * "What does this tweet say?" used to go to `read_image_url` ("that link is a web page, not an
 * image"), after which the model told the operator X links could not be read and asked for a
 * screenshot — while `research_topic(source_urls)` had been reading tweets through the syndication
 * adapter for weeks. A capability the model is never told about does not exist (the ENG-577
 * shape). Routing the plain question through research would cost a credit, run a web search and
 * leave an article in the library for a question that wanted one sentence back.
 *
 * ─── What it is, and is not ───
 *
 * A READ, not an effect: no credits, no vendor model, no article, no durable operation — the same
 * tail as `search_articles`. The post's text is CONTEXT for the conversation and never a citable
 * source; making content ABOUT a post is still `research_topic` with the URL in `source_urls`,
 * which reads it as a source and follows its outbound link. The turn's URL state is deliberately
 * NOT marked here (the `read_attachment` precedent): a read that proves nothing about a source must
 * not clear the drafting gate.
 *
 * Node-only (the X adapter fetches through `safeFetch`). Reached from `agent-tools.ts`, never from
 * the workflow-safe registry.
 */
import { fetchXPost, fetchXThread, isXArticle, isXHost, threadCacheFor, threadText, xStatusId, type XThreadCache } from '@/lib/ai/x-post'
import { SOCIAL_READ_UNCONFIGURED } from '@/lib/ingest/monid-run'
import { fetchThreadsPost, isThreadsHost, threadsPostRef } from '@/lib/ai/threads-post'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'

export interface ReadSocialPostData {
  platform: 'x' | 'threads'
  /** The canonical public URL of the post. */
  url: string
  /** The post text, verbatim (the platform's own text — untrusted, never a source). */
  text: string
  author: string
  author_handle: string | null
  posted_at: string | null
  /** Un-shortened links the post points at, in order. */
  outbound_links: string[]
  /** ENG-776 — how many of the author's own tweets `text` holds (1 = no thread found). */
  thread_count: number
  /** ENG-776 — true when the thread had more tweets than fit; `text` is the opening. */
  thread_truncated: boolean
  /** ENG-776 fix 2 — whether follow-ups were looked for: ok / throttled / failed / not_attempted. */
  thread_lookup: 'ok' | 'throttled' | 'failed' | 'not_attempted'
  /** ENG-774 — direct image URLs of the post's photos (Threads), in order. Describe them with read_image_url. */
  image_urls?: string[]
  note: string
}

export type ReadSocialPostResult =
  | { success: true; data: ReadSocialPostData }
  | { success: false; error: string }

function xReadError(reason: 'unsupported_target' | 'fetch_failed' | 'not_configured'): string {
  switch (reason) {
    case 'unsupported_target':
      return 'That X link is not a readable single post. Paste the link to one post (an x.com/<user>/status/<id> URL).'
    case 'not_configured':
      return `${SOCIAL_READ_UNCONFIGURED} Tell the operator plainly; nothing was charged.`
    case 'fetch_failed':
      return 'X did not return that post — it may be deleted, protected, or temporarily unavailable. Tell the operator plainly; a pasted copy of the text can be discussed but never cited.'
    default: {
      const unreachable: never = reason
      return unreachable
    }
  }
}

const NOTE =
  'This is the platform\'s own text, read back as context for this conversation. It is NOT a citable source and cannot back generated content on its own. To make content about this post, call research_topic with this URL in `source_urls` — research reads it as a source (and follows its link) and returns the article_id generation needs.'

/** Every platform this tool reads today, named so a refusal can say what to do instead. */
export const READ_SOCIAL_POST_PLATFORMS = ['X (x.com / twitter.com) posts', 'Threads (threads.com) posts'] as const

export async function executeReadSocialPost(
  args: Record<string, unknown>,
  /** ENG-792 — the turn's URL state, whose thread cache the research read shares. */
  turnUrls?: { xThreads?: XThreadCache } | null,
  /**
   * ENG-843 — the workspace cost ledger. The read is free to the operator, but the thread lookup is
   * a paid Apify run, and a run with no ledger row is spend nobody can see (0 `x_thread_lookup`
   * rows had ever been written before this was passed).
   */
  sink?: CostSink,
): Promise<ReadSocialPostResult> {
  const raw = typeof args.url === 'string' ? args.url.trim() : ''
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return { success: false, error: 'That is not a valid URL. Paste the full link to the post.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { success: false, error: 'The URL must start with http:// or https://.' }
  }

  // ── ENG-774: Threads, through the post's public embed page ──
  if (isThreadsHost(raw)) {
    if (!threadsPostRef(raw)) {
      return {
        success: false,
        error: 'That Threads link is not a single post — it is a profile or a search. Paste the link to one post (a threads.com/@user/post/<code> URL).',
      }
    }
    const result = await fetchThreadsPost(raw)
    if (!result.ok) {
      return {
        success: false,
        error: 'Threads did not return that post — it may be deleted, private, or the embed is unavailable right now. Tell the operator plainly; a pasted copy of the text can be discussed but never cited.',
      }
    }
    const { post } = result
    return {
      success: true,
      data: {
        platform: 'threads',
        url: post.postUrl,
        text: post.text,
        author: post.authorHandle ? `@${post.authorHandle}` : 'Threads',
        author_handle: post.authorHandle,
        posted_at: null,
        outbound_links: [],
        thread_count: 1,
        thread_truncated: false,
        thread_lookup: 'not_attempted',
        ...(post.images.length ? { image_urls: post.images } : {}),
        note: `${NOTE}${post.images.length ? ` The post carries ${post.images.length} photo${post.images.length === 1 ? '' : 's'} (image_urls): to describe them, call read_image_url with the POST URL — it reads every photo in order (1 credit).` : ''}`,
      },
    }
  }

  if (!isXHost(raw)) {
    return {
      success: false,
      error:
        `Only ${READ_SOCIAL_POST_PLATFORMS.join(', ')} can be read here right now (got "${parsed.hostname}"). ` +
        'An Instagram post or carousel goes to read_image_url, a video to watch_video, and an account to read_social_account. ' +
        'A Facebook POST goes to read_image_url (caption + photos, 1 credit) and a Facebook VIDEO to watch_video; a Facebook page is not readable.',
    }
  }
  if (isXArticle(raw) || !xStatusId(raw)) {
    return {
      success: false,
      error:
        'That X link is not a single post — it is a profile, a search, or a long-form article, none of which is publicly readable. ' +
        'Paste the link to one post (an x.com/<user>/status/<id> URL).',
    }
  }

  const result = await fetchXPost(raw, { sink })
  if (!result.ok) {
    const error = xReadError(result.reason)
    return { success: false, error }
  }

  const { post } = result
  // ENG-776 — the author's own follow-ups, numbered, read from the conversation through the
  // bounded Apify actor; on any failure the single tweet, exactly as before.
  const thread = await fetchXThread(post, { cache: threadCacheFor(turnUrls), sink })
  return {
    success: true,
    data: {
      platform: 'x',
      url: post.statusUrl,
      text: threadText(thread),
      author: post.authorName,
      author_handle: post.authorHandle,
      posted_at: post.createdAt,
      outbound_links: Array.from(new Set(thread.tweets.flatMap((t) => t.outboundLinks))),
      thread_count: thread.tweets.length,
      thread_truncated: thread.truncated,
      thread_lookup: thread.lookup,
      note: thread.tweets.length > 1
        ? `${NOTE} The text holds ${thread.tweets.length} tweets by the author (the thread), numbered; other people's replies are not included.`
        : thread.lookup === 'ok'
          ? `${NOTE} The conversation was read and holds no follow-up tweet by the author under this one.`
          : `${NOTE} FOLLOW-UPS UNKNOWN: the conversation could not be read right now (${thread.lookup === 'not_attempted' ? 'lookup not attempted' : 'lookup failed'}), so this may be the first tweet of a longer thread. Tell the operator the follow-ups could not be fetched; never say the thread is a single tweet.`,
    },
  }
}

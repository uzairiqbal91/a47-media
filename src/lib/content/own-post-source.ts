/**
 * ENG-1303 (Andre, 14 Oct) — a company's own post as a piece's only source. A post alone never
 * publishes as fact (ENG-176), except this: the operator PASTED the company's own post and the piece
 * is about that company. It then is the source, and a person checks it: "Only source: the company's
 * own post — check before posting". A post found by search, or one the morning routine picked, still
 * needs an outside source.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isSocialHost } from '@/lib/net/social-hosts'
import { EXECUTION_INSTRUCTION_LEAD } from '@/lib/editorial/sweep/execution-directive'

import { sourceKindOf } from './official-account'

export const OWN_POST_SOURCE_NOTE = 'Only source: the company\'s own post — check before posting'

/** One post's key: an X status id, else the link without its query. PURE. */
export function postKeyOf(url: string): string {
  return url.match(/(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/i)?.[1] ?? url.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
}

/** The account a post link names: an X, Instagram or TikTok handle; null when the link names none. PURE. */
export function postAccount(url: string): string | null {
  const x = url.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]+)\/status\//i)?.[1]
  // `x.com/i/status/<id>` (and `/i/web/status/`) names no account: `i` is X's own path, not a handle.
  if (x) return x.toLowerCase() === 'i' ? null : x
  return url.match(/(?:instagram\.com|tiktok\.com)\/@?([A-Za-z0-9._]+)\/(?:reel|p|video)\//i)?.[1] ?? null
}

/**
 * The one company post a piece rests on: every source is that same social post, and its account is
 * the subject of what the piece says (its headline and words, never the post's own text). Null
 * otherwise. PURE.
 */
export function companyPostSource(sources: ReadonlyArray<{ url: string; title?: string | null; source_name?: string | null }>, subject: string): string | null {
  if (!sources.length) return null
  const first = sources[0].url
  if (!isSocialHost(first) || !sources.every((s) => postKeyOf(s.url) === postKeyOf(first))) return null
  // A link that names no account (an Instagram /reel/<code>/, a Facebook post): the stored source's
  // author ("@videoclaw on Instagram"). Review of #1696.
  const account = postAccount(first)
    ?? [sources[0].title, sources[0].source_name].map((label) => label?.match(/@([A-Za-z0-9._]+)/)?.[1]).find(Boolean)
    ?? null
  return account && sourceKindOf(account, subject) === 'official' ? first : null
}

/**
 * The post was pasted by a person in this conversation: one of its messages carries the post, and it
 * is not the morning routine's own request (whose links the morning picked).
 */
export async function pastedByPerson(service: SupabaseClient, conversationId: string | null | undefined, postUrl: string): Promise<boolean> {
  if (!conversationId) return false
  const { data, error } = await service.from('agent_tasks').select('message:input->>message').eq('conversation_id', conversationId).limit(200)
  if (error || !data) return false
  const key = postKeyOf(postUrl)
  return (data as Array<{ message?: string | null }>).some(({ message }) => {
    if (!message || message.startsWith(EXECUTION_INSTRUCTION_LEAD)) return false
    return (message.match(/https?:\/\/[^\s<>"'`]+/gi) ?? []).some((link) => postKeyOf(link.replace(/[.,;:!?)\]}>]+$/, '')) === key)
  })
}

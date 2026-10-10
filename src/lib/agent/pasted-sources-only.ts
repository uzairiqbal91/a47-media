/**
 * ENG-1218 — "from this video only, no web search": the server-side rule that a research call holding
 * the operator's pasted links runs NO search when their own words ruled searching out. Shared by both
 * research producers (the durable `research` handler that serves live chat, and the inline executor),
 * like `widen-guard.ts` and `background-guard.ts`.
 *
 * The model cannot be trusted with this: on staging (10 Oct, Torchlight 10) it held exactly that
 * message, pinned the video, and the engine's corroboration search still filled the empty source slots
 * with a crypto news site the operator never chose. The decision is read from the operator's own words
 * for this request (never a tool argument), the same read the background guard makes.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { QUOTED_SPAN } from '@/lib/ai/recency-window'
import { loadOperatorRequestWords } from '@/lib/content/operator-brief'
import { outsideSearchRuledOutFor } from '@/lib/content/own-copy'

/**
 * Did the operator keep this piece to the links they pasted? Only asked when the call pins links or
 * this turn's message carries links (`operatorLinks`, the turn's tracked URLs): a plain topic request
 * is unchanged. `readFailed` is retried by the caller, never read as "they did not say" (ENG-893's rule
 * for the same reads); a turn that does not exist reads as no rule.
 */
export async function readPastedSourcesOnly(
  client: SupabaseClient,
  input: {
    sourceUrls: readonly string[]
    operatorLinks?: readonly string[]
    taskId?: string | null
    workspaceId?: string | null
    conversationId?: string | null
  },
): Promise<{ pastedOnly: boolean; readFailed: boolean }> {
  const taskId = (input.taskId ?? '').trim()
  const linksInPlay = input.sourceUrls.length > 0 || (input.operatorLinks?.length ?? 0) > 0
  if (!linksInPlay || !taskId) return { pastedOnly: false, readFailed: false }
  const loaded = await loadOperatorRequestWords(client, {
    taskId,
    workspaceId: input.workspaceId ?? null,
    conversationId: input.conversationId ?? null,
  })
  if (!loaded) return { pastedOnly: false, readFailed: false }
  if (loaded.readFailed) return { pastedOnly: false, readFailed: true }
  // Newest first, quoted copy aside: "no web search" inside a caption they pasted is not their rule.
  // This turn's message leads (review round 1): a lift in it is never shadowed by an older answer.
  const newestFirst = [
    loaded.message,
    ...[...loaded.requestAnswers].reverse(),
    ...[...loaded.requestMessages].reverse(),
  ].map((words) => words.replace(QUOTED_SPAN, ' '))
  return { pastedOnly: outsideSearchRuledOutFor(newestFirst), readFailed: false }
}

/**
 * Review round 1 — the rule holds but the model left the operator's links out of `source_urls`: a
 * topic-only call would be exactly the web search they ruled out. Refused before anything is fetched.
 */
export function pastedLinksMissingRefusal(operatorLinks: readonly string[]): string {
  const listed = operatorLinks.slice(0, 5).join(', ')
  return 'The operator said not to search the web and to use only the link they pasted. '
    + `Call research_topic again with their link in source_urls (${listed || 'the link in their message'}), `
    + 'and nothing else; never search the web for this piece.'
}

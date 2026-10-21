/**
 * ENG-1527 (part B) — `search_knowledge`: the chat's look-up into the client's knowledge shelf. Searches
 * the text of every item that is switched on, by keyword, and returns the passages that match, word for
 * word, with where they came from. A plain keyword match, not embeddings: the same words always find
 * the same passages, and an operator can see why a passage came back.
 *
 * Scoped to ONE workspace by the query itself (`client_workspace_id`), from the turn's scoped context —
 * never a workspace id the model supplies. A free database read.
 *
 * What comes back is background, exactly as the brief is: the chat may use it to frame a piece or put
 * it in a writer's brief, but never cites it as a source or states a number from it as fact unless it
 * is a Confirmed fact (the `note` says so on every result).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { KnowledgeItemKind, KnowledgeSection } from './knowledge-shelf'

export const LOOKUP_MAX_PASSAGES = 6
/** Characters either side of the first match in a section. */
const PASSAGE_RADIUS = 350
const MAX_KEYWORDS = 8

export const LOOKUP_NOTE =
  "Passages from this client's own material (their knowledge shelf), word for word. Background only: use them to "
  + 'frame a piece or to brief the writer. Never cite them as a source, and never state a number, date or name from '
  + 'them as fact unless it is one of the Confirmed facts.'

export interface LookupPassage {
  item_title: string
  item_kind: KnowledgeItemKind
  location: string
  text: string
}

/** Words too common to search for: they match every passage. */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'our', 'are', 'was', 'what', 'how', 'who', 'that', 'this', 'from', 'about', 'they', 'their', 'have', 'has',
  'of', 'in', 'to', 'is', 'it', 'on', 'at', 'an', 'as', 'by', 'or', 'we', 'be', 'do', 'if', 'so', 'no', 'my', 'me', 'up',
])

/**
 * The search words: lower case, two letters or more ("AI", "KL", "EV" are real searches), not
 * {@link STOP_WORDS}, at most {@link MAX_KEYWORDS}. Letters and digits only, so a term is safe inside
 * the database's `ILIKE` pattern. PURE.
 */
export function lookupTerms(query: string): string[] {
  const terms = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length >= 2 && !STOP_WORDS.has(term))
  return [...new Set(terms)].slice(0, MAX_KEYWORDS)
}

/** The window of `text` around its first match of any term, cut on word boundaries. PURE. */
function passageAround(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase()
  const at = Math.min(...terms.map((term) => lower.indexOf(term)).filter((i) => i >= 0))
  let start = Math.max(0, at - PASSAGE_RADIUS)
  let end = Math.min(text.length, at + PASSAGE_RADIUS)
  // Snap to a word only when the space is on the near side of the match: text without spaces (Chinese,
  // a long link, a PDF that lost them) keeps the raw window rather than losing the very word it matched.
  const spaceAfterStart = text.indexOf(' ', start)
  if (start > 0 && spaceAfterStart >= 0 && spaceAfterStart < at) start = spaceAfterStart + 1
  const spaceBeforeEnd = text.lastIndexOf(' ', end)
  if (end < text.length && spaceBeforeEnd > at) end = spaceBeforeEnd
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

/**
 * Rank sections by how many distinct terms they contain, then by how often; keep the best few, at
 * most two from any one item so one long document cannot fill the answer. PURE.
 */
export function rankPassages(
  items: ReadonlyArray<{ title: string; kind: KnowledgeItemKind; sections: KnowledgeSection[] }>,
  terms: readonly string[],
  max = LOOKUP_MAX_PASSAGES,
): LookupPassage[] {
  if (terms.length === 0) return []
  const scored: Array<{ passage: LookupPassage; distinct: number; hits: number; itemIndex: number }> = []
  items.forEach((item, itemIndex) => {
    for (const section of item.sections) {
      const lower = section.text.toLowerCase()
      const counts = terms.map((term) => lower.split(term).length - 1)
      const distinct = counts.filter((count) => count > 0).length
      if (distinct === 0) continue
      scored.push({
        passage: { item_title: item.title, item_kind: item.kind, location: section.label, text: passageAround(section.text, terms) },
        distinct,
        hits: counts.reduce((a, b) => a + b, 0),
        itemIndex,
      })
    }
  })
  scored.sort((a, b) => b.distinct - a.distinct || b.hits - a.hits)
  const perItem = new Map<number, number>()
  const out: LookupPassage[] = []
  for (const entry of scored) {
    const used = perItem.get(entry.itemIndex) ?? 0
    if (used >= 2) continue
    perItem.set(entry.itemIndex, used + 1)
    out.push(entry.passage)
    if (out.length >= max) break
  }
  return out
}

export type LookupResult =
  | { status: 'ok'; passages: LookupPassage[]; count: number; note: string }
  | { status: 'nothing_found'; passages: []; count: 0; note: string }
  | { status: 'unavailable'; passages: []; count: 0; note: string }

/** Items the database may hand back for one search: the ones that mention a term, newest first. */
const SEARCH_ITEM_LIMIT = 40

export async function searchKnowledge(client: SupabaseClient, workspaceId: string, query: string): Promise<LookupResult> {
  const terms = lookupTerms(query)
  if (terms.length === 0) {
    return { status: 'nothing_found', passages: [], count: 0, note: 'Give one or more words to search for.' }
  }
  // Filtered in the database (`search_knowledge_items`): only items that mention a term travel, not the
  // whole shelf (up to 200 files of 300 KB each) on every call.
  const { data, error } = await client.rpc('search_knowledge_items', {
    p_workspace_id: workspaceId,
    p_terms: terms,
    p_limit: SEARCH_ITEM_LIMIT,
  })
  if (error) {
    return { status: 'unavailable', passages: [], count: 0, note: 'The knowledge shelf could not be read just now. Carry on without it; do not say it is empty.' }
  }
  const items = ((data ?? []) as Array<{ title: string; kind: KnowledgeItemKind; sections: KnowledgeSection[] | null }>)
    .map((row) => ({ ...row, sections: row.sections ?? [] }))
  const passages = rankPassages(items, terms)
  return passages.length > 0
    ? { status: 'ok', passages, count: passages.length, note: LOOKUP_NOTE }
    : { status: 'nothing_found', passages: [], count: 0, note: `Nothing on this client's knowledge shelf mentions ${terms.join(', ')}.` }
}

/**
 * ENG-890 follow-up (PR #1247 review, round 3 findings 4, 7, 11 and 14) — two things a research result
 * must say so the agent never claims coverage it does not have:
 *
 * - `background_not_researched`: background parts that are NOT in the article, and why (the guard
 *   dropped them, or the research could not reach them). The article is still made from the rest.
 * - `replaced_research`: this article REPLACES the one researched earlier this turn — a piece is built
 *   from one article (the KD8 root cause of staging run ffaf47da).
 *
 * One module, emitted by BOTH producers and declared in every layer between them and the model (the
 * durable `research` / `persist_article` checkpoints and both output contracts), like
 * `source-quality-fields.ts`. Pure (zod only): it is compiled into the workflow bundle.
 */
import { z } from 'zod'

export const BACKGROUND_NOT_RESEARCHED_REASONS = [
  // The server-side guard (`background-guard.ts`).
  'not_asked',
  'unverifiable',
  // The research engine (`researchTopicToArticle`).
  'out_of_time',
  'no_slot',
  'needs_subject',
  'uncorroborated_social',
  // ENG-1218 — the operator ruled out a web search, so only their pasted links were read.
  'pasted_sources_only',
] as const

export type BackgroundNotResearchedReason = (typeof BACKGROUND_NOT_RESEARCHED_REASONS)[number]

export interface BackgroundNotResearched {
  part: string
  reason: BackgroundNotResearchedReason
}

/** Checkpoint shape: bounded, enum-constrained. The part is model-written text, never page text. */
export const backgroundNotResearchedSchema = z.array(z.strictObject({
  part: z.string().trim().min(1).max(300),
  reason: z.enum(BACKGROUND_NOT_RESEARCHED_REASONS),
})).max(10)

export const replacedArticleSchema = z.strictObject({
  articleId: z.string().trim().min(1).max(500),
  title: z.string().trim().max(500),
})

export type ReplacedArticle = z.infer<typeof replacedArticleSchema>

const REASON_WORDS: Record<BackgroundNotResearchedReason, string> = {
  not_asked: 'the operator did not ask for it',
  unverifiable: 'the operator\'s request could not be verified',
  out_of_time: 'the research ran out of time or budget after the main topic',
  no_slot: 'the pasted links left no source slot for it',
  needs_subject: 'no subject could be found to research it against',
  uncorroborated_social: 'the pasted posts had no independent source, so no background was added',
  pasted_sources_only: 'the operator said to use only their pasted links (no web search), so it was not searched',
}

export type BackgroundNotResearchedFields = Readonly<{
  background_not_researched?: {
    parts: Array<{ part: string; reason: BackgroundNotResearchedReason }>
    note: string
  }
}>

/** The block the model reads; absent when every requested part was researched. */
export function backgroundNotResearchedFields(entries: readonly BackgroundNotResearched[] | undefined): BackgroundNotResearchedFields {
  const parts = (entries ?? []).slice(0, 10).map((entry) => ({ part: entry.part.slice(0, 300), reason: entry.reason }))
  if (parts.length === 0) return {}
  const listed = parts.map((entry) => `"${entry.part}" (${REASON_WORDS[entry.reason]})`).join('; ')
  return {
    background_not_researched: {
      parts,
      note: `These background parts were NOT researched and are NOT in the article: ${listed}. Do not say `
        + 'the piece covers them. If the operator asked for one, tell them plainly that the piece does not cover it.',
    },
  }
}

export type ReplacedResearchFields = Readonly<{
  replaced_research?: { title: string; note: string }
}>

/** The block the model reads when this research replaced an earlier article this turn. */
export function replacedResearchFields(replaced: ReplacedArticle | undefined): ReplacedResearchFields {
  if (!replaced) return {}
  const title = replaced.title.trim() || 'untitled'
  return {
    replaced_research: {
      title,
      note: `This replaces the article researched earlier this turn ("${title}"); a piece is built from ONE `
        + 'article, so the earlier research is not in anything generated next. Never tell the operator it is.',
    },
  }
}

/** Read the checkpoint copies back, tolerating their absence (a replay of an older checkpoint). */
export function parseBackgroundNotResearched(value: unknown): BackgroundNotResearched[] | undefined {
  const parsed = backgroundNotResearchedSchema.safeParse(value)
  return parsed.success && parsed.data.length > 0 ? parsed.data : undefined
}

export function parseReplacedArticle(value: unknown): ReplacedArticle | undefined {
  const parsed = replacedArticleSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/**
 * PR #1247 review, round 3 finding 14 — did this research REPLACE an article researched earlier this
 * turn? The earlier identity is the turn's last successful research (`research.articleId`, KD8), read
 * before this call wrote its own; its title is read back for the note. Best-effort: a failed title read
 * still says the article was replaced, without the title.
 */
export async function loadReplacedArticle(
  client: { from: (table: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  earlierArticleId: string | null | undefined,
  articleId: string,
): Promise<ReplacedArticle | undefined> {
  const earlier = earlierArticleId?.trim()
  if (!earlier || earlier === articleId) return undefined
  try {
    const { data } = await client.from('news').select('title').eq('news_id', earlier).maybeSingle()
    const title = typeof (data as { title?: unknown } | null)?.title === 'string' ? (data as { title: string }).title : ''
    return { articleId: earlier.slice(0, 500), title: title.slice(0, 500) }
  } catch {
    return { articleId: earlier.slice(0, 500), title: '' }
  }
}

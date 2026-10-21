/**
 * ENG-1527 (ENG-1505 piece 8, 4/5) — the knowledge brief, shaped for the agents' prompts: the writer's
 * brand block (`prepareRun`), the chat (`workspace-context.ts`), the morning brief, reel copy and the
 * styled video writer. The one place it is read for a prompt; never throws (a failed read is "could
 * not be read", never "none"), the approval notes' contract.
 *
 * ─── Background, never a source ───
 *
 * The brief is written from the client's own material and has not been checked by anyone. So the
 * block says, every time: shape the angle, framing and examples with it; never quote it, and never
 * state a number, date or name from it as fact — only the Confirmed facts and the cited sources may
 * be stated. It never overrides Voice or the guideline. It never enters `news.sources` or the
 * excerpts the claim gate reads (critical-invariants: one source-selection result).
 *
 * ─── Defused before it is placed ───
 *
 * The brand block is parsed as well as read: `redLinesPromptBlock` and `extractStrictGuidelineRules`
 * hoist the first `- **Red lines…:**` / `- **Things we never do…:**` bullet anywhere in it, and the
 * pipeline detects blocks by a heading at the start of a line (`startsALine`). A brief line shaped like
 * either would be read as the client's rule, so its bold markers come off and its headings drop a level
 * (`### …` never starts a line the way a `## …` block heading does) before it is wrapped.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { wrapUserContent } from '@/lib/ai/prompt-safety'

export const KNOWLEDGE_BRIEF_HEADING = '## WHAT THIS CLIENT KNOWS (BACKGROUND ONLY)'
/**
 * The writer's and the chat's copy: the whole brief as generated — up to 8,000 characters of text plus
 * the "in their own words" passages (about 3,000) — so the cap that cuts an edited, longer one never
 * cuts a generated one's passages.
 */
export const BRIEF_PROMPT_MAX_CHARS = 11_500
/** Reel copy and the styled writer read an excerpt: their prompts are short. */
export const BRIEF_EXCERPT_CHARS = 1_500
/** The morning's excerpt is shorter still: it shares a 16k prompt with the day's candidates. */
export const MORNING_BRIEF_EXCERPT_CHARS = 600

/** True when `heading` starts a line of `text` (a `### …` line never matches a `## …` heading). PURE. */
export function startsALine(text: string, heading: string): boolean {
  return new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm').test(text)
}

/** The brief's text, made safe to sit inside a parsed prompt block. PURE. */
export function defuseBriefText(body: string, maxChars: number): string {
  const lines = body
    .replace(/\r\n?/g, '\n')
    .split('\n')
    // `## Heading` → `### Heading`: never a top-level block heading the pipeline looks for.
    .map((line) => line.replace(/^(#{1,5})(\s)/, '$1#$2'))
    // No bold labels: a `- **Red lines:**` bullet here must not be hoisted as the client's rule.
    .map((line) => line.replace(/\*\*/g, ''))
  const text = lines.join('\n').trim()
  if (text.length <= maxChars) return text
  const cut = text.slice(0, maxChars)
  const at = cut.lastIndexOf('\n\n')
  return `${(at > maxChars / 2 ? cut.slice(0, at) : cut).trim()}\n\n(The brief continues; the rest was left out here.)`
}

/** How the block names its version, so a piece's record can say which brief it was written with. */
export const BRIEF_VERSION_LINE = /^Knowledge brief version (\d+)\.$/m

/** The block, or null for an empty brief. PURE. */
export function knowledgeBriefBlock(body: string, versionNumber: number | null = null, maxChars = BRIEF_PROMPT_MAX_CHARS): string | null {
  const text = defuseBriefText(body, maxChars)
  if (!text) return null
  return [
    KNOWLEDGE_BRIEF_HEADING,
    '',
    ...(versionNumber ? [`Knowledge brief version ${versionNumber}.`] : []),
    "Background from the client's own material: their positions, frameworks, ways of explaining, terms and the",
    'questions their audience asks. Use it to choose the angle, the framing and the examples. It is NOT a source:',
    'never quote it, and never state a number, date, name or claim from it as fact. Only the confirmed facts, the',
    "brand's approved claims, the operator's own words and the cited sources may be stated. Where it disagrees with",
    'the editorial guideline or the Voice, they win.',
    '',
    wrapUserContent('knowledge_brief', text, text.length),
  ].join('\n')
}

/** A short excerpt for the prompts that cannot carry the whole brief: its first sections, no passages. PURE. */
export function knowledgeBriefExcerpt(body: string, maxChars = BRIEF_EXCERPT_CHARS): string | null {
  // The "in their own words" passages are for the writer; an excerpt keeps the explanation.
  const withoutPassages = body.replace(/\n?## In their own words[\s\S]*$/i, '')
  const text = defuseBriefText(withoutPassages, maxChars)
  return text || null
}

export type BriefDelivery = { ok: true; body: string | null; versionNumber: number | null } | { ok: false }

/** The current brief's text, or null when there is none. `ok: false` when it could not be read. */
export async function loadKnowledgeBrief(client: SupabaseClient, workspaceId: string): Promise<BriefDelivery> {
  try {
    const { data, error } = await client
      .from('workspace_knowledge_briefs')
      .select('body_md, version_number')
      .eq('client_workspace_id', workspaceId)
      .eq('is_current', true)
      .maybeSingle()
    if (error) return { ok: false }
    const row = data as { body_md?: unknown; version_number?: unknown } | null
    const body = typeof row?.body_md === 'string' && row.body_md.trim() ? row.body_md : null
    return { ok: true, body, versionNumber: typeof row?.version_number === 'number' ? row.version_number : null }
  } catch {
    return { ok: false }
  }
}

/** The writer's and the chat's block. Never throws. */
export async function deliverKnowledgeBrief(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ ok: boolean; block: string | null; versionNumber: number | null }> {
  const brief = await loadKnowledgeBrief(client, workspaceId)
  if (!brief.ok) return { ok: false, block: null, versionNumber: null }
  return { ok: true, block: brief.body ? knowledgeBriefBlock(brief.body, brief.versionNumber) : null, versionNumber: brief.versionNumber }
}

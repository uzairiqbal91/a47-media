import { callOpenRouter, GROK_SEARCH_MODEL } from '@/lib/ai/openrouter'
import { wrapUserContent } from '@/lib/ai/prompt-safety'

import { WATCHED_ACCOUNT_PLATFORMS, type WatchedAccountPlatform } from './types'

/**
 * ENG-1025 — the AI suggests the accounts a brand's watch list should follow.
 *
 * Once the watch list LEADS the morning, its quality decides the day: "ranks higher when more of your
 * accounts posted it" only works when several accounts cover the same news. So setup proposes 15–20
 * Instagram and TikTok accounts from the brand's beat and audience, and the client ticks the ones
 * they want. Existing workspaces get the same list minus what they already watch, up to 25.
 *
 * A live-search model, because handles change and a model's memory of them is stale. Every handle
 * is still only a SUGGESTION: the client ticks it, and ticking runs the existing readability check
 * (`watched-accounts/check`) before it is saved — a made-up handle is refused there, at no cost here.
 */

export const SUGGESTION_TIMEOUT_MS = 60_000
export const MAX_SUGGESTIONS = 20

export interface WatchAccountSuggestion {
  platform: WatchedAccountPlatform
  handle: string
  name: string
  why: string
}

const SYSTEM_PROMPT = [
  'You suggest Instagram and TikTok accounts a newsroom should WATCH to see what its audience is',
  'talking about each morning. The watch list decides what the newsroom covers, so it must reflect',
  'what the READERS follow and talk about — not only what newspapers publish.',
  '',
  'EVERY account must be ON THE BEAT given below: it posts about the subjects that beat names, for the',
  'readers and places it names. An account off the beat is wrong however popular it is — food pages',
  'for a fintech newsroom, Dubai lifestyle for an East Africa infrastructure desk.',
  '',
  'Within the beat, suggest a MIX of kinds of account, not only newspapers: specialist and trade',
  'pages, community and city pages, the companies, regulators and institutions the beat covers, and',
  'the creators the readers actually follow on those subjects. At most a THIRD may be general news',
  'outlets or government accounts. Several accounts should cover overlapping subjects — overlap is',
  'how the newsroom tells a big story from a small one.',
  '',
  'Every account must post REAL things that happen — openings, launches, prices, events, results,',
  'rule changes — in the language the readers use. Do NOT suggest: accounts that mostly advertise,',
  'meme or motivational pages, giveaway accounts, personal influencers with no news, or accounts you',
  'cannot confirm exist. Search the web to confirm each handle.',
  '',
  'Reply with one JSON object and nothing else:',
  '{"accounts": [{"platform": "instagram", "handle": "techcabal", "name": "TechCabal", "why": "African tech and digital economy news"}]}',
  'platform is exactly "instagram" or "tiktok"; handle has no @ and no URL; why is at most 12 words.',
].join('\n')

const HANDLE_RE = /^[a-z0-9._]{2,30}$/

/** Keep only well-formed, new, distinct handles on the two platforms we read. */
export function parseSuggestions(
  raw: string,
  existing: readonly { platform: string; handle: string }[],
  max = MAX_SUGGESTIONS,
): WatchAccountSuggestion[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    return []
  }
  const list = (parsed as { accounts?: unknown })?.accounts
  if (!Array.isArray(list)) return []
  const taken = new Set(existing.map((a) => `${a.platform}:${a.handle.replace(/^@/, '').toLowerCase()}`))
  const out: WatchAccountSuggestion[] = []
  for (const entry of list) {
    const platform = (entry as { platform?: unknown })?.platform
    const handle = String((entry as { handle?: unknown })?.handle ?? '').trim().replace(/^@/, '').toLowerCase()
    if (!(WATCHED_ACCOUNT_PLATFORMS as readonly string[]).includes(platform as string)) continue
    if (!HANDLE_RE.test(handle)) continue
    const key = `${platform}:${handle}`
    if (taken.has(key)) continue
    taken.add(key)
    out.push({
      platform: platform as WatchedAccountPlatform,
      handle: `@${handle}`,
      name: String((entry as { name?: unknown })?.name ?? handle).replace(/\s+/g, ' ').trim().slice(0, 80),
      why: String((entry as { why?: unknown })?.why ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    })
    if (out.length >= max) break
  }
  return out
}

export interface SuggestWatchAccountsInput {
  beat: string | null
  audience: string
  region: string
  existing: readonly { platform: string; handle: string }[]
  /** How many to ask for — 15–20 at setup; up to the room left under 25 for an existing list. */
  want: number
}

export async function suggestWatchAccounts(
  input: SuggestWatchAccountsInput,
  deps?: { call?: typeof callOpenRouter },
): Promise<WatchAccountSuggestion[]> {
  const want = Math.max(0, Math.min(input.want, MAX_SUGGESTIONS))
  if (want === 0) return []
  const call = deps?.call ?? callOpenRouter
  const user = [
    `Suggest ${want} accounts.`,
    '## The newsroom',
    wrapUserContent('newsroom', [
      `Beat: ${input.beat?.trim() || 'general news'}`,
      `Audience: ${input.audience}`,
      `Region: ${input.region}`,
    ].join('\n')),
    ...(input.existing.length > 0
      ? ['## Already watched — do not suggest these', wrapUserContent('watched', input.existing.map((a) => `${a.platform} ${a.handle}`).join('\n'))]
      : []),
  ].join('\n')
  try {
    const raw = await call(SYSTEM_PROMPT, user, {
      model: GROK_SEARCH_MODEL,
      temperature: 0.2,
      maxTokens: 3_000,
      timeout: SUGGESTION_TIMEOUT_MS,
      maxRetries: 1,
      tag: 'editorial.watch-suggestions',
    })
    return parseSuggestions(raw, input.existing, want)
  } catch (error) {
    console.warn('[watch-list-suggestions] suggestion failed', { error: error instanceof Error ? error.message : String(error) })
    return []
  }
}

import type { TrackedUrl, TurnUrlState } from '@/lib/agent/agent-tools'

/**
 * ENG-176 R13 / ENG-714 — the pasted-link gate, in one place for BOTH producers.
 *
 * The inline executor refused a drafting tool while a pasted link was `unresolved`, `refused` or
 * `asked`; the durable handler that production chat actually runs for `generate_full_pipeline`
 * loaded the turn state only for the article id and never looked at the links. So the assistant
 * could write a piece from another article while the operator's link was an open question — the
 * rule the prompt promises ("do not decide it yourself") was enforced on the path that does not ship.
 */

/** The tools that PRODUCE CONTENT. None of them may run while a source URL is unresolved. */
export const DRAFTING_TOOLS: ReadonlySet<string> = new Set(['generate_full_pipeline', 'generate_video'])

/** URLs whose state still blocks drafting. `read` and `reference_routed` are the only clear states. */
export function blockingUrls(state: TurnUrlState | null | undefined): TrackedUrl[] {
  if (!state) return []
  return state.urls.filter(
    (u) => u.state === 'unresolved' || u.state === 'refused' || u.state === 'asked',
  )
}

/** The refusal a drafting tool returns while a URL is outstanding — it NAMES which one and why. */
export function urlGateRefusal(blocked: TrackedUrl[]): string {
  const lines = blocked.map((u) => {
    if (u.state === 'refused') {
      return `- ${u.url} — could not be read${u.detail ? `: ${u.detail}` : ''}`
    }
    if (u.state === 'asked') {
      return `- ${u.url} — is this a SOURCE to write from, or a visual REFERENCE to copy the look of?`
    }
    return `- ${u.url} — not read yet`
  })
  const anyUnresolved = blocked.some((u) => u.state === 'unresolved')
  const next = anyUnresolved
    ? 'Call research_topic with that URL in `source_urls` first — it fetches and cites the page. '
    : ''
  return (
    `The operator pasted a link this turn that is not resolved, so no content can be produced yet:\n` +
    `${lines.join('\n')}\n${next}` +
    'Do NOT research the topic instead, and do not describe the link as though you had read it — ' +
    'tell the operator plainly what happened and what you need from them.'
  )
}

/**
 * ENG-714 (half 2) — which research failures say something about the OPERATOR'S LINK.
 *
 * Only a pinned read that failed, or too many pinned links, means "your link could not be read".
 * A search-backend outage, a synthesis error, or a verdict of no survivors is not a fact about the
 * link — the inline executor already knew this; the durable handler marked every pasted URL refused
 * on ANY failure, with the outage text as the link's "reason".
 */
export function researchFailureRefusesUrls(reason: string | undefined | null): boolean {
  return reason === 'pinned_read_failed' || reason === 'too_many_source_urls'
}

/**
 * ENG-1958 — "a 30-second fast-cut podcast trailer from <YouTube link>" once went to
 * `generate_full_pipeline` with modality "audio" (its description calls audio "a podcast/voice
 * piece") and made a voice short instead of a video cut from the footage. The same message an hour
 * earlier went to `make_reel`. A cut of a pasted video is never an audio or written piece: refuse in
 * the one helper both producers call, and point the model at the video tool.
 *
 * Narrow on purpose: only when the operator pasted a video link THIS turn (the loop records it from
 * their own message, never from a tool argument) AND the piece is described as a trailer, reel,
 * highlight, montage or fast/quick cuts. A video SCRIPT stays text, and audio about a video ("a
 * voice summary of this talk") is still allowed.
 */
const VIDEO_LINK_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com', 'tiktok.com', 'instagram.com',
  'x.com', 'twitter.com', 'facebook.com', 'fb.watch', 'vimeo.com',
] as const

function isVideoLink(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, '')
    return VIDEO_LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
  } catch {
    return false
  }
}

const VIDEO_CUT_WORDS = /\b(trailers?|teasers?|reels?|highlights?|montages?|sizzle|supercuts?|(?:fast|quick|jump)[- ]?cuts?|cut[- ]?downs?)\b/i
const SCRIPT_WORDS = /\b(scripts?|storyboards?|shot list)\b/i

/** The refusal for a video-cut ask sent to an audio/text pipeline, or `null` when the call may proceed. */
export function videoCutAskRefusal(
  args: Record<string, unknown>,
  state: TurnUrlState | null | undefined,
): string | null {
  const modality = String(args.modality ?? args.format ?? '').toLowerCase()
  if (modality !== 'audio' && modality !== 'text') return null
  if (!state?.urls.some((u) => isVideoLink(u.url))) return null
  const words = `${String(args.format_description ?? '')} ${String(args.instructions ?? '')}`
  if (!VIDEO_CUT_WORDS.test(words)) return null
  if (modality === 'text' && SCRIPT_WORDS.test(words)) return null
  return (
    'Nothing was made: the operator pasted a video link and asked for a trailer / reel / highlight / fast cuts of it. '
    + 'That is a VIDEO cut from the real footage, never an audio or written piece. Call make_reel with the video link '
    + 'in post_url (it plans the cuts, music and end card for the operator to approve). If make_reel is not among your '
    + 'tools, say plainly that videos cannot be made here; do not make an audio or text version instead.'
  )
}

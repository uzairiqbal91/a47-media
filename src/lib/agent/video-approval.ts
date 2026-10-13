/**
 * ENG-1181 (B0) — a finished VIDEO is approved by a person, never by the agent (Andre, 9 Oct: "only a
 * person can approve a reel; the agent never approves one"). A reposted clip reel cites no sources, so
 * its piece is `creative`; what keeps that safe is a person watching the finished video before it can
 * post (critical-invariants, ENG-1032). Morning reels also need the card's own stamp; a chat reel has
 * no card, so this refusal is what holds the line for it.
 */
import { CLIP_REEL_KIND, SLIDESHOW_REEL_KIND, STYLED_VIDEO_KIND, isMadeVideoKind } from '@/lib/content/agent-media-kinds'

/** The sentence the agent relays when asked to approve a video; null for anything that is not one. */
export function agentVideoApprovalRefusal(content: unknown): string | null {
  const kind = content && typeof content === 'object' ? (content as { kind?: unknown }).kind : null
  if (!isMadeVideoKind(kind)) return null
  const what = kind === CLIP_REEL_KIND ? 'a reposted video reel'
    : kind === SLIDESHOW_REEL_KIND ? 'a photo slideshow video'
      : kind === STYLED_VIDEO_KIND ? 'a style-matched video'
        : 'a carousel whose first slide is a video'
  return `Not approved. This is ${what}, and only a person may approve one after watching it. Leave it `
    + 'pending review and tell the operator to watch it and approve it in the feed or the piece panel.'
}

/**
 * ENG-1837. A chat message is shown one group of buttons, not the whole catalog.
 *
 * Unclear messages keep every tool the workspace already allows. A clear message
 * is cut down to the buttons for that job. Publish stays in the offer only when
 * the workspace list already includes it. The approval check stays in the executor.
 */

import { isStandaloneGreeting } from './conversation-title'
import type { AgentToolName } from './tool-registry'

const CONTROL = ['ask_operator', 'complete_task'] as const satisfies readonly AgentToolName[]

const CAROUSEL = /\bcarousels?\b/i
const REEL = /\breels?\b/i
const SLIDESHOW = /\bslideshows?\b/i
const PUBLISH = /\b(?:publish|post it|post this)\b/i
const TRENDING = /\btrending\b/i
const FEED = /\bwhat did we (?:just )?make\b|\bcontent feed\b/i
const ARTICLES = /\barticles?\b/i
const KNOWLEDGE = /\bknowledge\b|\bbrand book\b/i
const RESEARCH = /\bresearch\b/i
const SOCIAL = /\b(?:watch(?:\s+this)?|social post|social account|this account|this post)\b|https?:\/\/|www\./i

function withControl(tools: readonly AgentToolName[]): readonly AgentToolName[] {
  return [...tools, ...CONTROL]
}

export type MessageToolOffer =
  | { kind: 'greeting' }
  | { kind: 'group'; tools: readonly AgentToolName[] }
  | { kind: 'mixed' }
  | { kind: 'none' }

/** One read of the message. `none` and `mixed` both keep the list the caller already allowed. */
export function messageToolOffer(text: string | null | undefined): MessageToolOffer {
  const raw = (text ?? '').trim()
  if (!raw) return { kind: 'none' }
  if (isStandaloneGreeting(raw)) return { kind: 'greeting' }

  const makers = [CAROUSEL, REEL, SLIDESHOW].filter((pattern) => pattern.test(raw))
  const wantsPublish = PUBLISH.test(raw)
  const wantsTrending = TRENDING.test(raw)
  const wantsFeed = FEED.test(raw)
  const wantsArticles = ARTICLES.test(raw)
  const wantsKnowledge = KNOWLEDGE.test(raw)
  const wantsResearch = RESEARCH.test(raw)
  const wantsSocial = SOCIAL.test(raw)
  const lookupCount = [wantsTrending, wantsFeed, wantsArticles, wantsKnowledge, wantsResearch, wantsSocial]
    .filter(Boolean).length

  if (makers.length > 1) return { kind: 'mixed' }
  if (makers.length === 1 && (wantsPublish || lookupCount > 0)) return { kind: 'mixed' }
  if (wantsPublish && lookupCount > 0) return { kind: 'mixed' }

  if (makers.length === 1) {
    const maker: AgentToolName = CAROUSEL.test(raw)
      ? 'generate_full_pipeline'
      : REEL.test(raw)
        ? 'make_reel'
        : 'make_slideshow'
    // ENG-2052 — a maker needs the article that research_topic returns in the same message
    // ("make a carousel about X"), so research always comes with it.
    return { kind: 'group', tools: withControl(['research_topic', maker]) }
  }

  if (wantsPublish) return { kind: 'group', tools: withControl(['publish_content']) }

  if (lookupCount > 1) {
    const researchPack = wantsResearch && wantsTrending && !wantsArticles && !wantsKnowledge && !wantsFeed && !wantsSocial
    if (researchPack) return { kind: 'group', tools: withControl(['research_topic', 'scan_trending']) }
    return { kind: 'mixed' }
  }
  if (wantsTrending) return { kind: 'group', tools: withControl(['scan_trending']) }
  if (wantsFeed) return { kind: 'group', tools: withControl(['list_content_feed']) }
  if (wantsArticles) return { kind: 'group', tools: withControl(['search_articles']) }
  if (wantsKnowledge) return { kind: 'group', tools: withControl(['search_knowledge']) }
  if (wantsResearch) return { kind: 'group', tools: withControl(['research_topic']) }
  if (wantsSocial) return { kind: 'group', tools: withControl(['watch_video', 'read_social_account', 'read_social_post']) }
  return { kind: 'none' }
}

export function offeredToolsForMessage(text: string | null | undefined): readonly AgentToolName[] | null {
  const offer = messageToolOffer(text)
  switch (offer.kind) {
    case 'greeting':
      return []
    case 'group':
      return offer.tools
    case 'mixed':
    case 'none':
      return null
    default: {
      const _exhaustive: never = offer
      return _exhaustive
    }
  }
}

export function toolsShownForMessage(
  text: string | null | undefined,
  workspaceTools: readonly AgentToolName[],
): readonly AgentToolName[] {
  const offer = messageToolOffer(text)
  switch (offer.kind) {
    case 'none':
    case 'mixed':
      return workspaceTools
    case 'greeting':
      return []
    case 'group': {
      const allowed = new Set(workspaceTools)
      return offer.tools.filter((name) => allowed.has(name))
    }
    default: {
      const _exhaustive: never = offer
      return _exhaustive
    }
  }
}

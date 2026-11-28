/**
 * ENG-1900. MCP offers the same group a Mission Control chat offers.
 * The rules stay in tool-bundle.ts. This only keeps names already in the list
 * it is given. That list is the role-filtered set. A group never adds a tool.
 * An unclear message keeps the full list, including video tools that are not chat tools.
 */

import { messageToolOffer } from '@/lib/agent/tool-bundle'

/** Ads tools on this server. Other names that are an ad tool join the same group. */
export const MCP_AD_GROUP_NAMES = [
  'make_ad',
  'resize_ad',
  'my_brand',
  'check_ad',
  'plan_ad',
  'review_stills',
  'list_ad_templates',
  'search_ad_library',
] as const

const AD_INTENT = /\b(?:ads?|advert(?:isement|ising)?s?|commercials?)\b|\bmy brand\b/i
const AD_NAME = /(?:^|_)ad(?:_|$)/

function isAdTool(name: string): boolean {
  return (MCP_AD_GROUP_NAMES as readonly string[]).includes(name) || AD_NAME.test(name)
}

function adTools(allowed: readonly string[]): string[] {
  const allowedSet = new Set(allowed)
  const named = MCP_AD_GROUP_NAMES.filter((name) => allowedSet.has(name))
  const namedSet = new Set<string>(named)
  const extras = allowed.filter((name) => !namedSet.has(name) && AD_NAME.test(name))
  return [...named, ...extras]
}

/**
 * A follow-up the group would hide, kept when the caller may already use it.
 * `get_watch_result` answers a watch that is still running (ENG-2034), `get_stills_result` stills (ENG-2358).
 * `list_workspaces` is how a caller learns a workspace id, `add_brand` how it makes one (ENG-2105), and
 * `set_up_brand_voice` how a new brand gets its voice (ENG-2106), and `archive_brand` how one is removed (ENG-2110).
 */
const ALWAYS_LISTED = [
  'get_watch_result',
  'get_stills_result',
  'list_workspaces',
  'add_brand',
  'set_up_brand_voice',
  'archive_brand',
  'list_channels',
  'list_ready_posts',
  'post_it',
  'get_post_status',
  'skip_post',
] as const

export function mcpToolsForMessage(
  text: string | null | undefined,
  allowed: readonly string[],
): readonly string[] {
  const grouped = groupedToolsForMessage(text, allowed)
  // A greeting lists no tools at all, and that stays so.
  if (grouped.length === 0) return grouped
  const keep = ALWAYS_LISTED.filter((name) => allowed.includes(name) && !grouped.includes(name))
  return keep.length > 0 ? [...grouped, ...keep] : grouped
}

function groupedToolsForMessage(
  text: string | null | undefined,
  allowed: readonly string[],
): readonly string[] {
  const raw = (text ?? '').trim()
  if (!raw) return [...allowed]
  const offer = messageToolOffer(raw)
  const allowedSet = new Set(allowed)
  if (AD_INTENT.test(raw)) {
    switch (offer.kind) {
      case 'group':
      case 'mixed':
        return [...allowed]
      case 'greeting':
      case 'none':
        return adTools(allowed)
      default: {
        const _exhaustive: never = offer
        return _exhaustive
      }
    }
  }
  switch (offer.kind) {
    case 'greeting':
      return []
    case 'mixed':
    case 'none':
      return [...allowed]
    case 'group':
      return offer.tools.filter((name) => allowedSet.has(name))
    default: {
      const _exhaustive: never = offer
      return _exhaustive
    }
  }
}

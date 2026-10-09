/**
 * ENG-1182 — chat reels are offered only where switched on (staging first): the chat reel's price
 * awaits Andre's written OK before production (a billing change, AGENTS.md). Dependency-free, so the
 * prompt builder and the tool catalog can read it.
 */
export function chatReelsEnabled(): boolean {
  return process.env.CHAT_REELS_ENABLED === 'true'
}

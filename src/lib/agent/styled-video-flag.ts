/**
 * ENG-1269 (V5) — style-matched videos in chat (ENG-1264) are offered only where switched on
 * (STYLED_VIDEO_ENABLED, staging first). With it on, every chat reel is made in the brand's video
 * style kit; with it off, chat reels work exactly as before. Needs chat reels on too. Dependency-free,
 * so the prompt builder and the tool catalog can read it.
 */
import { chatReelsEnabled } from './chat-reels-flag'

export function styledVideoEnabled(): boolean {
  return chatReelsEnabled() && process.env.STYLED_VIDEO_ENABLED === 'true'
}

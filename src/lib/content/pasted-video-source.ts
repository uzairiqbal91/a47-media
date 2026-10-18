/**
 * ENG-1383 (Andre, 18 Oct) — a highlight reel OF a video the operator pasted may post with that video
 * as its only source (content class `pasted_video`), as long as the caption says so plainly:
 * "From @cb_doge's own footage." The line is built from the piece's SERVER-MANAGED `sources` (the
 * trigger-guarded column), never from caption text a person or the model wrote, and the publish gate
 * puts it back on any caption that ships without it.
 */
import { postAccount } from './own-post-source'

interface FlagSource {
  url?: unknown
  source_name?: unknown
}

/** A bare handle ("cb_doge") reads as one ("@cb_doge"); a channel's name ("Y Combinator") stays as it is. */
function creatorName(source: FlagSource): string {
  const named = typeof source.source_name === 'string' ? source.source_name.trim() : ''
  const url = typeof source.url === 'string' ? source.url : ''
  const account = named || postAccount(url)
  if (!account) return hostOf(url)
  const bare = account.replace(/^@+/, '')
  return /^[A-Za-z0-9._]+$/.test(bare) ? `@${bare}` : account
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

/** The plain flag line for a `pasted_video` piece; null when its sources name no video. PURE. */
export function pastedVideoFlagLine(sources: unknown): string | null {
  const first = Array.isArray(sources) ? (sources[0] as FlagSource | undefined) : undefined
  if (!first || typeof first !== 'object') return null
  const name = creatorName(first)
  return name ? `From ${name}'s own footage.` : null
}

/** The caption with the flag line as its own last paragraph, added once. PURE. */
export function withPastedVideoFlag(caption: string, flag: string): string {
  if (caption.includes(flag)) return caption
  const trimmed = caption.trimEnd()
  return trimmed ? `${trimmed}\n\n${flag}` : flag
}

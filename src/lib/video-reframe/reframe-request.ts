import { NextResponse } from 'next/server'
import { isReframeMode, isReframeResolution, parseRatio, REFRAME_PROMPT_MAX_CHARS } from './reframe-shape'
import { ReframeError, type ReframeChoice, type ReframeSourceInput } from './reframe-service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ParsedReframeBody {
  source: ReframeSourceInput
  choice: ReframeChoice
  shownCents: number | null
  /** AI fill: the job id the browser picked and saved on the block before calling, so a reload resumes it. */
  reframeId: string | null
}

function fraction(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null
}

/**
 * `{ generationId | uploadUrl, mode, aspectRatio, resolution?, prompt?, position?, shownCents?, reframeId? }`
 * from a request body, or null.
 */
export function parseReframeBody(body: unknown): ParsedReframeBody | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (!isReframeMode(b.mode)) return null
  if (!parseRatio(b.aspectRatio)) return null
  let source: ReframeSourceInput
  if (typeof b.generationId === 'string' && UUID.test(b.generationId)) source = { generationId: b.generationId }
  else if (typeof b.uploadUrl === 'string' && b.uploadUrl.length < 2048) source = { uploadUrl: b.uploadUrl }
  else return null
  const resolution = b.resolution === undefined || b.resolution === null ? '720p' : b.resolution
  if (!isReframeResolution(resolution)) return null
  if (b.prompt !== undefined && b.prompt !== null && typeof b.prompt !== 'string') return null
  const prompt = typeof b.prompt === 'string' && b.prompt.trim() ? b.prompt.trim().slice(0, REFRAME_PROMPT_MAX_CHARS) : null
  const raw = b.position as { x?: unknown; y?: unknown } | null | undefined
  const x = fraction(raw?.x)
  const y = fraction(raw?.y)
  const position = b.mode === 'crop_follow' && x !== null && y !== null ? { x, y } : null
  const shownCents = typeof b.shownCents === 'number' && Number.isInteger(b.shownCents) && b.shownCents >= 0 ? b.shownCents : null
  return {
    source,
    choice: { mode: b.mode, aspectRatio: (b.aspectRatio as string).trim(), resolution, prompt, position },
    shownCents,
    reframeId: typeof b.reframeId === 'string' && UUID.test(b.reframeId) ? b.reframeId.toLowerCase() : null,
  }
}

export function reframeErrorResponse(error: unknown, tag: string): NextResponse {
  if (error instanceof ReframeError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
  }
  console.error(`[video-reframe] ${tag} failed:`, error)
  return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
}

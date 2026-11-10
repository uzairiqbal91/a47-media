import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readUsageLeftCents } from '@/lib/usage/usage-left'
import { loadStaffAndUnlimitedIds } from '@/lib/usage/workspace-payer'
import { isUpscaleTarget, UpscaleError, type UpscaleSourceInput } from '@/lib/video-upscale/upscale-service'
import type { UpscaleTarget } from '@/lib/ai/topaz-video-upscale'
import { parseTopazChoice, type TopazChoice } from '@/lib/ai/topaz-models'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ParsedUpscaleBody {
  source: UpscaleSourceInput
  target: UpscaleTarget
  choice: TopazChoice
  shownCents: number | null
  /** ENG-1984: the id the browser picked for this run, so a resent start replays it. */
  upscaleId: string | null
}

/** `{ generationId | uploadUrl, target, model?, settings?, shownCents?, upscaleId? }` from a request body, or null. */
export function parseUpscaleBody(body: unknown): ParsedUpscaleBody | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (!isUpscaleTarget(b.target)) return null
  let source: UpscaleSourceInput
  if (typeof b.generationId === 'string' && UUID.test(b.generationId)) source = { generationId: b.generationId }
  else if (typeof b.uploadUrl === 'string' && b.uploadUrl.length < 2048) source = { uploadUrl: b.uploadUrl }
  else return null
  const choice = parseTopazChoice(b.model, b.settings)
  if (!choice) return null
  const shownCents = typeof b.shownCents === 'number' && Number.isInteger(b.shownCents) && b.shownCents > 0 ? b.shownCents : null
  const upscaleId = typeof b.upscaleId === 'string' && UUID.test(b.upscaleId) ? b.upscaleId.toLowerCase() : null
  return { source, target: b.target, choice, shownCents, upscaleId }
}

export function upscaleErrorResponse(error: unknown, tag: string): NextResponse {
  if (error instanceof UpscaleError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
  }
  console.error(`[video-upscale] ${tag} failed:`, error)
  return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
}

/**
 * Usage left to show beside a quote, or null for someone with `publishers.unlimited_usage` (never
 * blocked or charged). Staff without it are charged like anyone else (ENG-1306), so they see it.
 * A failed lookup shows the figure: the charge itself is decided by `deduct_credits`, not here.
 */
export async function quoteUsageLeftCents(service: SupabaseClient, userId: string): Promise<number | null> {
  const [left, unlimited] = await Promise.all([
    readUsageLeftCents(service, userId),
    loadStaffAndUnlimitedIds(service, [userId]).then((ids) => ids.unlimited.has(userId), () => false),
  ])
  return unlimited ? null : left
}

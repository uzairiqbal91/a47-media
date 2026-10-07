/**
 * ENG-1141 — one cost row per finished AI video, whichever vendor made it.
 *
 * Called by every path that moves an `ai_video_generations` row to `completed`: the shared
 * `handleVideoCompletion` (webhooks and polls for Kling, fal, DashScope), the Seedance token
 * reconciles (BytePlus, which report the job's real tokens), the Gemini sync path and the two
 * Higgsfield savers. `external_id` is the generation id, so a webhook and a poll that both finish
 * one video record it once.
 *
 * Fire-and-forget: it reads the row and writes the ledger in the background, never throws, and
 * never delays the completion that called it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { keepAlive } from '@/lib/ai/usage-meter'
import { priceVideo, type VideoCostInput } from './vendor-rates'
import { recordVendorCost } from './record-vendor-cost'

interface VideoCostRow {
  id: string
  provider: string
  model: string
  duration_sec: number | null
  options: unknown
  client_workspace_id: string | null
  publisher_id: string
  billing_input_tier?: string | null
}

export interface VideoUsage {
  /** BytePlus Seedance: completion tokens (2.0) or total tokens (2.5). */
  tokens?: number
  /** Seconds the vendor says it produced (Gemini reports them). */
  outputSeconds?: number
}

function readOptions(options: unknown): Record<string, unknown> {
  return options && typeof options === 'object' && !Array.isArray(options) ? options as Record<string, unknown> : {}
}

/** What a row says about its own job, in the rate table's terms. Pure; exported for tests. */
export function videoCostInput(row: VideoCostRow, usage: VideoUsage = {}): VideoCostInput {
  const options = readOptions(row.options)
  const references = Array.isArray(options.references) ? options.references as Array<{ role?: unknown; durationSec?: unknown }> : []
  const referenceSeconds = references.reduce(
    (sum, ref) => ref?.role === 'reference_video' && typeof ref.durationSec === 'number' ? sum + ref.durationSec : sum,
    0,
  )
  const optionSeconds = typeof options.duration === 'number' ? options.duration : null
  const sound = options.generate_audio ?? options.generateAudio
  const tier = row.billing_input_tier
  return {
    provider: row.provider,
    model: row.model,
    resolution: typeof options.resolution === 'string' ? options.resolution : '720p',
    outputSeconds: usage.outputSeconds ?? row.duration_sec ?? optionSeconds ?? 0,
    inputSeconds: referenceSeconds,
    sound: sound === true,
    tokens: usage.tokens,
    seedance25Tier: tier === 'with-reference-video' || tier === 'without-reference-video' ? tier : undefined,
  }
}

interface RecordOptions {
  /** A provider whose cost another path records with better usage (BytePlus: the token reconcile). */
  skipProvider?: string
}

async function recordNow(client: SupabaseClient, generationId: string, usage: VideoUsage, opts: RecordOptions): Promise<void> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id, provider, model, duration_sec, options, client_workspace_id, publisher_id, billing_input_tier')
    .eq('id', generationId)
    .maybeSingle()
  if (error || !data) {
    console.warn('[video-cost] could not read the video row', { generationId, error: error?.message })
    return
  }
  const row = data as VideoCostRow
  if (opts.skipProvider && row.provider === opts.skipProvider) return
  const input = videoCostInput(row, usage)
  const priced = priceVideo(input)
  if (!priced) {
    console.warn('[video-cost] no rate for this video; nothing recorded', { generationId, provider: row.provider, model: row.model, resolution: input.resolution })
    return
  }
  recordVendorCost({
    provider: row.provider,
    operation: 'video_generation',
    costUsd: priced.costUsd,
    basis: priced.basis,
    externalId: row.id,
    units: {
      model: row.model,
      resolution: input.resolution,
      output_seconds: input.outputSeconds,
      ...(input.inputSeconds ? { input_seconds: input.inputSeconds } : {}),
      ...(input.tokens ? { tokens: input.tokens } : {}),
    },
    attribution: { workspaceId: row.client_workspace_id, publisherId: row.publisher_id },
  })
}

/** Record a finished video's cost. Never throws, never awaited. */
export function recordVideoGenerationCost(
  client: SupabaseClient,
  generationId: string,
  usage: VideoUsage = {},
  opts: RecordOptions = {},
): void {
  try {
    keepAlive(recordNow(client, generationId, usage, opts).catch((error: unknown) => {
      console.warn('[video-cost] failed', { generationId, error: error instanceof Error ? error.message : String(error) })
    }))
  } catch {
    // recording must never reach the completion
  }
}

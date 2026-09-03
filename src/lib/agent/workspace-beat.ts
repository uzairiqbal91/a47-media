/**
 * ENG-482 — the workspace's BEAT, as a short server-owned string.
 *
 * ── Why this exists ──
 * The House Lens already reaches the model, in full, through `buildAgentSystemPrompt`. That turned
 * out not to be enough. Asked "give me the top trending news today" on a workspace whose lens
 * declares `topics_covered: ["technology", "business"]`, the scan returned US-Iran strikes, Nepal
 * floods and German grid sabotage — generic world news. The beat was present and the model simply
 * did not apply it, because nothing obliged it to: `scan_trending`'s `subject` is model-written, and
 * the tool never read the lens.
 *
 * A beat the model MAY use is a beat that silently stops being used. So the beat is loaded here,
 * server-side, and travels with the scan as data — the same reasoning that makes the recency window
 * server-derived rather than a date the model types.
 *
 * ── The payload is client-authored text ──
 * `topics_covered` and `target_audience` are the client's own words, typed or pasted by staff. They
 * are wrapped by the caller with `wrapUserContent('topics_covered', …)`; that tag is registered in
 * `STRIPPED_TAG_NAMES`, which is the half that stops the client's answer closing its own wrapper.
 * Never interpolate this string into a prompt unwrapped.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { loadBrandIdentity } from '@/lib/brand/brand-identity'

/** Hard cap. A beat is a phrase, not a document; the scan prompt has to stay small. */
export const BEAT_MAX_CHARS = 400

/**
 * Flatten the lens payload's beat fields into one line.
 *
 * `topics_covered` arrives as an ARRAY from a lens version's `json_payload`
 * (`["technology","business"]`) and as a STRING from an onboarding interview answer. Both shapes are
 * real and both are in production, so both are read rather than one being assumed.
 *
 * Exported for tests: pure, so the shape handling can be proved without a database.
 */
export function beatFromLensPayload(payload: Record<string, unknown> | null | undefined): string | null {
  if (!payload) return null

  const text = (value: unknown): string => {
    if (typeof value === 'string') return value.trim()
    if (Array.isArray(value)) {
      return value.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean).join(', ')
    }
    return ''
  }

  const topics = text(payload.topics_covered)
  const audience = text(payload.target_audience)

  // Topics are the beat. Audience only ever refines them — a workspace that declared an audience but
  // no topics has not said what it covers, and guessing from the audience alone produces exactly the
  // generic steer this module exists to remove.
  if (!topics) return null

  const beat = audience ? `${topics} — for ${audience}` : topics
  return beat.slice(0, BEAT_MAX_CHARS)
}

/**
 * Load this workspace's beat. Never throws: a workspace with no lens simply has no beat, and the
 * scan then behaves exactly as it did before this module existed.
 */
export async function loadWorkspaceBeat(
  workspaceId: string,
  serviceClient: SupabaseClient,
): Promise<string | null> {
  try {
    const brand = await loadBrandIdentity(workspaceId, serviceClient, {
      withImageBranding: false,
      // A scan is a READ, not a generation. Without this it would raise "generation ran without the
      // approved guideline" every time somebody asked what was trending (ENG-316 KTD1).
      suppressGuidelineApprovalAlert: true,
    })
    return beatFromLensPayload(brand.lensPayload)
  } catch (error) {
    console.warn('[scan_trending] could not load workspace beat:', (error as Error).message)
    return null
  }
}

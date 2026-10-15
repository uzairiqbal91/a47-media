import type { SupabaseClient } from '@supabase/supabase-js'

import { resolveVideoConfig, type VideoConfig, type VoiceSource } from '@/lib/brand/video-config'
import { resolveVideoKit } from '@/lib/clip-reel/video-kit-store'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'

/**
 * ENG-481 — what the overview's narrator line needs (the Sound card's, before ENG-1332 folded it
 * into Identity), read once on the server.
 *
 * ─── Why this is not part of `loadBrandBook` ───
 *
 * The Book loader runs for every screen and for the PDF, and none of those need to know which
 * narration voice is picked. The overview does, because its Sound card must say "not set" only
 * when it has actually looked. So the read lives beside the loader and the overview calls both.
 *
 * ─── One brand voice, in two storage shapes ───
 *
 * ENG-481 PR 2 merged the two settings: a workspace has ONE voice, stored either as
 * `brand_kits.cloned_voice_id` (a clone) or as `video_config.voiceSlug` (a catalogue voice), and
 * every narrated output reads it. Both shapes are still reported because the card names the voice,
 * and naming it means looking it up in whichever table holds it.
 *
 * Null means "could not read", never "nothing set": the card renders "could not check" for null,
 * and "not set" only for a read that completed and found nothing.
 */

export interface BrandSoundSummary {
  /** The video narration voice, by display name. Null when none is picked. */
  narrationVoice: { slug: string; name: string } | null
  /** The cloned voice linked for audio-only pieces. Null when none is linked. */
  clonedVoice: { id: string; name: string; status: string } | null
  aspectRatio: VideoConfig['aspectRatio']
  visualStyle: VideoConfig['visualStyle']
}

export async function loadBrandSoundSummary(
  client: SupabaseClient,
  workspaceId: string,
): Promise<BrandSoundSummary | null> {
  try {
    const { data: ws, error: wsError } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .maybeSingle()
    if (wsError) return null
    const kitId = (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id

    // No kit is a completed read that found nothing — every field is honestly unset.
    if (!kitId) {
      const config = resolveVideoConfig(null)
      return {
        narrationVoice: null,
        clonedVoice: null,
        aspectRatio: config.aspectRatio,
        visualStyle: config.visualStyle,
      }
    }

    const { data: kit, error: kitError } = await client
      .from('brand_kits')
      .select('video_config, cloned_voice_id')
      .eq('id', kitId)
      .maybeSingle()
    if (kitError) return null
    const row = kit as { video_config?: unknown; cloned_voice_id?: string | null } | null
    const config = resolveVideoConfig(row?.video_config)

    const [narrationVoice, clonedVoice] = await Promise.all([
      config.voiceSlug ? readNarrationVoice(client, config.voiceSlug, config.voiceSource) : Promise.resolve(null),
      row?.cloned_voice_id ? readClonedVoice(client, row.cloned_voice_id) : Promise.resolve(null),
    ])

    return {
      narrationVoice,
      clonedVoice,
      aspectRatio: config.aspectRatio,
      visualStyle: config.visualStyle,
    }
  } catch {
    return null
  }
}

/**
 * Read by slug with the service client. Safe without an ownership arm only because the brand-kit
 * write route refuses to STORE a slug the actor may not use (`brand-kit/route.ts`); this read
 * trusts that gate rather than repeating it.
 */
async function readNarrationVoice(
  client: SupabaseClient,
  slug: string,
  source: VoiceSource,
): Promise<BrandSoundSummary['narrationVoice']> {
  if (source !== 'voice_samples') return null
  const { data } = await client
    .from('voice_samples')
    .select('slug, voice_label')
    .eq('slug', slug)
    .maybeSingle()
  const row = data as { slug: string; voice_label: string } | null
  return row ? { slug: row.slug, name: row.voice_label } : null
}

async function readClonedVoice(
  client: SupabaseClient,
  id: string,
): Promise<BrandSoundSummary['clonedVoice']> {
  const { data } = await client
    .from('cloned_voices')
    .select('id, name, status')
    .eq('id', id)
    .maybeSingle()
  const row = data as { id: string; name: string; status: string } | null
  return row ? { id: row.id, name: row.name, status: row.status } : null
}

/**
 * ENG-1332 — what the Styles card names: the carousel style and the two video styles new pieces
 * are made in. The carousel style is read from the visual identity the page already loaded; the
 * video styles are resolved exactly as the makers resolve them (`resolveVideoKit`), so the card
 * never names a look the next video will not use.
 */
export interface BrandStylesSummary {
  /** The chosen carousel style's name, "Picked pictures" for a hand-picked selection, or null for the house style. */
  carousel: string | null
  reel: string
  videoCarousel: string
}

export function carouselStyleName(identity: VisualIdentity | null): string | null {
  if (!identity) return null
  if (identity.style_reference_kind === 'reference_set' && identity.style_reference_set_name) return identity.style_reference_set_name
  return (identity.style_reference_asset_ids?.length ?? 0) > 0 ? 'Picked pictures' : null
}

/** `service` must be a service-role client (the styles table has no user grants); null when a read failed. */
export async function loadVideoStyleNames(
  service: SupabaseClient,
  workspaceId: string,
  deps: { resolve?: typeof resolveVideoKit } = {},
): Promise<{ reel: string; videoCarousel: string } | null> {
  const resolve = deps.resolve ?? resolveVideoKit
  try {
    const [reel, videoCarousel] = await Promise.all([
      resolve(service, workspaceId, 'reel', null),
      resolve(service, workspaceId, 'carousel', null),
    ])
    return { reel: reel.name, videoCarousel: videoCarousel.name }
  } catch {
    return null
  }
}

/** The Styles card's summary: the video style names (read in parallel with the page) and the carousel style. */
export function brandStylesSummary(
  videos: { reel: string; videoCarousel: string } | null,
  identity: VisualIdentity | null,
): BrandStylesSummary | null {
  return videos ? { carousel: carouselStyleName(identity), ...videos } : null
}

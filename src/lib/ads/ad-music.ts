/**
 * ENG-2227 — the brand's own ad music.
 *
 * `plan_ad` and `make_ad` pick the music in this order (`pickAdMusic` in plan-ad.ts): the brief's
 * `music`, the brand's saved line (`brand_kits.ad_music`), a line that fits the brand voice's tone,
 * then the style's default (ENG-2210). Everything here reads the brand workspace the ad is for,
 * never the account's personal brand, so two brands under one account get their own music.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { AD_MUSIC_MAX_CHARS, cleanAdMusic, type AdBrief } from '@/lib/ads/plan-ad'

/**
 * Tone words and the music each one suggests. The first group the tone matches wins, so the more
 * specific moods come before the broad ones. Instruments, feel and a rough tempo only: never a song,
 * an artist or a well-known track.
 */
export const AD_VOICE_MUSIC: readonly { words: RegExp; music: string }[] = [
  { words: /\b(playful|cheeky|fun|quirky|whimsical|silly|goofy|cute)\b/i, music: 'bouncy pizzicato strings and marimba with light percussion, about 110 bpm' },
  { words: /\b(luxur(?:y|ious)|premium|elegant|sophisticated|refined|timeless|classy)\b/i, music: 'slow, elegant piano with soft strings, about 70 bpm' },
  { words: /\b(dreamy|moody|late[- ]night|nostalgic|romantic)\b/i, music: 'dreamy bedroom-pop with a low, warm synth pad and soft finger snaps, about 80 bpm' },
  { words: /\b(calm|soothing|gentle|serene|peaceful|soft|mindful|relaxed)\b/i, music: 'a calm, warm synth pad with soft piano notes, about 70 bpm' },
  { words: /\b(rugged|outdoorsy|adventurous|rustic|earthy)\b/i, music: 'a driving folk stomp with kick drum, hand claps and bright banjo, about 110 bpm' },
  { words: /\b(bold|loud|energetic|high[- ]energy|hype|hyped|punchy|vibrant|edgy|exciting|dynamic|confident)\b/i, music: 'punchy, driving drums with hand claps and a bright synth hook, about 120 bpm' },
  { words: /\b(warm|friendly|cosy|cozy|homely|honest|wholesome|approachable|down[- ]to[- ]earth|caring)\b/i, music: 'warm fingerpicked acoustic guitar with a soft brushed drum, about 90 bpm' },
  { words: /\b(modern|minimal|minimalist|clean|sleek|smart|witty|clever|techy)\b/i, music: 'a crisp, minimal electronic beat with a soft synth bass, about 100 bpm' },
]

/** "no hype", "not bold or loud": a negated word list, as `adVoiceIsCalm` reads it. A comma or "and" ends it. */
const NEGATED = /\b(no|not|never|without|avoid|avoids|avoiding|nothing)\b\s+[\w-]+(?:\s+(?:or|nor)\s+[\w-]+)*/gi

/** The music that fits how the brand sounds, or null when its tone names no mood we know. */
export function adMusicFromVoice(sound: string | null | undefined): string | null {
  const tone = (sound ?? '').replace(/\s+/g, ' ').slice(0, 600).replace(NEGATED, ' ')
  if (!tone.trim()) return null
  return AD_VOICE_MUSIC.find((entry) => entry.words.test(tone))?.music ?? null
}

/** The brand's music for the brief: the saved line first, then one from its tone. Undefined: neither. */
export function brandAdMusic(saved: string | null | undefined, sound: string | null | undefined): AdBrief['brandMusic'] {
  const line = cleanAdMusic(saved)
  if (line) return { line, source: 'brand' }
  const fromVoice = adMusicFromVoice(sound)
  return fromVoice ? { line: fromVoice, source: 'brand voice' } : undefined
}

/**
 * The saved line as stored: trimmed, quotes and line breaks removed, at most {@link AD_MUSIC_MAX_CHARS}
 * characters; null for an empty value. Anything but text or null is refused, never coerced. Text with
 * nothing left once cleaned ("@@", only quotes) is refused too, so it never clears a saved line by accident.
 */
export function parseAdMusic(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') throw new Error('ad_music must be text or null')
  if (raw.trim().length > AD_MUSIC_MAX_CHARS) throw new Error(`Keep the music to ${AD_MUSIC_MAX_CHARS} characters or fewer`)
  if (!raw.trim()) return null
  const line = cleanAdMusic(raw)
  if (!line) throw new Error('Describe the music in words: instruments, feel and a rough tempo, never an artist or a song')
  return line
}

/** The brand workspace's saved music line. Any failed read is "none saved", and is logged. */
export async function loadSavedAdMusic(client: SupabaseClient, workspaceId: string | null | undefined): Promise<string | null> {
  if (!workspaceId) return null
  try {
    const { data, error } = await client
      .from('client_workspaces')
      .select('brand_kits!client_workspaces_brand_kit_id_fkey ( ad_music )')
      .eq('id', workspaceId)
      .maybeSingle()
    if (error) throw error
    const joined = (data as { brand_kits?: unknown } | null)?.brand_kits
    const kit = (Array.isArray(joined) ? joined[0] : joined) as { ad_music?: unknown } | null | undefined
    return typeof kit?.ad_music === 'string' ? cleanAdMusic(kit.ad_music) || null : null
  } catch (error) {
    console.warn(`[ads/music] could not read the saved ad music for workspace ${workspaceId}; using the brand voice or style:`, error)
    return null
  }
}

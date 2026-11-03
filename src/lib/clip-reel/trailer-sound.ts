/**
 * ENG-1835 (Andre, 3 Nov) — a trailer's sound: a music bed under the cuts, a whoosh into every cut, a
 * riser into the end card and a low hit on it, mixed under the speakers so the voices stay clear.
 *
 * Research (3 Nov), what this follows:
 * - Music sits well under speech and is ducked whenever someone speaks, by a sidechain compressor keyed
 *   on the speech (guides give 6–12 dB of ducking with a 30–80 ms attack and a 250–700 ms release;
 *   over-ducking that "pumps" is the common mistake). Here: the bed at about −14 dB under full scale
 *   speech, ducked a further ~9 dB (ratio 6) with a 20 ms attack and a 450 ms release.
 * - Effects mark structure (a cut, the end), never sprinkled; a short whoosh just before each cut and a
 *   hit on the end card. They are drawn here from noise and a sine (no sample library, nothing to
 *   license), short and quiet.
 * - The mix is brought to −14 LUFS integrated, −1.5 dBTP (the level the short-video platforms play at;
 *   louder is turned down, quieter plays weak).
 *
 * The bed is one Lyria clip (instrumental, ~30 s, about $0.04): a trailer without it (no key, a refused
 * or failed call, no time) still ships, with its effects and its own sound. Pure graph-building here;
 * the Lyria call is the one side effect.
 */
import { createLyriaMusic } from '@/lib/ai/lyria-provider'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { MUSIC_RATES, withTax } from '@/lib/costs/vendor-rates'

/** The bed under full-scale speech, before ducking. */
export const TRAILER_MUSIC_GAIN = 0.2
/** The whoosh starts this long before its cut, so it lands on it. */
export const TRAILER_WHOOSH_LEAD_SECONDS = 0.28
const WHOOSH_SECONDS = 0.42
const RISER_SECONDS = 1.1
const HIT_SECONDS = 0.9

/** The brief Lyria is given: a trailer bed for this episode, instrumental, building to an ending. PURE. */
export function trailerMusicBrief(episode: { headline?: string; title?: string }, seconds = 30): string {
  const about = (episode.title || episode.headline || '').replace(/\s+/g, ' ').trim().slice(0, 160)
  const length = Math.round(seconds)
  return [
    `A ${length}-second trailer bed for a podcast episode: modern, confident and driving, about 120 BPM,`,
    `tight drums and a pulsing bass, building tension that rises to a strong ending hit at ${Math.max(5, length - 2)} seconds.`,
    'Sparse in the middle frequencies so speech sits clearly on top. No vocals.',
    about ? `The episode: ${about}.` : '',
  ].filter(Boolean).join(' ')
}

/** The Lyria model for a trailer of this length: the ~30 s clip, or the full piece past it (review: a looped 30 s bed restarts audibly). PURE. */
export function trailerMusicModel(seconds: number): 'lyria-3-clip-preview' | 'lyria-3.5' {
  return seconds > 30 ? 'lyria-3.5' : 'lyria-3-clip-preview'
}

/**
 * The bed, or null (never throws). `timeoutMs` bounds the wait: a trailer never waits on its music past
 * what its render can spare. Billed whenever Lyria returns, even after the trailer stopped waiting.
 */
export async function trailerMusic(params: {
  brief: string
  seconds: number
  timeoutMs: number
  attribution: { workspaceId: string; taskId?: string | null }
  externalId: string
  create?: typeof createLyriaMusic
}): Promise<Buffer | null> {
  if (params.timeoutMs < 20_000) return null
  const create = params.create ?? createLyriaMusic
  const model = trailerMusicModel(params.seconds)
  let timer: ReturnType<typeof setTimeout> | undefined
  // Google bills the piece once Lyria returns it: recorded on the call itself, not the race (review).
  const made = create({ model, trackType: 'background', brief: params.brief, lyricMode: null, providedLyrics: null })
    .then((result) => {
      recordVendorCost({
        provider: 'google',
        operation: 'music',
        costUsd: withTax('google', MUSIC_RATES[model]),
        basis: 'rate_table',
        externalId: `trailer-music:${params.externalId}`,
        units: { model, pieces: 1 },
        attribution: { workspaceId: params.attribution.workspaceId, taskId: params.attribution.taskId ?? null },
      })
      return result
    })
  made.catch(() => undefined)
  try {
    const result = await Promise.race([made, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), params.timeoutMs) })])
    if (!result) return null
    return result.audio.length > 1000 ? result.audio : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Where each cut lands: the joined segments' boundaries, after the first. PURE. */
export function trailerCutTimes(durations: readonly number[]): number[] {
  const cuts: number[] = []
  let at = 0
  for (const [i, seconds] of durations.entries()) {
    if (i > 0) cuts.push(at)
    at += Math.max(0, seconds)
  }
  return cuts
}

const ms = (seconds: number) => Math.max(0, Math.round(seconds * 1000))

/**
 * The filter steps that turn the joined speech (`speech`) into the trailer's sound `out`: speech padded
 * to the end card, the bed ducked under it, whooshes on the cuts, the riser and hit on the card, the
 * whole brought to −14 LUFS. `musicInput` is the bed's ffmpeg input index, or null. Run in a sound-only
 * pass (`buildTrailerSoundArgs`): loudnorm reads ahead, which in the picture's pass costs ~1 GB. PURE.
 */
export function trailerSoundSteps(params: {
  speech: string
  out: string
  speechSeconds: number
  totalSeconds: number
  cuts: readonly number[]
  musicInput: number | null
  endCard: boolean
}): string[] {
  const total = params.totalSeconds.toFixed(3)
  const steps: string[] = []
  const mixed: string[] = []
  steps.push(`${params.speech}apad=whole_dur=${total},asplit=2[tsp][tkey]`)
  mixed.push('[tsp]')
  if (params.musicInput !== null) {
    const fadeOutAt = Math.max(0, params.totalSeconds - 1.2).toFixed(3)
    steps.push(`[${params.musicInput}:a]aresample=44100,aformat=sample_rates=44100:channel_layouts=stereo,atrim=duration=${total},asetpts=PTS-STARTPTS,volume=${TRAILER_MUSIC_GAIN},afade=t=in:d=0.4,afade=t=out:st=${fadeOutAt}:d=1.2[tbed]`)
    steps.push('[tbed][tkey]sidechaincompress=threshold=0.02:ratio=6:attack=20:release=450:makeup=1[tmus]')
    mixed.push('[tmus]')
  } else {
    steps.push('[tkey]anullsink')
  }
  // A whoosh: pink noise band-passed, swelling in and cut short, landing on the cut.
  const whoosh = `anoisesrc=d=${WHOOSH_SECONDS}:c=pink:r=44100:a=0.6,highpass=f=500,lowpass=f=7000,afade=t=in:d=${(WHOOSH_SECONDS * 0.7).toFixed(2)}:curve=exp,afade=t=out:st=${(WHOOSH_SECONDS * 0.7).toFixed(2)}:d=${(WHOOSH_SECONDS * 0.3).toFixed(2)},volume=0.32,aformat=sample_rates=44100:channel_layouts=stereo`
  for (const [i, cut] of params.cuts.entries()) {
    const at = ms(cut - TRAILER_WHOOSH_LEAD_SECONDS)
    steps.push(`${whoosh},adelay=${at}|${at}[tw${i}]`)
    mixed.push(`[tw${i}]`)
  }
  if (params.endCard) {
    // A riser into the card (noise swelling up), then a low hit on it.
    const riserAt = ms(params.speechSeconds - RISER_SECONDS)
    steps.push(`anoisesrc=d=${RISER_SECONDS}:c=pink:r=44100:a=0.5,highpass=f=900,afade=t=in:d=${RISER_SECONDS}:curve=qsin,volume=0.22,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${riserAt}|${riserAt}[triser]`)
    const hitAt = ms(params.speechSeconds)
    steps.push(`sine=f=52:d=${HIT_SECONDS}:r=44100,volume=0.9,afade=t=out:st=0.05:d=${(HIT_SECONDS - 0.05).toFixed(2)}:curve=exp,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${hitAt}|${hitAt}[thit]`)
    mixed.push('[triser]', '[thit]')
  }
  // The last link pinned to stereo (review: with no bed and 2+ cuts ffmpeg 6.0 could not pick a layout
  // there and failed: a trailer without music never rendered).
  steps.push(`${mixed.join('')}amix=inputs=${mixed.length}:normalize=0:duration=first,atrim=duration=${total},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100,aformat=sample_fmts=s16:channel_layouts=stereo${params.out}`)
  return steps
}

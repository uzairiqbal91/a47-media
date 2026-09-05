/**
 * ENG-535 — the ffmpeg argv, unit-tested separately from executing it.
 *
 * These are the settings that fail silently: an off-by-one band leaves a hairline of clip above the
 * still, a missing `+faststart` stalls Instagram's fetch on the moov atom, and a pixel format other
 * than `yuv420p` produces a file that plays in VLC and not on a phone. `buildFfmpegArgs` is pure so
 * every one of them is readable without a binary.
 */
import { describe, expect, it } from 'vitest'
import { REEL_HEIGHT, REEL_WIDTH } from '../render-reel-still'
import {
  OUTPUT_FPS,
  PILLARBOX_COLOR,
  buildFfmpegArgs,
  parseProbeOutput,
  reelBandGeometry,
} from '../compose-seventy-thirty'

const base = {
  clipPath: '/tmp/clip.mp4',
  stillPath: '/tmp/still.png',
  outPath: '/tmp/out.mp4',
  durationSeconds: 24,
}

/** Read one flag's value out of the argv — the args are a list, not a string, by design. */
function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

describe('band geometry', () => {
  it('splits 1920px into a top band and a clip band that add back up', () => {
    const geometry = reelBandGeometry(0.65, 1.777)
    expect(geometry.bandHeight).toBe(1248)
    expect(geometry.clipBandHeight).toBe(REEL_HEIGHT - 1248)
    expect(geometry.bandHeight + geometry.clipBandHeight).toBe(REEL_HEIGHT)
    expect(geometry.portrait).toBe(false)
  })

  it('calls a clip portrait only when it is taller than it is wide', () => {
    expect(reelBandGeometry(0.65, 0.5625).portrait).toBe(true)
    expect(reelBandGeometry(0.65, 1).portrait).toBe(false)
    expect(reelBandGeometry(0.65, null).portrait).toBe(false)
    expect(reelBandGeometry(0.65, Number.NaN).portrait).toBe(false)
  })
})

describe('buildFfmpegArgs', () => {
  it('cover-fits and centre-crops a landscape clip into the bottom band — no bars', () => {
    const { args, geometry } = buildFfmpegArgs({ ...base, topBandRatio: 0.65, clipAspect: 16 / 9 })
    const filter = flag(args, '-filter_complex')!
    expect(filter).toContain(`scale=${REEL_WIDTH}:${geometry.clipBandHeight}:force_original_aspect_ratio=increase`)
    expect(filter).toContain(`crop=${REEL_WIDTH}:${geometry.clipBandHeight}`)
    // The pad that positions the clip is the ONLY pad on a landscape source.
    expect(filter.match(/pad=/g)).toHaveLength(1)
  })

  it('fits a portrait clip by height and pillarboxes it on charcoal', () => {
    const { args, geometry } = buildFfmpegArgs({ ...base, topBandRatio: 0.65, clipAspect: 9 / 16 })
    const filter = flag(args, '-filter_complex')!
    expect(filter).toContain(`scale=-2:${geometry.clipBandHeight}`)
    expect(filter).toContain(`pad=${REEL_WIDTH}:${geometry.clipBandHeight}:(ow-iw)/2:0:color=${PILLARBOX_COLOR}`)
    expect(filter).not.toContain('force_original_aspect_ratio')
  })

  it('places the clip at exactly the band boundary, and the still over the whole frame', () => {
    const { args, geometry } = buildFfmpegArgs({ ...base, topBandRatio: 0.68, clipAspect: 1.5 })
    const filter = flag(args, '-filter_complex')!
    expect(filter).toContain(`pad=${REEL_WIDTH}:${REEL_HEIGHT}:0:${geometry.bandHeight}:color=${PILLARBOX_COLOR}`)
    expect(filter).toContain('[bg][1:v]overlay=0:0:eof_action=repeat')
  })

  it('trims to the requested duration', () => {
    const { args } = buildFfmpegArgs({ ...base, durationSeconds: 18.5, clipAspect: 1.777 })
    expect(flag(args, '-t')).toBe('18.5')
  })

  it('encodes what a phone and Instagram can both play', () => {
    const { args } = buildFfmpegArgs({ ...base, clipAspect: 1.777 })
    expect(flag(args, '-c:v')).toBe('libx264')
    expect(flag(args, '-pix_fmt')).toBe('yuv420p')
    expect(flag(args, '-r')).toBe(String(OUTPUT_FPS))
    expect(flag(args, '-c:a')).toBe('aac')
    expect(flag(args, '-movflags')).toBe('+faststart')
  })

  it('keeps the clip\'s audio, optionally, so a silent source still composes', () => {
    const { args } = buildFfmpegArgs({ ...base, clipAspect: 1.777 })
    expect(args).toContain('0:a?')
  })

  it('passes paths as argv entries, never interpolated into a command string', () => {
    const nasty = "/tmp/a b; rm -rf ~/'.mp4"
    const { args } = buildFfmpegArgs({ ...base, clipPath: nasty, clipAspect: 1.777 })
    // The path appears verbatim as its own element — nothing quoted, escaped, or concatenated.
    expect(args).toContain(nasty)
    expect(args[args.indexOf('-i') + 1]).toBe(nasty)
    expect(args.at(-1)).toBe(base.outPath)
  })

  it('clamps an out-of-range band ratio rather than trusting it', () => {
    const { geometry } = buildFfmpegArgs({ ...base, topBandRatio: 0.95, clipAspect: 1.777 })
    expect(geometry.bandHeight).toBe(Math.round(REEL_HEIGHT * 0.70))
  })
})

describe('parseProbeOutput', () => {
  // Real ffmpeg 6.0 banner text, from `ffmpeg -i` on a composed reel.
  const banner = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '/tmp/out.mp4':
  Duration: 00:00:24.03, start: 0.000000, bitrate: 1580 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, progressive), 1080x1920 [SAR 1:1 DAR 9:16], 1448 kb/s, 30 fps, 30 tbr, 15360 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 128 kb/s (default)`

  it('reads duration, dimensions and the audio stream', () => {
    const probed = parseProbeOutput(banner)
    expect(probed.durationSeconds).toBeCloseTo(24.03, 2)
    expect(probed.width).toBe(1080)
    expect(probed.height).toBe(1920)
    expect(probed.hasAudio).toBe(true)
  })

  it('reports no audio for a silent file rather than guessing', () => {
    const silent = banner.split('\n').filter((line) => !line.includes('Audio:')).join('\n')
    expect(parseProbeOutput(silent).hasAudio).toBe(false)
  })

  it('returns nulls for unparseable output instead of inventing values', () => {
    const probed = parseProbeOutput('ffmpeg: No such file or directory')
    expect(probed.durationSeconds).toBeNull()
    expect(probed.width).toBeNull()
    expect(probed.height).toBeNull()
  })
})

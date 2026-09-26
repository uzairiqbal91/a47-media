/**
 * ENG-535 — the ffmpeg argv and the probe parser, tested separately from executing anything.
 *
 * These are the settings that fail silently: a missing `+faststart` stalls Instagram's fetch on the
 * moov atom, a pixel format other than `yuv420p` produces a file that plays in VLC and not on a
 * phone, no `-maxrate` sails a 30 s reel past the storage bucket's 50 MB limit, and a probe that
 * reports the STORED frame size classifies every phone-shot portrait clip as landscape.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { REEL_HEIGHT, REEL_WIDTH, reelBandHeight } from '../reel-geometry'
import {
  OUTPUT_FPS,
  OUTPUT_BUFSIZE,
  OUTPUT_MAX_BITRATE,
  PILLARBOX_COLOR,
  buildFfmpegArgs,
  composeSeventyThirty,
  extractClipFrame,
  ffmpegBinaryPath,
  hdrSource,
  parseProbeOutput,
  toneMapSteps,
  withToneMapFallback,
  type HdrSource,
} from '../compose-seventy-thirty'
import { frameSaturation, imageSaturation, makeHlgClip } from './hdr-fixture'

const BAND = reelBandHeight(0.65)
const base = {
  clipPath: '/tmp/clip.mp4',
  stillPath: '/tmp/still.png',
  outPath: '/tmp/out.mp4',
  durationSeconds: 24,
  bandHeight: BAND,
}

/** Read one flag's value out of the argv — the args are a list, not a string, by design. */
function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

describe('buildFfmpegArgs', () => {
  it('uses the band height it was GIVEN, never a second derivation', () => {
    // The still is painted at one band height; re-deriving `round(1920 * ratio)` here is one
    // rounding change away from a one-pixel seam nobody can find.
    const odd = buildFfmpegArgs({ ...base, bandHeight: 1234, clipAspect: 1.777 })
    expect(odd.geometry.bandHeight).toBe(1234)
    expect(odd.geometry.clipBandHeight).toBe(REEL_HEIGHT - 1234)
    expect(flag(odd.args, '-filter_complex')).toContain(`pad=${REEL_WIDTH}:${REEL_HEIGHT}:0:1234`)
  })

  it('cover-fits and centre-crops a landscape clip into the bottom band — no bars', () => {
    const { args, geometry } = buildFfmpegArgs({ ...base, clipAspect: 16 / 9 })
    const filter = flag(args, '-filter_complex')!
    expect(filter).toContain(`scale=${REEL_WIDTH}:${geometry.clipBandHeight}:force_original_aspect_ratio=increase`)
    expect(filter).toContain(`crop=${REEL_WIDTH}:${geometry.clipBandHeight}`)
    // The pad that positions the clip is the ONLY pad on a landscape source.
    expect(filter.match(/pad=/g)).toHaveLength(1)
  })

  it('fits a portrait clip by height and pillarboxes it on the ground colour', () => {
    const { args, geometry } = buildFfmpegArgs({ ...base, clipAspect: 9 / 16 })
    const filter = flag(args, '-filter_complex')!
    expect(filter).toContain(`scale=-2:${geometry.clipBandHeight}`)
    expect(filter).toContain(`pad=${REEL_WIDTH}:${geometry.clipBandHeight}:(ow-iw)/2:0:color=${PILLARBOX_COLOR}`)
    expect(filter).not.toContain('force_original_aspect_ratio')
  })

  it('uses a workspace ground colour for both pads when one is given', () => {
    const { args } = buildFfmpegArgs({ ...base, clipAspect: 9 / 16, groundColor: '#101820' })
    const filter = flag(args, '-filter_complex')!
    expect(filter).toContain('color=0x101820')
    expect(filter).not.toContain(PILLARBOX_COLOR)
  })

  it('overlays the still across the whole frame, holding its single frame', () => {
    const { args } = buildFfmpegArgs({ ...base, clipAspect: 1.5 })
    expect(flag(args, '-filter_complex')).toContain('[bg][1:v]overlay=0:0:eof_action=repeat')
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

  it('caps the bitrate so a high-motion reel stays under the bucket limit', () => {
    // 30s at 8 Mbit/s is ~30MB; the ai_videos bucket refuses over 50MB server-side, as a vendor
    // error rather than a sentence anyone can act on.
    const { args } = buildFfmpegArgs({ ...base, clipAspect: 1.777 })
    expect(flag(args, '-maxrate')).toBe(OUTPUT_MAX_BITRATE)
    expect(flag(args, '-bufsize')).toBe(OUTPUT_BUFSIZE)
  })

  it('keeps the clip\'s audio, optionally, so a silent source still composes', () => {
    expect(buildFfmpegArgs({ ...base, clipAspect: 1.777 }).args).toContain('0:a?')
  })

  it('passes paths as argv entries, never interpolated into a command string', () => {
    const nasty = "/tmp/a b; rm -rf ~/'.mp4"
    const { args } = buildFfmpegArgs({ ...base, clipPath: nasty, clipAspect: 1.777 })
    expect(args).toContain(nasty)
    expect(args[args.indexOf('-i') + 1]).toBe(nasty)
    expect(args.at(-1)).toBe(base.outPath)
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
    expect(probed.rotationDegrees).toBeNull()
    // "(tv, progressive)" is the scan order, not a colour.
    expect(probed.colorTransfer).toBeNull()
  })

  it('reads the colour transfer that marks an iPhone HDR clip (ENG-838)', () => {
    const line = (color: string) => `  Duration: 00:00:03.00, start: 0.000000, bitrate: 1201 kb/s
  Stream #0:0[0x1]: Video: hevc (Main 10) (hvc1 / 0x31637668), ${color}, 1920x1080 [SAR 1:1 DAR 16:9], 1201 kb/s, 30 fps`
    expect(parseProbeOutput(line('yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67, progressive)')).colorTransfer).toBe('arib-std-b67')
    expect(parseProbeOutput(line('yuv420p10le(tv, bt2020nc/bt2020/smpte2084)')).colorTransfer).toBe('smpte2084')
    expect(parseProbeOutput(line('yuv420p(tv, bt709)')).colorTransfer).toBe('bt709')
    expect(parseProbeOutput(line('yuv420p(tv, bt709, progressive)')).colorTransfer).toBe('bt709')
    expect(parseProbeOutput(line('yuv420p')).colorTransfer).toBeNull()
    // ffmpeg leaves the range out when the file does not state it.
    expect(parseProbeOutput(line('yuv420p10le(bt2020nc/bt2020/arib-std-b67)'))).toMatchObject({ colorTransfer: 'arib-std-b67', colorRange: null })
    expect(parseProbeOutput(line('yuv420p10le(pc, bt2020nc/bt2020/arib-std-b67)')).colorRange).toBe('pc')
    expect(parseProbeOutput(line('yuv420p(tv, progressive)'))).toMatchObject({ colorTransfer: null, colorRange: 'tv' })
  })

  it('SWAPS the axes for a phone-portrait clip\'s rotation side-data', () => {
    // A phone records a LANDSCAPE frame plus "rotate 90°". Reading the stored size classifies it
    // landscape, cover-crops it into a 1.6:1 band, and decapitates whoever is talking — while the
    // output still comes out upright, so it reads as bad framing rather than a parsing miss.
    const phone = `  Duration: 00:00:19.02, start: 0.000000, bitrate: 12000 kb/s
  Stream #0:0[0x1](und): Video: h264 (avc1 / 0x31637661), yuv420p(tv), 1920x1080, 11800 kb/s, 30 fps
      Side data:
        displaymatrix: rotation of -90.00 degrees`
    const probed = parseProbeOutput(phone)
    expect(probed.rotationDegrees).toBe(-90)
    expect(probed.width).toBe(1080)
    expect(probed.height).toBe(1920)
    // …and that is what makes the compositor take the portrait branch.
    expect((probed.width! / probed.height!) < 1).toBe(true)
  })

  it('swaps for 270 too, and leaves 180 alone', () => {
    const make = (deg: number) => `  Stream #0:0: Video: h264, yuv420p, 1920x1080, 30 fps
        displaymatrix: rotation of ${deg}.00 degrees`
    expect(parseProbeOutput(make(270)).width).toBe(1080)
    expect(parseProbeOutput(make(90)).width).toBe(1080)
    expect(parseProbeOutput(make(180)).width).toBe(1920)
    expect(parseProbeOutput(make(0)).width).toBe(1920)
  })

  it('reports no audio for a silent file rather than guessing', () => {
    const silent = banner.split('\n').filter((line) => !line.includes('Audio:')).join('\n')
    expect(parseProbeOutput(silent).hasAudio).toBe(false)
  })

  it('returns nulls for output that carries nothing — the refusal case', () => {
    // ENOENT, a timeout, and a PNG handed in as a clip all arrive here as unparseable text. All
    // three MUST come back as nulls, because `composeSeventyThirty` refuses on a null duration —
    // treating "no duration" as "carry on" is what let a 3-second clip past a 10-second floor.
    for (const text of [
      'ffmpeg: No such file or directory',
      '',
      `Input #0, png_pipe, from '/tmp/still.png':\n  Stream #0:0: Video: png, rgba(pc), 1080x1920, 25 tbr`,
    ]) {
      const probed = parseProbeOutput(text)
      expect(probed.durationSeconds).toBeNull()
    }
    // The PNG case is the subtle one: it HAS dimensions and no duration, so only the duration
    // check stands between it and a composed "reel" made of one still frame.
    const png = parseProbeOutput(`Input #0, png_pipe, from '/tmp/still.png':
  Stream #0:0: Video: png, rgba(pc), 1080x1920, 25 tbr, 25 tbn`)
    expect(png.width).toBe(1080)
    expect(png.durationSeconds).toBeNull()
  })
})

describe('HDR tone mapping, shared by every transcoder (ENG-839)', () => {
  const HLG: HdrSource = { transfer: 'arib-std-b67', range: 'tv', primaries: 'bt2020', matrix: 'bt2020nc' }

  it('names an HLG or PQ clip HDR, and nothing else', () => {
    expect(hdrSource({ colorTransfer: 'arib-std-b67', colorRange: null })).toEqual(HLG)
    expect(hdrSource({ colorTransfer: 'smpte2084', colorRange: 'pc', colorPrimaries: 'unknown', colorMatrix: 'unknown' })).toEqual({
      transfer: 'smpte2084', range: 'pc', primaries: 'bt2020', matrix: 'bt2020nc',
    })
    expect(hdrSource({ colorTransfer: 'bt709', colorRange: 'tv' })).toBeNull()
    expect(hdrSource({ colorTransfer: null, colorRange: null })).toBeNull()
    expect(toneMapSteps(null)).toEqual([])
    expect(toneMapSteps(HLG).join(',')).toMatch(/^zscale=tin=arib-std-b67:pin=bt2020:min=bt2020nc:rin=tv:t=linear:p=bt2020.*tonemap=mobius.*d=error_diffusion,format=yuv420p$/)
  })

  it('reads a half-tagged clip in the one colour system it names', () => {
    const tagged = (colorPrimaries: string | null, colorMatrix: string | null) =>
      hdrSource({ colorTransfer: 'arib-std-b67', colorRange: 'tv', colorPrimaries, colorMatrix })
    expect(tagged('bt709', 'unknown')).toMatchObject({ primaries: 'bt709', matrix: 'bt709' })
    expect(tagged('unknown', 'bt709')).toMatchObject({ primaries: 'bt709', matrix: 'bt709' })
    expect(tagged('bt2020', 'unknown')).toMatchObject({ primaries: 'bt2020', matrix: 'bt2020nc' })
    expect(tagged(null, null)).toMatchObject({ primaries: 'bt2020', matrix: 'bt2020nc' })
    // Other systems zscale knows are kept as tagged, not replaced with BT.2020.
    expect(tagged('smpte432', 'unknown')).toMatchObject({ primaries: 'smpte432', matrix: 'bt2020nc' })
    expect(tagged('bt2020', 'bt2020c')).toMatchObject({ primaries: 'bt2020', matrix: 'bt2020c' })
    expect(tagged('unknown', 'smpte170m')).toMatchObject({ primaries: 'smpte170m', matrix: 'smpte170m' })
  })

  it('keeps a clip’s own BT.709 tags ("HLG BT.709" modes) instead of reading it as BT.2020', () => {
    const probed = parseProbeOutput(`  Duration: 00:00:03.00, start: 0.000000, bitrate: 1201 kb/s
  Stream #0:0[0x1]: Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt709/bt709/arib-std-b67), 1920x1080, 30 fps`)
    expect(probed).toMatchObject({ colorTransfer: 'arib-std-b67', colorPrimaries: 'bt709', colorMatrix: 'bt709' })
    expect(toneMapSteps(hdrSource(probed))[0]).toContain('pin=bt709:min=bt709:')
  })

  it('tone-maps a reel clip on the band’s own frames: after the frame cap and the scale (and crop), before the ground', () => {
    const filter = (args: string[]) => flag(args, '-filter_complex') ?? ''
    const cover = filter(buildFfmpegArgs({ ...base, clipAspect: 16 / 9, hdr: HLG }).args)
    expect(cover).toMatch(/^\[0:v\]fps=\d+,scale=\d+:\d+:force_original_aspect_ratio=increase,crop=\d+:\d+,zscale=tin=arib-std-b67.*format=yuv420p,setsar=1/)
    const portrait = filter(buildFfmpegArgs({ ...base, clipAspect: 9 / 16, hdr: HLG }).args)
    expect(portrait).toMatch(/^\[0:v\]fps=\d+,scale=-2:\d+,zscale=.*format=yuv420p,pad=/)
    // An ordinary clip's graph is exactly what it was.
    const plain = filter(buildFfmpegArgs({ ...base, clipAspect: 16 / 9 }).args)
    expect(plain).not.toContain('zscale')
    expect(plain).toMatch(/^\[0:v\]scale=/)
  })

  it('converts again without tone mapping only when a tone-map filter refused to start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const now = vi.spyOn(Date, 'now')
    try {
      const refused = Object.assign(new Error('Command failed'), {
        stderr: 'Input #0, mov, from https://x.supabase.co/object/sign/v.mov?token=secret\n[Parsed_zscale_1 @ 0x1449] code 3074: no path between colorspaces\nFailed to inject frame into filter network',
      })
      const failFirst = vi.fn(async (hdr: HdrSource | null) => {
        if (hdr) throw refused
        return 'converted'
      })
      await expect(withToneMapFallback(HLG, failFirst, 'test')).resolves.toBe('converted')
      expect(failFirst.mock.calls.map((c) => c[0])).toEqual([HLG, null])
      // A build without the filter at all also converts, washed out, rather than refusing the clip.
      const missing = vi.fn(async (hdr: HdrSource | null) => {
        if (hdr) throw Object.assign(new Error('Command failed'), { stderr: "[AVFilterGraph @ 0x7f] No such filter: 'zscale'" })
        return 'converted'
      })
      await expect(withToneMapFallback(HLG, missing, 'test')).resolves.toBe('converted')
      const logged = String((warn.mock.calls[0][1] as { ffmpeg: string }).ffmpeg)
      expect(logged).toContain('no path between colorspaces')
      expect(logged).not.toContain('token=secret')

      // Not the filters refusing: a timeout, a crash, a bad file, a failed read, a file merely NAMED
      // "tonemap", or the same error line late in a long run. None gets a second run.
      const late = { stderr: refused.stderr }
      const cases: [Record<string, unknown>, number][] = [
        [{ killed: true, signal: 'SIGTERM', stderr: '' }, 0],
        [{ killed: false, signal: 'SIGKILL', stderr: '' }, 0],
        [{ stderr: 'Invalid data found when processing input' }, 0],
        [{ stderr: 'https://x/tonemap-test.mov: Server returned 403 Forbidden' }, 0],
        [late, 75_000],
      ]
      for (const [fields, elapsed] of cases) {
        // Each read of the clock moves it on by `elapsed`: the start, then the failure.
        let clock = 1_000
        now.mockImplementation(() => {
          const at = clock
          clock += elapsed
          return at
        })
        const err = Object.assign(new Error('Command failed'), fields)
        const once = vi.fn(async () => {
          throw err
        })
        await expect(withToneMapFallback(HLG, once, 'test')).rejects.toBe(err)
        expect(once).toHaveBeenCalledTimes(1)
      }
      now.mockRestore()
      const ordinary = vi.fn(async () => {
        throw refused
      })
      await expect(withToneMapFallback(null, ordinary, 'test')).rejects.toBe(refused)
      expect(ordinary).toHaveBeenCalledTimes(1)
    } finally {
      now.mockRestore()
      warn.mockRestore()
    }
  })

  const ffmpeg = ffmpegBinaryPath()
  it.skipIf(!ffmpeg)('composes an iPhone HDR clip into a reel with its colours intact, top band included', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reel-hdr-'))
    try {
      const clip = await makeHlgClip(ffmpeg!, dir, 'iphone-hdr.mov', '1280x720')
      // The top band's picture comes from the clip itself when there is no press photo.
      const frame = await extractClipFrame(clip, join(dir, 'frame.png'), 0.5)
      expect(frame).not.toBeNull()
      expect(await imageSaturation(frame!)).toBeGreaterThan(0.85)

      // A still whose top band is opaque and the clip band transparent, as the painter makes it.
      const still = await sharp({ create: { width: REEL_WIDTH, height: REEL_HEIGHT, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: { create: { width: REEL_WIDTH, height: BAND, channels: 4, background: '#1A1714' } }, top: 0, left: 0 }])
        .png()
        .toBuffer()
      const outPath = join(dir, 'reel.mp4')
      await composeSeventyThirty({ clipPath: clip, still, outPath, bandHeight: BAND, minSeconds: 0 })
      expect(await frameSaturation(ffmpeg!, outPath, `${REEL_WIDTH}:${REEL_HEIGHT - BAND}:0:${BAND}`)).toBeGreaterThan(0.85)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 90_000)
})

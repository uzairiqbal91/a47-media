/**
 * ENG-565 — the ffmpeg argv for shrinking a video to the analysis shape. Pure, so the flags that
 * fail SILENTLY are pinned without a binary: a missing `+faststart`, an odd frame dimension libx264
 * refuses, stereo audio doubling the bytes, a shell-string invocation.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, it, expect } from 'vitest'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { frameSaturation, makeHlgClip } from '@/lib/clip-reel/__tests__/hdr-fixture'
import {
  buildPrepareArgs,
  prepareVideoForAnalysis,
  redactUrls,
  PREPARED_AUDIO_BITRATE,
  PREPARED_FPS,
  PREPARED_MAX_EDGE,
} from '@/lib/agent/prepare-video'
import { MAX_VIDEO_SECONDS } from '@/lib/agent/watch-video'

const execFileAsync = promisify(execFile)

const INPUT = 'https://projectref.supabase.co/storage/v1/object/sign/agent-chat-video/ws/clip.mp4?token=abc'

describe('buildPrepareArgs', () => {
  const args = buildPrepareArgs({ input: INPUT, outPath: '/tmp/out.mp4' })

  it('reads the input as given (https or path) and writes the named output last', () => {
    expect(args[args.indexOf('-i') + 1]).toBe(INPUT)
    expect(args[args.length - 1]).toBe('/tmp/out.mp4')
  })

  it('hard-trims at the agreed fifteen minutes by default', () => {
    expect(args[args.indexOf('-t') + 1]).toBe(String(MAX_VIDEO_SECONDS))
    const custom = buildPrepareArgs({ input: INPUT, outPath: '/tmp/o.mp4', maxSeconds: 30 })
    expect(custom[custom.indexOf('-t') + 1]).toBe('30')
  })

  it('caps fps, fits inside the 480p square keeping aspect, and forces even dimensions', () => {
    const vf = args[args.indexOf('-vf') + 1]
    expect(vf).toContain(`fps=${PREPARED_FPS}`)
    expect(vf).toContain(`min(iw,${PREPARED_MAX_EDGE})`)
    expect(vf).toContain(`min(ih,${PREPARED_MAX_EDGE})`)
    expect(vf).toContain('force_original_aspect_ratio=decrease')
    expect(vf).toContain('trunc(iw/2)*2:trunc(ih/2)*2')
    expect(PREPARED_MAX_EDGE).toBe(854)
    expect(PREPARED_FPS).toBe(2)
  })

  it('encodes mono AAC at a low bitrate — Gemini listens to mono anyway', () => {
    expect(args[args.indexOf('-ac') + 1]).toBe('1')
    expect(args[args.indexOf('-b:a') + 1]).toBe(PREPARED_AUDIO_BITRATE)
    expect(args[args.indexOf('-c:a') + 1]).toBe('aac')
  })

  it('writes a phone-playable, fast-start MP4 and never prompts', () => {
    expect(args[args.indexOf('-pix_fmt') + 1]).toBe('yuv420p')
    expect(args[args.indexOf('-movflags') + 1]).toBe('+faststart')
    expect(args[args.indexOf('-c:v') + 1]).toBe('libx264')
    expect(args).toContain('-nostdin')
    expect(args).toContain('-y')
  })

  it('is an argv array with no shell metacharacters smuggled through the input', () => {
    const hostile = buildPrepareArgs({ input: 'clip.mp4; rm -rf /', outPath: '/tmp/o.mp4' })
    // The input is ONE argv element; a shell never sees it.
    expect(hostile[hostile.indexOf('-i') + 1]).toBe('clip.mp4; rm -rf /')
    expect(hostile.every((a) => typeof a === 'string')).toBe(true)
  })
})

describe('redactUrls — the ffmpeg failure line reaches the model, the chat and the effect ledger', () => {
  it('removes a signed storage URL, token and all, from the line ffmpeg echoes back', () => {
    // ffmpeg prints its own `-i` argument on the failing line. For an uploaded video that argument
    // is the SIGNED url, so without this the operator, the model and the durable ledger all get a
    // live credential in an error message.
    const line = `${INPUT}: Invalid data found when processing input`
    const safe = redactUrls(line)
    expect(safe).not.toContain('token=')
    expect(safe).not.toContain('abc')
    expect(safe).not.toContain('supabase.co')
    // The half that actually helps is kept.
    expect(safe).toContain('Invalid data found when processing input')
  })

  it('leaves a line with no URL untouched, so the useful diagnosis survives', () => {
    expect(redactUrls('moov atom not found')).toBe('moov atom not found')
  })

  it('redacts every URL on the line, not only the first', () => {
    const safe = redactUrls(`${INPUT} and http://other.example/x?token=zzz failed`)
    expect(safe).not.toContain('token=')
    expect(safe).not.toContain('zzz')
    expect(safe.match(/\[url\]/g)?.length).toBe(2)
  })
})

describe('an iPhone HDR clip reaches Gemini with its colours intact (ENG-839)', () => {
  it('tone-maps after the shrink, and leaves an ordinary clip’s filters as they were', () => {
    const plain = buildPrepareArgs({ input: INPUT, outPath: '/tmp/out.mp4' })
    const hdr = buildPrepareArgs({ input: INPUT, outPath: '/tmp/out.mp4', hdr: { transfer: 'arib-std-b67', range: 'tv', primaries: 'bt2020', matrix: 'bt2020nc' } })
    const vf = (args: string[]) => args[args.indexOf('-vf') + 1]
    expect(vf(plain)).not.toContain('zscale')
    expect(vf(hdr)).toBe(`${vf(plain)},${vf(hdr).slice(vf(plain).length + 1)}`)
    expect(vf(hdr)).toMatch(/trunc\(ih\/2\)\*2,zscale=tin=arib-std-b67.*tonemap=mobius/)
  })

  const ffmpeg = ffmpegBinaryPath()
  it.skipIf(!ffmpeg)('prepares a real HLG clip as ordinary BT.709 video, not washed out', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'watch-hdr-'))
    try {
      const clip = await makeHlgClip(ffmpeg!, dir)
      const prepared = await prepareVideoForAnalysis(clip)
      const out = join(dir, 'prepared.mp4')
      await writeFile(out, prepared.bytes)
      expect((await probeMedia(out)).colorTransfer).toBe('bt709')
      expect(await frameSaturation(ffmpeg!, out)).toBeGreaterThan(0.85)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('ENG-1929 — a cancelled watch stops ffmpeg', () => {
  const ffmpeg = ffmpegBinaryPath()
  it.skipIf(!ffmpeg)('rejects with the cancel reason, leaves no ffmpeg running and no temp folder behind', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'eng-1929-cancel-'))
    try {
      // Long enough at 1080p that the shrink cannot finish before the cancel lands.
      const clip = join(dir, 'long.mp4')
      await execFileAsync(ffmpeg!, ['-hide_banner', '-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', clip])
      const controller = new AbortController()
      const reason = new Error('watch cancelled')
      const started = Date.now()
      const watch = prepareVideoForAnalysis(clip, undefined, { signal: controller.signal })
      // The folder THIS ffmpeg writes into, read off its command line (other test files make their own).
      let outDir: string | null = null
      while (!outDir && Date.now() - started < 10_000) {
        const { stdout } = await execFileAsync('ps', ['-eo', 'args='])
        const line = stdout.split('\n').find((l) => l.includes(clip) && l.includes('prepared.mp4'))
        outDir = line ? dirname(line.trim().split(' ').pop()!) : null
        if (!outDir) await new Promise((r) => setTimeout(r, 50))
      }
      expect(outDir).toMatch(/a47-watch-/)
      controller.abort(reason)
      await expect(watch).rejects.toBe(reason)
      expect(Date.now() - started).toBeLessThan(20_000)
      // No ffmpeg still reading this clip the moment the cancel is reported, and its folder is gone.
      const { stdout } = await execFileAsync('ps', ['-eo', 'stat=,args='])
      const running = stdout.split('\n').filter((line) => line.includes(clip) && !line.trim().startsWith('Z'))
      expect(running).toEqual([])
      await expect(stat(outDir!)).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

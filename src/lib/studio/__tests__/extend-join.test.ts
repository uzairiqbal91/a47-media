// @vitest-environment node
/**
 * ENG-844 — a Seedance extension gives back one video: the original, then the new part.
 *
 * The plan and the ffmpeg arguments are pure and tested here; the last block runs the real ffmpeg
 * on clips it makes itself (`-f lavfi`), and is skipped when the binary is unavailable, like the
 * clip-reel smoke test: 4 s + 4 s must come back as 8 s at the new part's size, with sound.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { buildJoinArgs, ExtendJoinSkipped, isJoinedVideoPath, joinedVideoBase, joinFailureNote, planExtendJoin, type JoinSide } from '../extend-join'

const side = (over: Partial<JoinSide> = {}): JoinSide => ({
  durationSeconds: 4,
  width: 864,
  height: 480,
  hasAudio: true,
  frameRate: 24,
  videoCodec: 'h264',
  ...over,
})

describe('planExtendJoin', () => {
  it('joins at the new part’s size and frame rate, whatever the original’s', () => {
    const plan = planExtendJoin(side({ width: 1280, height: 720, frameRate: 30 }), side({ width: 865, height: 481 }), 4)
    expect(plan).toEqual({ join: true, width: 864, height: 480, fps: 24, sourceSeconds: 4, partSeconds: 4, sourceAudio: true, partAudio: true })
  })

  it('falls back to the original’s frame rate, then Seedance’s 24, when the new part names none', () => {
    expect(planExtendJoin(side({ frameRate: 30 }), side({ frameRate: null }), 4)).toMatchObject({ fps: 30 })
    expect(planExtendJoin(side({ frameRate: null }), side({ frameRate: null }), 4)).toMatchObject({ fps: 24 })
  })

  it('carries which side has sound, so the silent one is padded', () => {
    expect(planExtendJoin(side({ hasAudio: true }), side({ hasAudio: false }), 4)).toMatchObject({ join: true, sourceAudio: true, partAudio: false })
  })

  it('declines when either side cannot be read or measured', () => {
    expect(planExtendJoin(side(), side({ videoCodec: null }), 4)).toEqual({ join: false, reason: 'the new part could not be read' })
    expect(planExtendJoin(side({ videoCodec: null }), side(), 4)).toEqual({ join: false, reason: 'the original video could not be read' })
    expect(planExtendJoin(side(), side({ durationSeconds: null }), 4)).toMatchObject({ join: false })
    expect(planExtendJoin(side({ durationSeconds: 0 }), side(), 4)).toMatchObject({ join: false })
  })

  it('declines an original over 30 s', () => {
    expect(planExtendJoin(side({ durationSeconds: 45 }), side(), 4)).toMatchObject({ join: false, reason: 'the original video is over 30 s' })
  })

  it('keeps a new part that already holds the original, rather than showing the start twice', () => {
    expect(planExtendJoin(side({ durationSeconds: 4 }), side({ durationSeconds: 8 }), 4)).toMatchObject({ join: false, reason: expect.stringMatching(/already sent back the original/) })
    // A new part a little off the asked length is still just the new part.
    expect(planExtendJoin(side({ durationSeconds: 4 }), side({ durationSeconds: 5 }), 4)).toMatchObject({ join: true })
    // Without the asked length there is nothing to compare with: join.
    expect(planExtendJoin(side({ durationSeconds: 4 }), side({ durationSeconds: 8 }), null)).toMatchObject({ join: true })
  })
})

describe('buildJoinArgs', () => {
  const paths = { sourcePath: '/w/source.mp4', partPath: '/w/part.mp4', outPath: '/w/joined.mp4' }
  const plan = (over: { sourceAudio?: boolean; partAudio?: boolean } = {}) => {
    const p = planExtendJoin(side({ hasAudio: over.sourceAudio ?? true }), side({ hasAudio: over.partAudio ?? true, frameRate: 24 }), 4)
    if (!p.join) throw new Error('expected a join')
    return p
  }
  const graphOf = (args: string[]) => args[args.indexOf('-filter_complex') + 1]

  it('plays the original, then the new part, both fitted to one size and frame rate', () => {
    const args = buildJoinArgs(plan(), paths)
    const graph = graphOf(args)
    expect(args.slice(args.indexOf('-i'), args.indexOf('-i') + 4)).toEqual(['-i', '/w/source.mp4', '-i', '/w/part.mp4'])
    expect(graph).toContain('[0:v:0]scale=864:480:force_original_aspect_ratio=decrease:force_divisible_by=2')
    expect(graph).toContain('pad=864:480:(ow-iw)/2:(oh-ih)/2:color=black')
    expect(graph.match(/fps=24,/g)).toHaveLength(2)
    expect(graph).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]')
    expect(args).toEqual(expect.arrayContaining(['-map', '[v]', '[a]', 'libx264', 'aac', '+faststart']))
    expect(args.at(-1)).toBe('/w/joined.mp4')
  })

  it('encodes at the joined frame rate, not ffmpeg 7\'s 25 fps default after concat (ENG-1861)', () => {
    const args = buildJoinArgs(plan(), paths)
    expect(args[args.indexOf('-r') + 1]).toBe('24')
    expect(args.indexOf('-r')).toBeLessThan(args.indexOf('/w/joined.mp4'))
  })

  it('pads silence for the side with no sound, as long as that side', () => {
    const graph = graphOf(buildJoinArgs(plan({ partAudio: false }), paths))
    expect(graph).toContain('[0:a:0]aresample=48000')
    expect(graph).toContain('anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=4.000,asetpts=PTS-STARTPTS[a1]')
    expect(graph).not.toContain('[1:a:0]')
  })

  it('makes a silent file when neither side has sound', () => {
    const args = buildJoinArgs(plan({ sourceAudio: false, partAudio: false }), paths)
    expect(graphOf(args)).toContain('[v0][v1]concat=n=2:v=1:a=0[v]')
    expect(graphOf(args)).not.toContain('anullsrc')
    expect(args).toContain('-an')
    expect(args).not.toContain('[a]')
  })

  it('tone-maps only the original when it is HDR', () => {
    const graph = graphOf(buildJoinArgs(plan(), paths, { transfer: 'arib-std-b67', range: 'tv', primaries: 'bt2020', matrix: 'bt2020nc' }))
    const [source, part] = graph.split(';')
    expect(source).toContain('tonemap=tonemap=mobius')
    expect(part).not.toContain('tonemap')
  })
})

describe('the joined file and its note', () => {
  it('names the joined file in the job’s folder, and recognises only that name', () => {
    expect(joinedVideoBase('u1', 'j1')).toBe('generated/u1/j1/joined')
    expect(isJoinedVideoPath(`${joinedVideoBase('u1', 'j1')}.mp4`)).toBe(true)
    expect(isJoinedVideoPath('generated/u1/j1/0.mp4')).toBe(false)
    expect(isJoinedVideoPath('generated/u1/j1/joined.thumb.webp')).toBe(false)
  })

  it('says why an extension is the new part only', () => {
    expect(joinFailureNote(new ExtendJoinSkipped('the original video is no longer in Studio'))).toMatch(/\(the original video is no longer in Studio\), so this is the new part only/)
    expect(joinFailureNote(Object.assign(new Error('ffmpeg'), { killed: true, signal: 'SIGTERM' }))).toMatch(/joining took too long/)
    expect(joinFailureNote(new Error('Conversion failed'))).toMatch(/joining the videos failed/)
  })
})

const execFileAsync = promisify(execFile)
const binary = ffmpegBinaryPath()
const describeIfFfmpeg = binary ? describe : describe.skip

describeIfFfmpeg('joining with the real ffmpeg', () => {
  let workDir: string
  let source: string
  let silentPart: string
  let silentSource: string

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'studio-join-smoke-'))
    source = join(workDir, 'source.mp4')
    silentPart = join(workDir, 'part.mp4')
    silentSource = join(workDir, 'silent-source.mp4')
    // The original: 720p, 30 fps, with a tone. The new part: Seedance's 480p, 24 fps, no sound.
    await execFileAsync(binary!, [
      '-hide_banner', '-nostdin', '-y',
      '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source,
    ], { timeout: 120_000 })
    await execFileAsync(binary!, [
      '-hide_banner', '-nostdin', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=864x480:rate=24:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentPart,
    ], { timeout: 120_000 })
    await execFileAsync(binary!, ['-hide_banner', '-nostdin', '-y', '-i', source, '-an', '-c:v', 'copy', silentSource], { timeout: 120_000 })
  }, 120_000)

  afterAll(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true })
  })

  it('reads the frame rate the join matches', async () => {
    expect((await probeMedia(source)).frameRate).toBe(30)
    expect((await probeMedia(silentPart)).frameRate).toBe(24)
  })

  it('joins 4 s + 4 s into 8 s at the new part’s size, with sound all the way through', async () => {
    const out = join(workDir, 'joined.mp4')
    const plan = planExtendJoin(await probeMedia(source), await probeMedia(silentPart), 4)
    if (!plan.join) throw new Error(plan.reason)
    await execFileAsync(binary!, buildJoinArgs(plan, { sourcePath: source, partPath: silentPart, outPath: out }), { timeout: 120_000 })
    const joined = await probeMedia(out)
    expect(joined.durationSeconds).toBeGreaterThan(7.8)
    expect(joined.durationSeconds).toBeLessThan(8.2)
    expect(joined).toMatchObject({ width: 864, height: 480, hasAudio: true, frameRate: 24, videoCodec: 'h264' })
  }, 120_000)

  it('joins two silent sides into a silent 8 s file', async () => {
    const out = join(workDir, 'joined-silent.mp4')
    const plan = planExtendJoin(await probeMedia(silentSource), await probeMedia(silentPart), 4)
    if (!plan.join) throw new Error(plan.reason)
    await execFileAsync(binary!, buildJoinArgs(plan, { sourcePath: silentSource, partPath: silentPart, outPath: out }), { timeout: 120_000 })
    const joined = await probeMedia(out)
    expect(joined.durationSeconds).toBeGreaterThan(7.8)
    expect(joined.durationSeconds).toBeLessThan(8.2)
    expect(joined.hasAudio).toBe(false)
  }, 120_000)
})

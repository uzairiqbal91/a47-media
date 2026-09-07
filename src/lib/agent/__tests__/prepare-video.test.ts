/**
 * ENG-565 — the ffmpeg argv for shrinking a video to the analysis shape. Pure, so the flags that
 * fail SILENTLY are pinned without a binary: a missing `+faststart`, an odd frame dimension libx264
 * refuses, stereo audio doubling the bytes, a shell-string invocation.
 */
import { describe, it, expect } from 'vitest'
import {
  buildPrepareArgs,
  redactUrls,
  PREPARED_AUDIO_BITRATE,
  PREPARED_FPS,
  PREPARED_MAX_EDGE,
} from '@/lib/agent/prepare-video'
import { MAX_VIDEO_SECONDS } from '@/lib/agent/watch-video'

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

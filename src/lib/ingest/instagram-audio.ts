/**
 * ENG-1212 — an Instagram video whose sound is a separate file.
 *
 * For some posts Instagram serves the picture and the sound apart: the scraper's `videoUrl` is
 * picture-only and `audioUrl` is the sound (seen 9 Oct on talking-to-camera posts from
 * @commonsenscs and @keluar.sekejap). Every reel path skips a clip with no sound, so those videos
 * were lost. When the downloaded file has no sound and the post names a sound file, the sound is
 * fetched (same host allowlist, byte cap and connect-time IP check) and joined to the picture
 * without re-encoding. Anything going wrong leaves the file as it was: never worse than before.
 */
import { rename, stat, unlink } from 'node:fs/promises'

import { execFfmpeg, ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { stageBudgetMs } from '@/lib/net/stage-deadline'

const MUX_TIMEOUT_MS = 60_000
const PROBE_TIMEOUT_MS = 30_000
/** `downloadBoundedVideo`'s own limit. */
const DOWNLOAD_TIMEOUT_MS = 90_000

/** The ffmpeg arguments that put the sound file under the picture, both copied as they are. PURE. */
export function muxAudioArgs(videoPath: string, audioPath: string, outPath: string): string[] {
  return ['-hide_banner', '-nostdin', '-y', '-i', videoPath, '-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-shortest', '-movflags', '+faststart', outPath]
}

export interface JoinAudioDeps {
  probe?: typeof probeMedia
  download?: typeof downloadBoundedVideo
  run?: (args: string[]) => Promise<unknown>
}

/**
 * Give a silent downloaded video its separate sound. Returns the file's size afterwards (the same
 * file path either way), whether sound was added, and — ENG-1926 — `soundLost`: the clip is KNOWN
 * to be silent, has a separate sound file, and the join failed. A watcher must then say the sound
 * is missing instead of reporting a silent video.
 */
export async function withSeparateAudio(
  videoPath: string,
  audioUrl: string | undefined,
  /**
   * ENG-1929 — `signal` stops the ffmpeg join when the watch is cancelled.
   * ENG-1927 — `deadlineAt` (epoch ms) cuts each step to the caller's deadline; a step with no time left is skipped.
   */
  options: { maxBytes: number; allowHostSuffixes: readonly string[]; signal?: AbortSignal; deadlineAt?: number },
  deps: JoinAudioDeps = {},
): Promise<{ joined: boolean; bytes: number | null; soundLost: boolean }> {
  if (!audioUrl) return { joined: false, bytes: null, soundLost: false }
  const binary = ffmpegBinaryPath()
  if (!binary) return { joined: false, bytes: null, soundLost: false }
  const audioPath = `${videoPath}.audio.m4a`
  const outPath = `${videoPath}.joined.mp4`
  // Out of time: no step is started, and the clip stays as it was.
  const within = (capMs: number): number => {
    const ms = stageBudgetMs(capMs, options.deadlineAt)
    if (ms === null) throw new Error('no time left to join the sound')
    return ms
  }
  let silent = false
  try {
    const probed = await (deps.probe ?? probeMedia)(videoPath, undefined, within(PROBE_TIMEOUT_MS))
    if (probed.hasAudio) return { joined: false, bytes: null, soundLost: false }
    silent = true
    const got = await (deps.download ?? downloadBoundedVideo)(audioUrl, {
      destPath: audioPath,
      maxBytes: options.maxBytes,
      allowHostSuffixes: options.allowHostSuffixes,
      connectTimeIpCheck: true,
      acceptTypes: ['audio/', 'video/'],
      timeoutMs: within(DOWNLOAD_TIMEOUT_MS),
    })
    if (!got.ok) return { joined: false, bytes: null, soundLost: true }
    const muxMs = within(MUX_TIMEOUT_MS)
    await (deps.run ?? ((args: string[]) => execFfmpeg(binary, args, { timeout: muxMs, maxBuffer: 8 * 1024 * 1024, signal: options.signal })))(muxAudioArgs(videoPath, audioPath, outPath))
    const joined = await (deps.probe ?? probeMedia)(outPath, undefined, within(PROBE_TIMEOUT_MS))
    if (!joined.hasAudio || joined.durationSeconds == null) return { joined: false, bytes: null, soundLost: true }
    await rename(outPath, videoPath)
    return { joined: true, bytes: (await stat(videoPath)).size, soundLost: false }
  } catch (error) {
    // A cancelled watch stops here, rather than going on to send a silent clip.
    if (options.signal?.aborted) throw options.signal.reason ?? error
    console.warn('[instagram-audio] the separate sound could not be joined; the clip stays silent', { error: (error as Error).message })
    return { joined: false, bytes: null, soundLost: silent }
  } finally {
    await unlink(audioPath).catch(() => undefined)
    await unlink(outPath).catch(() => undefined)
  }
}

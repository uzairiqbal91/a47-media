/**
 * The combine (stitch) recipe — the SERVER-SIDE equivalent of the local-ffmpeg handover
 * (`src/lib/story-studio/build-handover.ts`). It matches the handover's editorial RECIPE (hard cuts,
 * ducked ambient, held last frame, lead-in/tail) but normalizes to 30fps/720p to match the existing
 * video worker's output target (so segments concat cleanly) — the handover renders at 24fps, so the two
 * are not frame-identical; the visible result (cut rhythm, audio mix) is the same:
 *
 *  - **Hard cuts** between scenes (NEVER a cross-dissolve — blending different shots ghosts them);
 *    an optional dip-to-black is deferred (not needed for v1).
 *  - **No speed changes** anywhere (video or audio) — clips play at natural speed; if a scene's
 *    narration is longer than its clip, the clip's LAST FRAME is held (tpad) so the voiceover is never
 *    cut. Un-narrated scenes keep their own clip audio at full volume.
 *  - Narration is mixed OVER the clip's ambient (ducked to 0.25) with a per-scene fade in/out; scene 1
 *    gets a 0.7s lead-in before its narration; the final scene holds its last frame for a 2s tail so the
 *    ending breathes. Partial-narration safe (any scene may have no WAV).
 *  - Output: normalized to the aspect box (default 720x1280), 30fps, H.264 + AAC 44.1k — the same target
 *    the existing worker normalizes to, so segments concat by copy.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runFFmpeg, ffprobeDuration, ffprobeHasAudio } from './ffmpeg.js'

const FPS = 30
const LEAD_IN = 0.7 // visuals before scene-1 narration starts
const TAIL = 2.0 // held last frame after the final scene
const AFADE = 0.3 // narration fade in/out
const AMBIENT_DUCK = 0.25 // clip ambience volume UNDER the narration

const DIMS: Record<string, [number, number]> = {
  '9:16': [720, 1280],
  '16:9': [1280, 720],
  '1:1': [720, 720],
}

export interface StitchScene {
  /** Local path to the (already-downloaded) scene clip. */
  clipPath: string
  /** Local path to the scene's narration WAV, or null/undefined for a silent scene. */
  narrationPath?: string | null
}

export interface StitchResult {
  outputPath: string
  durationSec: number
}

/** Escape a path for an ffmpeg concat list line. */
function concatLine(p: string): string {
  return `file '${p.replace(/'/g, "'\\''")}'`
}

/**
 * Combine ordered scenes into one video at `outputPath`. Each scene is normalized, given its audio
 * (narration mixed over ducked ambient, or ambient-only), padded to hold the voiceover + tail, then all
 * segments are concatenated with hard cuts. Returns the final path + duration.
 */
export async function stitchScenes(opts: {
  scenes: StitchScene[]
  aspectRatio: string
  workDir: string
  outputPath: string
}): Promise<StitchResult> {
  if (opts.scenes.length === 0) throw new Error('no scenes to stitch')
  const [W, H] = DIMS[opts.aspectRatio] ?? DIMS['9:16']
  const segPaths: string[] = []

  for (let i = 0; i < opts.scenes.length; i++) {
    const scene = opts.scenes[i]
    const isLast = i === opts.scenes.length - 1
    const leadIn = i === 0 ? LEAD_IN : 0

    // 1. Normalize the clip to the aspect box, 30fps, h264/aac 44.1k stereo (letterbox, never distort).
    //    Agent clips are SILENT (generate_audio:false), so add a silent stereo track when absent — every
    //    normalized segment then has an [0:a] the audio filters can read.
    const norm = join(opts.workDir, `norm_${i}.mp4`)
    const vf = `setpts=PTS-STARTPTS,fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1:1,format=yuv420p`
    if (await ffprobeHasAudio(scene.clipPath)) {
      await runFFmpeg([
        '-i', scene.clipPath,
        '-vf', vf,
        '-af', 'asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo',
        '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-r', String(FPS), '-vsync', 'cfr',
        '-c:a', 'aac', '-b:a', '192k',
        norm,
      ])
    } else {
      await runFFmpeg([
        '-i', scene.clipPath,
        '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-map', '0:v:0', '-map', '1:a:0',
        '-vf', vf,
        '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-r', String(FPS), '-vsync', 'cfr',
        '-c:a', 'aac', '-b:a', '192k', '-shortest',
        norm,
      ])
    }

    const clipDur = await ffprobeDuration(norm)
    const narrDur = scene.narrationPath ? await ffprobeDuration(scene.narrationPath) : 0
    const hasNarration = Boolean(scene.narrationPath) && narrDur > 0

    // Segment length = enough to hold the video AND the (lead-in + narration), plus the tail on the last
    // scene. The clip's last frame is held (tpad) to fill any gap so the voiceover is never cut.
    const contentEnd = Math.max(clipDur, leadIn + narrDur)
    const segLen = Number((contentEnd + (isLast ? TAIL : 0)).toFixed(3))
    const vpad = Number(Math.max(0, segLen - clipDur).toFixed(3))

    const seg = join(opts.workDir, `seg_${i}.mp4`)

    if (hasNarration) {
      const leadMs = Math.round(leadIn * 1000)
      const fadeOutStart = Math.max(0, leadIn + narrDur - AFADE)
      // Narration may arrive at a different rate/layout (ElevenLabs = 24kHz mono) — resample it to the
      // mix format (44.1k stereo) BEFORE delay/fade/amix so amix inputs match.
      const filter =
        `[0:v]tpad=stop_mode=clone:stop_duration=${vpad},setpts=PTS-STARTPTS[v];` +
        `[0:a]volume=${AMBIENT_DUCK},apad[amb];` +
        `[1:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${leadMs}|${leadMs},afade=t=in:st=${leadIn}:d=${AFADE},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${AFADE}[narr];` +
        `[amb][narr]amix=inputs=2:duration=first:normalize=0[a]`
      await runFFmpeg([
        '-i', norm,
        '-i', scene.narrationPath!,
        '-filter_complex', filter,
        '-map', '[v]', '-map', '[a]', '-t', String(segLen),
        '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-r', String(FPS), '-vsync', 'cfr',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '44100',
        seg,
      ])
    } else {
      // No narration → keep the clip's own audio at full volume; pad video + audio to segLen.
      const filter =
        `[0:v]tpad=stop_mode=clone:stop_duration=${vpad},setpts=PTS-STARTPTS[v];` +
        `[0:a]apad[a]`
      await runFFmpeg([
        '-i', norm,
        '-filter_complex', filter,
        '-map', '[v]', '-map', '[a]', '-t', String(segLen),
        '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-r', String(FPS), '-vsync', 'cfr',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '44100',
        seg,
      ])
    }
    segPaths.push(seg)
  }

  // 2. Concat all segments with HARD CUTS. All segments share codec/params → concat-demuxer copy.
  const listPath = join(opts.workDir, 'segments.txt')
  writeFileSync(listPath, segPaths.map(concatLine).join('\n'))
  try {
    await runFFmpeg(['-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', opts.outputPath])
  } catch {
    // Fallback: re-encode concat if a copy-concat rejects mismatched params.
    await runFFmpeg([
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-r', String(FPS), '-c:a', 'aac', '-b:a', '192k',
      opts.outputPath,
    ])
  }

  const durationSec = await ffprobeDuration(opts.outputPath)
  return { outputPath: opts.outputPath, durationSec }
}

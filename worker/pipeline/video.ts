import ffmpeg from 'fluent-ffmpeg';
import ffmpegStatic from 'ffmpeg-static';
import { execFile } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from '../logger.js';

if (ffmpegStatic) {
  ffmpeg.setFfmpegPath(ffmpegStatic as unknown as string);
}

const FPS = 30;

// Feature flag: Use ultrafast preset for intermediate encodes (saves 10-20s)
// These intermediates get re-encoded downstream, so quality loss is invisible in final output.
const INTERMEDIATE_PRESET = process.env.USE_ULTRAFAST_PRESET !== 'false' ? 'ultrafast' : 'fast';
const INTERMEDIATE_CRF = process.env.USE_ULTRAFAST_PRESET !== 'false' ? '23' : '18';

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
}

function parseFps(fpsStr: string | undefined): number {
  if (!fpsStr) return 30;
  const parts = fpsStr.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (den > 0 && !isNaN(num)) return num / den;
  }
  const parsed = Number(fpsStr);
  return isNaN(parsed) ? 30 : parsed;
}

export function probe(filePath: string): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) {
        reject(err);
        return;
      }

      const videoStream = metadata.streams.find(
        (s) => s.codec_type === 'video',
      );

      resolve({
        duration: Number(videoStream?.duration) || metadata.format.duration || 0,
        width: videoStream?.width ?? 0,
        height: videoStream?.height ?? 0,
        fps: parseFps(videoStream?.r_frame_rate),
        codec: videoStream?.codec_name ?? 'unknown',
      });
    });
  });
}

export function probeAudio(filePath: string): Promise<{ duration: number; sampleRate: number }> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) {
        reject(err);
        return;
      }

      const audioStream = metadata.streams.find(
        (s) => s.codec_type === 'audio',
      );

      resolve({
        duration: Number(audioStream?.duration) || metadata.format.duration || 0,
        sampleRate: Number(audioStream?.sample_rate) || 24000,
      });
    });
  });
}

/**
 * Check if a video is already in our target format (720x1280, 30fps, h264, yuv420p, aac 44100).
 * Feature flag: SKIP_REDUNDANT_NORMALIZE (default: true)
 */
async function isAlreadyNormalized(filePath: string): Promise<boolean> {
  try {
    const info = await probe(filePath);
    // Need full ffprobe data for audio check
    const fullProbe = await new Promise<Record<string, unknown>>((res, rej) => {
      ffmpeg.ffprobe(filePath, (err, metadata) => {
        if (err) return rej(err);
        res(metadata as unknown as Record<string, unknown>);
      });
    });
    const streams = (fullProbe as { streams?: Array<Record<string, unknown>> }).streams || [];
    const audioStream = streams.find((s) => s.codec_type === 'audio');

    const fpsOk = Math.abs(info.fps - 30) < 1;
    const resOk = info.width === 720 && info.height === 1280;
    const codecOk = info.codec === 'h264';
    const audioOk = audioStream?.codec_name === 'aac' &&
      (parseInt(String(audioStream?.sample_rate || '0')) === 44100);

    return fpsOk && resOk && codecOk && audioOk;
  } catch {
    return false; // If probe fails, normalize anyway
  }
}

export async function normalizeVideo(inputPath: string, outputPath: string): Promise<string> {
  // Feature flag: skip normalization if already in target format
  if (process.env.SKIP_REDUNDANT_NORMALIZE !== 'false') {
    const alreadyNorm = await isAlreadyNormalized(inputPath);
    if (alreadyNorm) {
      logger.info({ inputPath }, 'Skipping normalization — already 720x1280/30fps/h264/aac');
      await copyFile(inputPath, outputPath);
      return outputPath;
    }
  }

  logger.info({ inputPath, preset: INTERMEDIATE_PRESET }, 'Normalizing video');

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .outputOptions([
        '-c:v', 'libx264',
        '-crf', INTERMEDIATE_CRF,
        '-preset', INTERMEDIATE_PRESET,
        '-vf', `setpts=PTS-STARTPTS,fps=${FPS},scale=720:1280,setsar=1:1,format=yuv420p`,
        '-af', 'asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-vsync', 'cfr',
      ])
      .output(outputPath)
      .on('end', () => {
        logger.info({ outputPath }, 'Video normalized');
        resolve(outputPath);
      })
      .on('error', (err) => {
        logger.error({ err }, 'Normalize failed');
        reject(err);
      })
      .run();
  });
}

export function concatCopy(inputPaths: string[], outputPath: string): Promise<string> {
  const segmentsPath = outputPath.replace(/\.[^.]+$/, '_segments.txt');
  const segmentsContent = inputPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
  writeFileSync(segmentsPath, segmentsContent);

  logger.info({ scenes: inputPaths.length }, 'Concat copy');

  return new Promise((resolve, reject) => {
    ffmpeg()
      .input(segmentsPath)
      .inputOptions(['-f', 'concat', '-safe', '0'])
      .outputOptions(['-c', 'copy'])
      .output(outputPath)
      .on('end', () => {
        logger.info({ outputPath }, 'Concat copy complete');
        resolve(outputPath);
      })
      .on('error', (err) => {
        logger.error({ err }, 'Concat copy failed');
        reject(err);
      })
      .run();
  });
}

export async function replaceAudio(
  videoPath: string,
  audioPath: string,
  outputPath: string,
): Promise<string> {
  logger.info({ videoPath, audioPath }, 'Replacing audio track');

  // Probe video duration for explicit -t flag (more reliable than -shortest with -c:v copy)
  const meta = await probe(videoPath);
  const durationFlag = meta.duration > 0 ? ['-t', String(meta.duration)] : ['-shortest'];

  return new Promise((resolve, reject) => {
    ffmpeg()
      .input(videoPath)
      .input(audioPath)
      .outputOptions([
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-map', '0:v:0',
        '-map', '1:a:0',
        ...durationFlag,
      ])
      .output(outputPath)
      .on('end', () => {
        logger.info({ outputPath }, 'Audio replacement complete');
        resolve(outputPath);
      })
      .on('error', (err) => {
        logger.error({ err }, 'Audio replacement failed');
        reject(err);
      })
      .run();
  });
}

export async function splitAudio(
  inputPath: string,
  splitAtSec: number,
  outputPart1: string,
  outputPart2: string,
): Promise<void> {
  logger.info({ inputPath, splitAtSec }, 'Splitting audio');

  // Part 1: from start to splitAtSec
  await new Promise<void>((res, rej) => {
    ffmpeg(inputPath)
      .outputOptions(['-t', String(splitAtSec), '-c', 'copy'])
      .output(outputPart1)
      .on('end', () => res())
      .on('error', (err) => rej(err))
      .run();
  });

  // Part 2: from splitAtSec to end
  await new Promise<void>((res, rej) => {
    ffmpeg(inputPath)
      .outputOptions(['-ss', String(splitAtSec), '-c', 'copy'])
      .output(outputPart2)
      .on('end', () => res())
      .on('error', (err) => rej(err))
      .run();
  });

  logger.info({ outputPart1, outputPart2 }, 'Audio split complete');
}

// ── Ken Burns Motion Presets ──────────────────────────────────────────

export type KenBurnsMotion =
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'zoom-in-left'
  | 'zoom-in-right';

const MOTION_PRESETS: KenBurnsMotion[] = [
  'zoom-in',
  'pan-right',
  'zoom-out',
  'pan-left',
  'zoom-in-right',
  'zoom-in-left',
];

export function selectMotion(index: number): KenBurnsMotion {
  return MOTION_PRESETS[index % MOTION_PRESETS.length];
}

function buildZoompanFilter(
  motion: KenBurnsMotion,
  width: number,
  height: number,
  fps: number,
): string {
  const s = `${width}x${height}`;
  switch (motion) {
    case 'zoom-in':
      return `zoompan=z='min(zoom+0.003,1.3)':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${s}:fps=${fps}`;
    case 'zoom-out':
      return `zoompan=z='if(eq(on,1),1.3,max(zoom-0.003,1.0))':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${s}:fps=${fps}`;
    case 'pan-left':
      return `zoompan=z='1.15':d=1:x='iw-iw/zoom-on*(iw-iw/zoom)/(duration)':y='ih/2-(ih/zoom/2)':s=${s}:fps=${fps}`;
    case 'pan-right':
      return `zoompan=z='1.15':d=1:x='on*(iw-iw/zoom)/(duration)':y='ih/2-(ih/zoom/2)':s=${s}:fps=${fps}`;
    case 'zoom-in-left':
      return `zoompan=z='min(zoom+0.003,1.3)':d=1:x='iw/4-(iw/zoom/4)':y='ih/2-(ih/zoom/2)':s=${s}:fps=${fps}`;
    case 'zoom-in-right':
      return `zoompan=z='min(zoom+0.003,1.3)':d=1:x='3*iw/4-(iw/zoom*3/4)':y='ih/2-(ih/zoom/2)':s=${s}:fps=${fps}`;
  }
}

export function kenBurns(
  imagePath: string,
  outputPath: string,
  durationSec: number,
  options: { fps?: number; width?: number; height?: number; motion?: KenBurnsMotion } = {},
): Promise<string> {
  const { fps = FPS, width = 720, height = 1280, motion = 'zoom-in' } = options;

  logger.info({ imagePath, durationSec, motion }, 'Ken Burns effect');

  const filter = buildZoompanFilter(motion, width, height, fps);

  return new Promise((resolve, reject) => {
    ffmpeg(imagePath)
      .inputOptions(['-loop', '1'])
      .videoFilters(filter)
      .outputOptions([
        '-t', String(durationSec),
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-crf', '18',
      ])
      .output(outputPath)
      .on('end', () => {
        logger.info({ outputPath }, 'Ken Burns complete');
        resolve(outputPath);
      })
      .on('error', (err) => {
        logger.error({ err }, 'Ken Burns failed');
        reject(err);
      })
      .run();
  });
}

// ── Trim To Exact Duration ───────────────────────────────────────────

export async function trimToExactDuration(
  inputPath: string,
  outputPath: string,
  durationSec: number,
  options?: { allowStreamCopy?: boolean },
): Promise<string> {
  // Feature flag: smart trim with stream copy for small drift
  const smartTrimEnabled = process.env.ENABLE_SMART_TRIM !== 'false';
  const allowStreamCopy = smartTrimEnabled && (options?.allowStreamCopy ?? false);

  // Check actual duration to determine drift
  const meta = await probe(inputPath);
  const drift = meta.duration - durationSec;

  // If already close enough, just copy (no encode needed)
  if (drift <= 0.1 && drift >= 0) {
    logger.info({ inputPath, drift: drift.toFixed(3) }, 'Trim skipped — duration already within 0.1s');
    await copyFile(inputPath, outputPath);
    return outputPath;
  }

  // Stream copy is fast but trims to nearest keyframe — safe when drift < 0.5s
  // and output feeds into replaceAudio (which re-encodes anyway)
  const useStreamCopy = allowStreamCopy && drift > 0 && drift < 0.5;

  if (useStreamCopy) {
    logger.info({ inputPath, durationSec, drift: drift.toFixed(3) }, 'Smart trim (stream copy)');
  } else {
    logger.info({ inputPath, durationSec, preset: INTERMEDIATE_PRESET }, 'Trimming to exact duration');
  }

  return new Promise((resolve, reject) => {
    const cmd = ffmpeg(inputPath);

    if (useStreamCopy) {
      cmd.outputOptions(['-t', String(durationSec), '-c', 'copy']);
    } else {
      cmd.outputOptions([
        '-t', String(durationSec),
        '-c:v', 'libx264',
        '-crf', INTERMEDIATE_CRF,
        '-preset', INTERMEDIATE_PRESET,
        '-c:a', 'aac',
        '-b:a', '192k',
      ]);
    }

    cmd
      .output(outputPath)
      .on('end', () => {
        logger.info({ outputPath, durationSec, streamCopy: useStreamCopy }, 'Trim complete');
        resolve(outputPath);
      })
      .on('error', (err) => {
        logger.error({ err }, 'Trim failed');
        reject(err);
      })
      .run();
  });
}

// ── Darken Video (for kinetic mode text readability) ─────────────────

export function darkenVideo(
  inputPath: string,
  outputPath: string,
  brightness: number = 0.5,
): Promise<string> {
  logger.info({ inputPath, brightness }, 'Darkening video');

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoFilters(`eq=brightness=${-(1 - brightness)}:saturation=0.8`)
      .outputOptions([
        '-c:v', 'libx264',
        '-crf', INTERMEDIATE_CRF,
        '-preset', INTERMEDIATE_PRESET,
        '-an',
      ])
      .output(outputPath)
      .on('end', () => {
        logger.info({ outputPath }, 'Video darkened');
        resolve(outputPath);
      })
      .on('error', (err) => {
        logger.error({ err }, 'Darken failed');
        reject(err);
      })
      .run();
  });
}

// ── Audio Concat (filter-based — handles different sample rates) ──────

/**
 * Concatenate audio files using FFmpeg filter-based concat.
 * Uses filter_complex instead of concat demuxer to handle different
 * sample rates (e.g. ElevenLabs 44100Hz + DashScope 24000Hz).
 */
export function concatAudio(
  inputPaths: string[],
  outputPath: string,
): Promise<string> {
  if (inputPaths.length === 0) throw new Error('No audio files to concat');
  if (inputPaths.length === 1) {
    copyFileSync(inputPaths[0], outputPath);
    return Promise.resolve(outputPath);
  }

  const n = inputPaths.length;
  const inputs = inputPaths.map((_, i) => `[${i}:a]`).join('');
  const filterComplex = `${inputs}concat=n=${n}:v=0:a=1[aout]`;

  const ffmpegPath = (ffmpegStatic as unknown as string) || 'ffmpeg';
  const args: string[] = [];
  for (const p of inputPaths) {
    args.push('-i', p);
  }
  args.push(
    '-filter_complex', filterComplex,
    '-map', '[aout]',
    '-c:a', 'pcm_s16le',
    '-y',
    outputPath,
  );

  logger.info({ files: n }, 'Concat audio (filter-based)');

  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { maxBuffer: 10 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err) {
        logger.error({ err: err.message, stderr: stderr?.slice(-500) }, 'Audio concat failed');
        reject(err);
        return;
      }
      logger.info({ outputPath }, 'Audio concat complete');
      resolve(outputPath);
    });
  });
}

// ── Insert Transition Clips ──────────────────────────────────────────

/**
 * Interleave a transition clip between scene videos, then concat copy.
 * Delegates to concatCopy() — no reimplementation.
 */
export async function insertTransitionClips(
  scenePaths: string[],
  transitionPath: string,
  outputPath: string,
): Promise<string> {
  const interleaved: string[] = [];
  for (let i = 0; i < scenePaths.length; i++) {
    interleaved.push(scenePaths[i]);
    if (i < scenePaths.length - 1) {
      interleaved.push(transitionPath);
    }
  }
  logger.info(
    { scenes: scenePaths.length, transitions: scenePaths.length - 1 },
    'Inserting transition clips between scenes',
  );
  return concatCopy(interleaved, outputPath);
}

// ── Crossfade Concat (smooth transitions between scenes) ─────────────
// Uses FFmpeg xfade (video) + acrossfade (audio) to dissolve between clips.
// Falls back to concatCopy if clips are too short for transitions.

export async function xfadeConcat(
  inputPaths: string[],
  outputPath: string,
  transitionDurationSec: number = 0.4,
): Promise<string> {
  if (inputPaths.length === 0) throw new Error('No clips for xfade concat');
  if (inputPaths.length === 1) {
    copyFileSync(inputPaths[0], outputPath);
    return outputPath;
  }

  // Probe all clip durations
  const durations: number[] = [];
  for (const p of inputPaths) {
    const meta = await probe(p);
    durations.push(meta.duration);
  }

  const N = inputPaths.length;

  // Safety: cap transition at 40% of shortest clip to avoid negative offsets
  const minDuration = Math.min(...durations);
  const safeT = Math.min(transitionDurationSec, minDuration * 0.4);

  if (safeT < 0.1) {
    logger.warn(
      { minDuration, requestedT: transitionDurationSec },
      'Clips too short for crossfade, falling back to hard cut',
    );
    return concatCopy(inputPaths, outputPath);
  }

  // Build filter_complex: chain xfade (video) + acrossfade (audio)
  const filters: string[] = [];
  let accDuration = durations[0];

  for (let i = 0; i < N - 1; i++) {
    const offset = Math.max(0, accDuration - safeT);

    const vIn1 = i === 0 ? '[0:v]' : `[xv${i - 1}]`;
    const vIn2 = `[${i + 1}:v]`;
    const vOut = i === N - 2 ? '[outv]' : `[xv${i}]`;

    const aIn1 = i === 0 ? '[0:a]' : `[xa${i - 1}]`;
    const aIn2 = `[${i + 1}:a]`;
    const aOut = i === N - 2 ? '[outa]' : `[xa${i}]`;

    filters.push(
      `${vIn1}${vIn2}xfade=transition=fade:duration=${safeT}:offset=${offset.toFixed(3)}${vOut}`,
    );
    filters.push(
      `${aIn1}${aIn2}acrossfade=d=${safeT}${aOut}`,
    );

    accDuration = offset + durations[i + 1];
  }

  const filterComplex = filters.join(';');

  const ffmpegPath = ffmpegStatic as unknown as string;
  if (!ffmpegPath) {
    logger.warn('ffmpeg-static path not found, falling back to hard cut');
    return concatCopy(inputPaths, outputPath);
  }

  const args: string[] = [];
  for (const p of inputPaths) {
    args.push('-i', p);
  }
  args.push(
    '-filter_complex', filterComplex,
    '-map', '[outv]',
    '-map', '[outa]',
    '-c:v', 'libx264',
    '-crf', INTERMEDIATE_CRF,
    '-preset', INTERMEDIATE_PRESET,
    '-c:a', 'aac',
    '-b:a', '192k',
    '-y',
    outputPath,
  );

  logger.info(
    { scenes: N, transitionSec: safeT, totalExpectedDur: accDuration.toFixed(1) },
    'Crossfade concat',
  );

  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { maxBuffer: 10 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err) {
        logger.error(
          { err: err.message, stderr: stderr?.slice(-500) },
          'Crossfade concat failed, falling back to hard cut',
        );
        // Fallback: hard cut concat on failure
        concatCopy(inputPaths, outputPath).then(resolve).catch(reject);
        return;
      }
      logger.info({ outputPath }, 'Crossfade concat complete');
      resolve(outputPath);
    });
  });
}

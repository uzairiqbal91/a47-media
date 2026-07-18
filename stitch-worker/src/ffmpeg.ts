/**
 * Thin ffmpeg/ffprobe wrappers over the system binaries (no npm ffmpeg dep — the Docker image installs
 * ffmpeg). Every command is `-y -hide_banner -loglevel error` so failures surface a clean stderr tail.
 */
import { spawn } from 'node:child_process'

export function runFFmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args])
    let stderr = ''
    proc.stderr.on('data', (d) => {
      stderr += d.toString()
    })
    proc.on('error', reject)
    proc.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-1000)}`)),
    )
  })
}

/** Duration in seconds (0 if unknown). */
export function ffprobeDuration(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      path,
    ])
    let out = ''
    proc.stdout.on('data', (d) => {
      out += d.toString()
    })
    proc.on('error', reject)
    proc.on('close', () => {
      const n = parseFloat(out.trim())
      resolve(Number.isFinite(n) ? n : 0)
    })
  })
}

/** width x height of the first video stream (for output verification). */
export function ffprobeDimensions(path: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'csv=p=0:s=x',
      path,
    ])
    let out = ''
    proc.stdout.on('data', (d) => {
      out += d.toString()
    })
    proc.on('error', reject)
    proc.on('close', () => {
      const [w, h] = out.trim().split('x').map((v) => parseInt(v, 10))
      resolve({ width: w || 0, height: h || 0 })
    })
  })
}

/** Generate a sine-tone WAV — a stand-in for narration when proving the audio timeline locally. */
export function makeToneWav(path: string, durationSec: number, freq = 300): Promise<void> {
  return runFFmpeg(['-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${durationSec}`, '-ar', '44100', '-ac', '2', path])
}

/** True if the file has at least one audio stream (agent clips are silent — generate_audio:false). */
export function ffprobeHasAudio(path: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', path])
    let out = ''
    proc.stdout.on('data', (d) => {
      out += d.toString()
    })
    proc.on('error', reject)
    proc.on('close', () => resolve(out.trim().length > 0))
  })
}

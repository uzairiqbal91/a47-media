import { randomUUID } from 'crypto'
import { execFile } from 'child_process'
import { writeFile, readFile, unlink, mkdir, rmdir } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/** Get video duration in seconds via ffprobe */
async function probeDuration(videoPath: string): Promise<number> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    videoPath,
  ])
  const duration = parseFloat(stdout.trim())
  if (!duration || duration <= 0) throw new Error('Could not determine video duration')
  return duration
}

/** Extract a single frame at a given timestamp */
async function extractFrame(videoPath: string, timestamp: number, outputPath: string): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-ss', String(timestamp),
    '-i', videoPath,
    '-frames:v', '1',
    '-vf', 'scale=720:-1',
    '-y',
    outputPath,
  ])
}

/**
 * Download a video from URL, extract 3-4 keyframes, return as base64 JPEG strings.
 * Cleans up all temp files on completion.
 */
export async function extractKeyframes(videoUrl: string): Promise<string[]> {
  const id = randomUUID()
  const workDir = join(tmpdir(), `keyframes-${id}`)
  await mkdir(workDir, { recursive: true })

  const videoPath = join(workDir, 'input.mp4')
  const framePaths: string[] = []

  try {
    // Download video with size guard (50MB limit to prevent OOM in serverless)
    const MAX_VIDEO_SIZE = 50 * 1024 * 1024
    const res = await fetch(videoUrl)
    if (!res.ok) throw new Error(`Failed to download video: ${res.status}`)
    const contentLength = parseInt(res.headers.get('content-length') || '0')
    if (contentLength > MAX_VIDEO_SIZE) {
      throw new Error(`Video too large (${Math.round(contentLength / 1024 / 1024)}MB). Maximum ${MAX_VIDEO_SIZE / 1024 / 1024}MB allowed.`)
    }
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length > MAX_VIDEO_SIZE) {
      throw new Error(`Video too large (${Math.round(buffer.length / 1024 / 1024)}MB). Maximum ${MAX_VIDEO_SIZE / 1024 / 1024}MB allowed.`)
    }
    await writeFile(videoPath, buffer)

    // Get duration
    const duration = await probeDuration(videoPath)

    // Pick timestamps: 3 frames for short videos (<6s), 4 for longer
    const percentages = duration < 6
      ? [0.25, 0.5, 0.75]
      : [0.25, 0.4, 0.6, 0.8]
    const timestamps = percentages.map(p => Math.max(0.1, p * duration))

    // Extract frames
    for (let i = 0; i < timestamps.length; i++) {
      const framePath = join(workDir, `frame-${i}.jpg`)
      framePaths.push(framePath)
      await extractFrame(videoPath, timestamps[i], framePath)
    }

    // Read frames as base64
    const base64Frames: string[] = []
    for (const fp of framePaths) {
      const buf = await readFile(fp)
      base64Frames.push(buf.toString('base64'))
    }

    return base64Frames
  } finally {
    // Cleanup all temp files
    const allFiles = [videoPath, ...framePaths]
    await Promise.allSettled(allFiles.map(f => unlink(f).catch(() => {})))
    await rmdir(workDir).catch(() => {})
  }
}

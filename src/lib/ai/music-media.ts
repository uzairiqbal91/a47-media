import 'server-only'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import ffmpeg from 'ffmpeg-static'

const execute = promisify(execFile)
const MAX_MP3_BYTES = 25 * 1024 * 1024

/** Decode for validation and duration; return only the duration, preserving original MP3 bytes. */
export async function inspectMusicMp3(bytes: Buffer): Promise<number> {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4 || bytes.length > MAX_MP3_BYTES ||
    !(bytes.toString('ascii', 0, 3) === 'ID3' ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) {
    throw new Error('Invalid Music MP3')
  }
  if (!ffmpeg) throw new Error('Music decoder unavailable')
  const directory = await mkdtemp(join(tmpdir(), 'lyria-mp3-'))
  try {
    const path = join(directory, 'output.mp3')
    await writeFile(path, bytes)
    const { stdout } = await execute(ffmpeg, [
      '-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe',
      '-f', 'mp3', '-i', path, '-map', '0:a:0', '-vn', '-sn', '-dn', '-threads', '1',
      '-f', 'null', '-progress', 'pipe:1', '-nostats', '-',
    ], { timeout: 30_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL', shell: false })
    const times = [...stdout.matchAll(/^out_time_us=(\d+)$/gm)]
    const seconds = Number(times.at(-1)?.[1]) / 1_000_000
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Invalid Music duration')
    return seconds
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

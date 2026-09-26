/**
 * ENG-839 — an iPhone-style HDR clip (HEVC 10-bit, HLG, BT.2020) made from ffmpeg's colour test
 * pattern, and a measure of how washed out a frame of any conversion of it is. A straight 8-bit
 * conversion of this clip measures about 0.63 saturation; the pattern itself about 0.96.
 */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'

const run = promisify(execFile)

export async function makeHlgClip(ffmpeg: string, dir: string, name = 'iphone-hdr.mov', size = '640x360'): Promise<string> {
  const out = join(dir, name)
  await run(ffmpeg, [
    '-hide_banner', '-nostdin', '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30`, '-t', '1.5',
    '-vf', 'zscale=tin=bt709:pin=bt709:min=bt709:rin=tv:t=arib-std-b67:p=bt2020:m=bt2020nc:r=tv,format=yuv420p10le',
    '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc',
    out,
  ], { timeout: 60_000 })
  return out
}

/** Mean saturation of the frame at 0.5 s, optionally only inside `crop` ("w:h:x:y"). */
export async function frameSaturation(ffmpeg: string, video: string, crop?: string): Promise<number> {
  const png = `${video}.png`
  const vf = [crop ? `crop=${crop}` : null, 'scale=320:-2'].filter(Boolean).join(',')
  await run(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-ss', '0.5', '-i', video, '-frames:v', '1', '-vf', vf, png], { timeout: 30_000 })
  return imageSaturation(png)
}

/** Mean saturation of a still picture (a path or its bytes). */
export async function imageSaturation(image: string | Buffer): Promise<number> {
  const { data } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  let sum = 0
  for (let i = 0; i < data.length; i += 3) {
    const max = Math.max(data[i], data[i + 1], data[i + 2])
    sum += max === 0 ? 0 : (max - Math.min(data[i], data[i + 1], data[i + 2])) / max
  }
  return sum / (data.length / 3)
}

// @vitest-environment node
/**
 * ENG-1178 review — the real ffmpeg graph: the slideshow is as long as its slides, and every photo
 * MOVES (a zoom-out froze after its first frame before the fix, 9 Oct).
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { ffmpegBinaryPath, probeMedia } from '../compose-seventy-thirty'
import { renderSlideshow } from '../slideshow'

const run = promisify(execFile)
const binary = ffmpegBinaryPath()

async function textured(path: string, seed: number) {
  const size = 240
  const data = Buffer.alloc(size * size * 3)
  for (let i = 0; i < size * size; i += 1) {
    const x = i % size
    const y = Math.floor(i / size)
    data[i * 3] = (x * 7 + seed * 40) % 256
    data[i * 3 + 1] = (y * 5 + seed * 90) % 256
    data[i * 3 + 2] = ((x ^ y) * 3) % 256
  }
  await writeFile(path, await sharp(data, { raw: { width: size, height: size, channels: 3 } }).jpeg().toBuffer())
}

describe.skipIf(!binary)('renderSlideshow (real ffmpeg)', () => {
  it('two photos, 4 s each: 8 s long, and both the zoom-in and the zoom-out photo move', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'slideshow-render-'))
    try {
      await textured(join(dir, 'a.jpg'), 1)
      await textured(join(dir, 'b.jpg'), 2)
      const out = join(dir, 'out.mp4')
      await renderSlideshow({
        photoPaths: [join(dir, 'a.jpg'), join(dir, 'b.jpg')],
        captions: [],
        branding: { colors: { groundHex: '#000000', accentHex: '#ff0000', inkHex: '#ffffff' }, fontSource: 'template_default', logo: null, logoSource: 'none' } as never,
        recipe: null,
        template: 'headline_top',
        workDir: dir,
        outPath: out,
      })
      expect((await probeMedia(out)).durationSeconds).toBeCloseTo(8, 0)
      const distinct = async (from: number) => {
        const { stdout } = await run(binary!, ['-hide_banner', '-loglevel', 'error', '-ss', String(from), '-t', '3.5', '-i', out, '-vf', 'scale=120:-2', '-f', 'framemd5', '-'], { maxBuffer: 8 * 1024 * 1024 })
        return new Set(stdout.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop())).size
      }
      // Slide 1 zooms in, slide 2 zooms out: each shows many different frames, not one still.
      expect(await distinct(0.2)).toBeGreaterThan(30)
      expect(await distinct(4.2)).toBeGreaterThan(30)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

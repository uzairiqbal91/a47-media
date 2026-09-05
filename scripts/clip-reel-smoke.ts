/**
 * ENG-535 — render a "70/30" clip reel locally, with no database and no Apify call.
 *
 *   npx tsx scripts/clip-reel-smoke.ts --clip ./sample.mp4 --headline "Dubai Metro Blue Line opens" \
 *     --out ./out.mp4 [--logo ./mark.png] [--still ./press.jpg] [--credit "Video: @handle"] \
 *     [--band 0.65] [--cap 30] [--min 0] [--ground '#101820']
 *
 * This is the only way to look at the thing before it reaches a client's Instagram: it writes the
 * MP4 AND the intermediate still PNG beside it, then prints the measured geometry — band height, the
 * wrapped headline lines, the lockup box and its clear space — so the playbook's review checklist
 * (§2.7 items 5, 6 and 11) can be checked against what was painted rather than intended.
 *
 * With no `--clip`, it generates a synthetic source with ffmpeg's own `testsrc`, so the pipeline can
 * be exercised on a machine with no footage to hand.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { renderReelStill, resolveReelBrandFromPalette } from '../src/lib/clip-reel/render-reel-still'
import { reelBandHeight } from '../src/lib/clip-reel/reel-geometry'
import { composeSeventyThirty, extractClipFrame, ffmpegBinaryPath } from '../src/lib/clip-reel/compose-seventy-thirty'

const execFileAsync = promisify(execFile)

function argValueFrom(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? argv[index + 1] : undefined
}

/**
 * A numeric flag, or a refusal.
 *
 * `Number(undefined)` is NaN and `Number('')` is 0, so a bare `--cap` with no value would silently
 * become one of those and reach ffmpeg as `-t NaN`. A flag that was typed and cannot be read is an
 * error, not a default.
 */
function numberArg(argv: readonly string[], name: string): number | undefined {
  const raw = argValueFrom(argv, name)
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isFinite(value)) {
    throw new Error(`--${name} needs a number (got ${JSON.stringify(raw)})`)
  }
  return value
}

/** The synthetic source. Shared shape with the ffmpeg smoke test: one recipe, one set of surprises. */
export async function synthesiseTestClip(outPath: string, seconds = 12): Promise<string> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('No ffmpeg binary — cannot synthesise a clip.')
  await execFileAsync(binary, [
    '-hide_banner', '-nostdin', '-y',
    '-f', 'lavfi', '-i', `testsrc=size=1280x720:rate=30:duration=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    outPath,
  ], { timeout: 120_000 })
  return outPath
}

async function main(): Promise<void> {
  const argv = process.argv
  const headline = argValueFrom(argv, 'headline') ?? 'Dubai Metro Blue Line Opens To Passengers'
  const outPath = resolve(argValueFrom(argv, 'out') ?? './clip-reel-out.mp4')
  const credit = argValueFrom(argv, 'credit') ?? 'Video: @a47news'
  const topBandRatio = numberArg(argv, 'band')
  const durationCapSeconds = numberArg(argv, 'cap')
  // The CLI exists to look at output, including output shorter than a publishable reel.
  const minSeconds = numberArg(argv, 'min') ?? 0
  const ground = argValueFrom(argv, 'ground')
  const brand = ground ? resolveReelBrandFromPalette([ground]) : undefined

  const workDir = await mkdtemp(join(tmpdir(), 'clip-reel-smoke-'))
  try {
    const clipArg = argValueFrom(argv, 'clip')
    const clipPath = clipArg ? resolve(clipArg) : await synthesiseTestClip(join(workDir, 'synthetic.mp4'))
    if (!clipArg) console.log('no --clip given; generated a 12s testsrc clip')

    const logoArg = argValueFrom(argv, 'logo')
    const stillArg = argValueFrom(argv, 'still')
    const brandMark: Buffer | null = logoArg ? await readFile(resolve(logoArg)) : null
    let background: Buffer | null = stillArg ? await readFile(resolve(stillArg)) : null
    if (!background) {
      background = await extractClipFrame(clipPath, join(workDir, 'frame.png'))
      console.log(background ? 'top band: frame lifted from the clip' : 'top band: ground colour (no frame available)')
    }

    const still = await renderReelStill({ headline, backgroundImage: background, brandMark, credit, topBandRatio, brand })
    const stillPath = join(dirname(outPath), `${basename(outPath, '.mp4')}-still.png`)
    await writeFile(stillPath, still.png)

    const composed = await composeSeventyThirty({
      clipPath,
      still: still.png,
      outPath,
      workDir,
      bandHeight: still.layout.bandHeight,
      groundColor: still.layout.groundHex,
      durationCapSeconds,
      minSeconds,
    })

    console.log('\nstill  :', stillPath)
    console.log('reel   :', composed.path)
    console.log('size   :', `${composed.width}x${composed.height}`)
    console.log('length :', `${composed.durationSeconds.toFixed(2)}s`)
    console.log('bytes  :', composed.fileSizeBytes.toLocaleString())
    console.log('audio  :', composed.hasAudio ? 'kept' : 'none in source')
    console.log('rotate :', composed.sourceRotationDegrees ?? 'none declared')
    console.log('band   :', `${still.layout.bandHeight}px top / ${composed.geometry.clipBandHeight}px clip`
      + (composed.geometry.portrait ? ' (portrait source — fitted by height)' : ''))
    console.log('lines  :', JSON.stringify(still.layout.headlineLines))
    console.log('type   :', `${still.layout.headlineFontSizePx}px ${still.layout.headlineFamily}`
      + (still.layout.headlineTruncated ? ' (headline was CUT)' : ''))
    console.log('brand  :', `${still.layout.brandSource} · ground ${still.layout.groundHex} · ink ${still.layout.inkHex}`)
    console.log('logo   :', still.layout.logoBox
      ? `${JSON.stringify(still.layout.logoBox)} clear=${still.layout.logoClearSpace}px (${still.layout.logoTreatment})`
      : 'none supplied')
    console.log('credit :', JSON.stringify(still.layout.creditBox))
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})

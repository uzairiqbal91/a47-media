#!/usr/bin/env node
/**
 * Camera movement previews (Video V05 · ENG-874): turns Fish's A47 clips into the picker's tile art.
 *
 *   npm run studio:camera-previews -- --src <folder with <key>.mp4 files> [--only slow_push_in,whip_pan]
 *
 * For each CAMERA_VOCAB move with a clip in --src (`<key>.mp4`, `.mov` or `.webm`):
 *   public/studio/camera/<key>.webp   looping animated WebP, 336 × 288 (7:6, 2× the tile), 15 fps, ≤ 300 KB
 *   public/studio/camera/<key>.jpg    its first frame: the still (reduced motion, and before the WebP loads)
 * then points src/lib/studio/camera-previews.json at the WebP. Moves with no clip keep their still.
 *
 * Trim: 3 s from 0.5 s in, by default. Per clip, add `trim.json` next to the clips:
 *   { "slow_push_in": { "start": 1, "duration": 3, "speed": 1.5 } }
 * `speed` plays the move faster in the tile (for the three slow moves, if they look frozen). Direction never changes.
 *
 * Needs ffmpeg on PATH (frames) and sharp (already a dependency, ≥ 0.34, for `join: { animated: true }`):
 * the Homebrew ffmpeg has no WebP encoder, so sharp does the encoding.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const WIDTH = 336
export const HEIGHT = 288
export const FPS = 15
export const MAX_BYTES = 300 * 1024
const DEFAULT_TRIM = { start: 0.5, duration: 3, speed: 1 }
const CLIP_EXTENSIONS = ['.mp4', '.mov', '.webm']

/** The trim for one clip: defaults, overridden by its trim.json entry. Invalid numbers fall back. */
export function clipSettings(key, trims = {}) {
  const entry = trims[key] ?? {}
  const pick = (name, min, max) => {
    const value = Number(entry[name])
    return Number.isFinite(value) && value >= min && value <= max ? value : DEFAULT_TRIM[name]
  }
  return { start: pick('start', 0, 60), duration: pick('duration', 1, 6), speed: pick('speed', 0.5, 3) }
}

/** The manifest with `animated` set for each converted key. Keys not in the manifest are ignored. */
export function updateManifest(manifest, convertedKeys) {
  const next = structuredClone(manifest)
  for (const key of convertedKeys) {
    if (!next[key]) continue
    next[key] = { still: `/studio/camera/${key}.jpg`, animated: `/studio/camera/${key}.webp` }
  }
  return next
}

function findClip(srcDir, key) {
  for (const extension of CLIP_EXTENSIONS) {
    const candidate = join(srcDir, `${key}${extension}`)
    if (existsSync(candidate)) return candidate
  }
  return null
}

function extractFrames(clip, settings, framesDir, fps) {
  const sourceSeconds = settings.duration * settings.speed
  const filters = [
    `setpts=PTS/${settings.speed}`,
    `fps=${fps}`,
    `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase`,
    `crop=${WIDTH}:${HEIGHT}`,
  ].join(',')
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-ss', String(settings.start), '-t', String(sourceSeconds), '-i', clip,
    '-vf', filters, '-an',
    join(framesDir, '%03d.png'),
  ])
  return readdirSync(framesDir).filter(name => name.endsWith('.png')).sort().map(name => join(framesDir, name))
}

async function encode(sharp, frames, fps, quality, outFile) {
  const delay = Math.round(1000 / fps)
  await sharp(frames, { join: { animated: true } })
    .webp({ quality, effort: 6, loop: 0, delay: frames.map(() => delay) })
    .toFile(outFile)
  return statSync(outFile).size
}

async function convert(sharp, key, clip, settings, outDir) {
  const webp = join(outDir, `${key}.webp`)
  // Try the full 15 fps first, then lower quality, then 12 fps, until it fits the budget.
  for (const [fps, quality] of [[FPS, 70], [FPS, 58], [12, 58], [12, 46]]) {
    const framesDir = mkdtempSync(join(tmpdir(), `camera-${key}-`))
    try {
      const frames = extractFrames(clip, settings, framesDir, fps)
      if (frames.length === 0) throw new Error(`no frames from ${clip} (check start/duration in trim.json)`)
      await sharp(frames[0]).jpeg({ quality: 78, mozjpeg: true }).toFile(join(outDir, `${key}.jpg`))
      const bytes = await encode(sharp, frames, fps, quality, webp)
      if (bytes <= MAX_BYTES || (fps === 12 && quality === 46)) return { bytes, frames: frames.length, fps, quality }
    } finally {
      rmSync(framesDir, { recursive: true, force: true })
    }
  }
  throw new Error('unreachable')
}

function parseArgs(argv) {
  const args = { src: null, only: null }
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--src') args.src = argv[++index]
    else if (argv[index] === '--only') args.only = new Set(argv[++index].split(',').map(key => key.trim()).filter(Boolean))
  }
  return args
}

async function main() {
  const root = resolve(new URL('../..', import.meta.url).pathname)
  const manifestPath = join(root, 'src/lib/studio/camera-previews.json')
  const outDir = join(root, 'public/studio/camera')
  const { src, only } = parseArgs(process.argv.slice(2))
  if (!src) {
    console.error('Usage: npm run studio:camera-previews -- --src <folder with <key>.mp4 files> [--only key1,key2]')
    process.exit(1)
  }
  const srcDir = resolve(src)
  const trimsPath = join(srcDir, 'trim.json')
  const trims = existsSync(trimsPath) ? JSON.parse(readFileSync(trimsPath, 'utf8')) : {}
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const { default: sharp } = await import('sharp')

  const converted = []
  for (const key of Object.keys(manifest)) {
    if (only && !only.has(key)) continue
    const clip = findClip(srcDir, key)
    if (!clip) {
      console.log(`${key.padEnd(15)} no clip, keeps its still`)
      continue
    }
    const settings = clipSettings(key, trims)
    const result = await convert(sharp, key, clip, settings, outDir)
    converted.push(key)
    const over = result.bytes > MAX_BYTES ? '  OVER BUDGET: trim it shorter' : ''
    console.log(`${key.padEnd(15)} ${(result.bytes / 1024).toFixed(0).padStart(4)} KB · ${result.frames} frames @ ${result.fps} fps · q${result.quality}${over}`)
  }

  writeFileSync(manifestPath, `${JSON.stringify(updateManifest(manifest, converted), null, 2)}\n`)
  console.log(`\n${converted.length} of ${Object.keys(manifest).length} moves have a looping preview.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}

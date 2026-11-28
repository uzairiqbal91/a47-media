// @vitest-environment node
/**
 * ENG-2214 — the ad caption route leaves `ffmpeg-static` out of its bundle (ENG-2032), so nothing it
 * loads may import that package. On 19 Nov its clip probe came from compose-seventy-thirty, which
 * does, and every production caption burn failed with "Cannot find module ffmpeg-static".
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseProbeOutput, probeMediaWith } from '@/lib/clip-reel/probe-media'
import { parseProbeOutput as reExported } from '@/lib/clip-reel/compose-seventy-thirty'

const ROOT = process.cwd()
const ROUTE = 'src/app/api/internal/ad-captions/route.ts'
const COMPOSE = 'src/lib/clip-reel/compose-seventy-thirty.ts'
/** The one load the route may make: the binary fallback, never taken because the route passes one. */
const ALLOWED = { from: 'src/lib/ads/burn-ad-captions.ts', fn: 'usableBinary' }

/**
 * Every module specifier a file loads at run time: static, multi-line, side-effect, re-export, dynamic, require.
 * ENG-2461 — `import type` and `export type` are left out: TypeScript erases them, so they load nothing and add
 * nothing to the bundle (ENG-2446's `import type { CarouselRenderTheme }` in carousel-theme.ts is the case).
 * An inline `import { type A, b }` still counts, since it can load the module.
 */
function specifiers(source: string): Array<{ spec: string; index: number; dynamic: boolean }> {
  const found: Array<{ spec: string; index: number; dynamic: boolean }> = []
  const patterns: Array<[RegExp, boolean]> = [
    [/\b(?:import|export)(?!\s+type\s)\s+[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/g, false],
    [/\bimport\s+['"]([^'"]+)['"]/g, false],
    [/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g, true],
    [/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, true],
  ]
  for (const [pattern, dynamic] of patterns) {
    for (const match of source.matchAll(pattern)) found.push({ spec: match[1], index: match.index ?? 0, dynamic })
  }
  return found
}

function resolveSpec(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join(ROOT, 'src', spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null
  if (!base) return null
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

/** The function a source offset sits in, by the nearest `function name(` before it. */
function enclosingFunction(source: string, index: number): string | null {
  const before = source.slice(0, index)
  const names = [...before.matchAll(/function\s+(\w+)\s*\(/g)]
  return names.length > 0 ? names[names.length - 1][1] : null
}

/** Each place the route's module graph reaches ffmpeg-static or compose-seventy-thirty: forbidden, and the allowed one. */
function routeLoads(): { forbidden: string[]; allowed: string[] } {
  const seen = new Set<string>()
  const queue = [join(ROOT, ROUTE)]
  const loads: string[] = []
  const allowedLoads: string[] = []
  while (queue.length > 0) {
    const file = queue.shift()!
    if (seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const { spec, index, dynamic } of specifiers(source)) {
      const target = spec === 'ffmpeg-static' ? spec : resolveSpec(file, spec)
      if (!target) continue
      const from = relative(ROOT, file)
      if (target === 'ffmpeg-static' || relative(ROOT, target) === COMPOSE) {
        const allowed = dynamic && from === ALLOWED.from && enclosingFunction(source, index) === ALLOWED.fn
        if (allowed) allowedLoads.push(`${from} -> ${spec}`)
        else loads.push(`${from} -> ${spec}`)
        continue
      }
      queue.push(target)
    }
  }
  return { forbidden: loads, allowed: allowedLoads }
}

describe('probe-media (ENG-2214)', () => {
  it('nothing the caption route loads reaches ffmpeg-static, except the binary fallback it never takes', () => {
    expect(routeLoads().forbidden).toEqual([])
  })

  it('the walk still sees the binary fallback, so leaving type imports out has not blinded it', () => {
    expect(routeLoads().allowed).toEqual([`${ALLOWED.from} -> @/lib/clip-reel/compose-seventy-thirty`])
  })

  it('a type-only import is not a load; a value or inline-type import is', () => {
    const specs = (source: string) => specifiers(source).map((s) => s.spec)
    expect(specs("import type { A } from './a'\nexport type { B } from './b'")).toEqual([])
    expect(specs("import { type A, b } from './a'\nexport { c } from './c'\nimport typeface from './t'")).toEqual(['./a', './c', './t'])
  })

  it('probe-media itself imports only Node built-ins', () => {
    const specs = specifiers(readFileSync(join(ROOT, 'src/lib/clip-reel/probe-media.ts'), 'utf8')).map((s) => s.spec)
    expect(specs.every((spec) => spec.startsWith('node:'))).toBe(true)
  })

  it('compose-seventy-thirty still offers the same parser', () => {
    expect(reExported).toBe(parseProbeOutput)
  })

  it('a binary that cannot run gives an empty probe, not a throw', async () => {
    const probe = await probeMediaWith('/nonexistent/ffmpeg', '/nonexistent/clip.mp4', 2_000)
    expect(probe).toMatchObject({ durationSeconds: null, width: null, height: null, hasAudio: false })
  })

  it('reads a 9:16 clip banner', () => {
    const banner = [
      '  Duration: 00:00:15.04, start: 0.000000, bitrate: 2601 kb/s',
      '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1080x1920, 2470 kb/s, 24 fps, 24 tbr',
      '  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 128 kb/s',
    ].join('\n')
    expect(parseProbeOutput(banner)).toMatchObject({ width: 1080, height: 1920, hasAudio: true, frameRate: 24 })
  })
})

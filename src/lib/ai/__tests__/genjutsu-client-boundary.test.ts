/**
 * The preview build failed because AI Videos and Power Studio imported `genjutsu-video.ts`.
 * That file reads the uploaded clip and, through the Kling duration helper, loads `sharp`.
 * `sharp` needs Node's `fs`, which a browser bundle cannot include.
 *
 * This walk follows static imports from the two browser pages. A value import of the clip
 * reader, the Kling file, `sharp`, or `server-only` fails here, before another preview deploy.
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '../../..')
const ENTRIES = [
  'components/ai-videos/VideoGeneratorForm.tsx',
  'components/power-studio/PowerStudioWorkspace.tsx',
]

const FORBIDDEN_SPECIFIER = [
  /^node:/,
  /^sharp$/,
  /^server-only$/,
  /^fs$/,
  /^crypto$/,
  /^child_process$/,
]

const FORBIDDEN_FILE = [
  /\/genjutsu-video\.ts$/,
  /\/fal-kling-video-provider\.ts$/,
]

function resolveSpecifier(specifier: string, fromFile: string): string | null {
  let base: string
  if (specifier.startsWith('@/')) base = path.join(SRC, specifier.slice(2))
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(fromFile), specifier)
  else return null

  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  return null
}

function staticImports(source: string): string[] {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  const found: string[] = []
  const re = /(?:^|\n)\s*import\s+([^'"]*?)from\s*['"]([^'"]+)['"]/g
  let match: RegExpExecArray | null
  while ((match = re.exec(withoutComments)) !== null) {
    if (/^\s*type\s/.test(match[1])) continue
    found.push(match[2])
  }
  const bare = /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g
  while ((match = bare.exec(withoutComments)) !== null) found.push(match[1])
  const reExport = /(?:^|\n)\s*export\s+([^'"]*?)from\s*['"]([^'"]+)['"]/g
  while ((match = reExport.exec(withoutComments)) !== null) {
    if (/^\s*type\s/.test(match[1])) continue
    found.push(match[2])
  }
  return found
}

function violationsFrom(entry: string): string[] {
  const start = path.join(SRC, entry)
  const seen = new Set<string>()
  const queue = [start]
  const via = new Map<string, string[]>([[start, [entry]]])
  const violations: string[] = []

  while (queue.length) {
    const file = queue.shift()!
    if (seen.has(file)) continue
    seen.add(file)
    const chain = via.get(file) ?? []
    for (const specifier of staticImports(fs.readFileSync(file, 'utf8'))) {
      if (FORBIDDEN_SPECIFIER.some((pattern) => pattern.test(specifier))) {
        violations.push(`${chain.join(' → ')} → "${specifier}"`)
        continue
      }
      const resolved = resolveSpecifier(specifier, file)
      if (!resolved || seen.has(resolved)) continue
      if (FORBIDDEN_FILE.some((pattern) => pattern.test(resolved))) {
        violations.push(`${chain.join(' → ')} → ${path.relative(SRC, resolved)}`)
        continue
      }
      via.set(resolved, [...chain, path.relative(SRC, resolved)])
      queue.push(resolved)
    }
  }
  return violations
}

describe('Genjutsu browser pages', () => {
  it('keeps the clip reader off the AI Videos and Power Studio pages', () => {
    const violations = ENTRIES.flatMap(violationsFrom)
    expect(violations, violations.join('\n')).toEqual([])
  })

  it('still loads the price rules, and the clip reader stays server-only', () => {
    const form = fs.readFileSync(path.join(SRC, ENTRIES[0]), 'utf8')
    const workspace = fs.readFileSync(path.join(SRC, 'components/power-studio/PowerStudioCanvas.tsx'), 'utf8')
    const reader = fs.readFileSync(path.join(SRC, 'lib/ai/genjutsu-video.ts'), 'utf8')

    expect(form).toContain("from '@/lib/ai/genjutsu-rules'")
    expect(workspace).toContain("from '@/lib/ai/genjutsu-rules'")
    expect(reader.startsWith("import 'server-only'")).toBe(true)
    expect(staticImports(fs.readFileSync(path.join(SRC, 'lib/ai/genjutsu-rules.ts'), 'utf8')))
      // ENG-1142: the price module is plain data with no imports, so it is browser-safe.
      .toEqual(['@/lib/ai/genjutsu-restyle-styles', '@/lib/usage/prices'])
  })
})

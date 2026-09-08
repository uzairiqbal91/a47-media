/**
 * ENG-482 — the tool registry is WORKFLOW-SAFE, and nothing in its static import graph may reach a
 * Node.js module.
 *
 * ── Why this test exists ──
 * The Workflow DevKit bundles `tool-registrations.ts` for a runtime that has no Node.js modules
 * (`tool-costs.ts` calls itself "pure metadata shared by the workflow-safe registry and Node-only
 * tool executors"). Adding `import { BEAT_MAX_CHARS } from './workspace-beat'` — for a single
 * number — pulled `workspace-beat` → `brand-identity` → … → `net/safe-fetch` into that bundle, and
 * THREE consecutive deployments failed with:
 *
 *   [workflow-node-module-error] You are attempting to use "undici" which depends on Node.js
 *   modules. … also "node:dns", "node:crypto"
 *
 * ⚠ NOTHING ELSE CATCHES IT. `npm run test:run` was green, `tsc --noEmit` was clean, and the failure
 * appeared only in a Vercel build log — because the constraint belongs to the workflow bundler, not
 * to TypeScript. Without this test the next person pays the same three-deployment tax.
 *
 * The workflow reaches the Node-only executors through `await import('@/lib/agent/agent-tools')`,
 * a DYNAMIC import, precisely so their dependencies stay out of the static graph. So this walk
 * follows static edges only — a dynamic import is the sanctioned escape hatch.
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '../../..')
const ENTRY = path.resolve(__dirname, '../tool-registrations.ts')

/**
 * Bare specifiers that drag Node into a bundle, and the builtin namespace itself.
 *
 * `undici` is the one that actually broke the build; the rest are the packages this repo is most
 * likely to pull in next. A bare specifier NOT listed here is invisible to this walk, so the list is
 * deliberately wider than "what has failed so far".
 */
const FORBIDDEN = [
  /^node:/,
  /^undici$/, /^node-fetch$/, /^pg$/, /^sharp$/, /^ioredis$/, /^nodemailer$/, /^puppeteer/,
  /^fs$/, /^path$/, /^crypto$/, /^dns$/, /^net$/, /^tls$/, /^http$/, /^https$/,
  /^os$/, /^child_process$/, /^worker_threads$/, /^stream$/, /^zlib$/,
]

/** Resolve an import specifier to a file on disk, or null if it is a package / unresolvable. */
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

/**
 * Static, value-carrying imports only.
 *
 * `import type { X } from '…'` is erased before bundling, so it cannot drag anything in — counting
 * it would make this test fail on imports that are provably harmless.
 */
function staticImports(source: string): string[] {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

  const found: string[] = []
  // `[^'"]*?` and not `[\s\S]*?`: a side-effect `import 'x'` has no `from`, so a clause allowed to
  // contain quotes ran on to the NEXT statement's `from` and attributed its specifier to this line.
  const re = /(?:^|\n)\s*import\s+([^'"]*?)from\s*['"]([^'"]+)['"]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(withoutComments)) !== null) {
    const clause = m[1]
    if (/^\s*type\s/.test(clause)) continue // `import type { … } from` — erased
    found.push(m[2])
  }
  // `import 'side-effect'` carries no clause but still bundles.
  const bare = /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g
  while ((m = bare.exec(withoutComments)) !== null) found.push(m[1])

  /**
   * ⚠ RE-EXPORTS ARE STATIC VALUE EDGES TOO. `export * from './x'` and `export { y } from './x'`
   * are followed by the bundler exactly like an import, and this walk ignored them — so a
   * Node-reaching module pulled in behind a barrel re-export would pass the guard and fail the
   * Vercel build, which is the identical three-deployment failure the guard exists to prevent.
   * `export type { … } from` is erased and is skipped like its import twin.
   */
  const reExport = /(?:^|\n)\s*export\s+([^'"]*?)from\s*['"]([^'"]+)['"]/g
  while ((m = reExport.exec(withoutComments)) !== null) {
    if (/^\s*type\s/.test(m[1])) continue
    found.push(m[2])
  }
  return found
}

describe('the workflow-safe tool registry', () => {
  it('never statically reaches a Node.js module', () => {
    const seen = new Set<string>()
    const queue = [ENTRY]
    /** file -> the chain that reached it, so a failure names the edge to cut. */
    const via = new Map<string, string[]>([[ENTRY, [path.relative(SRC, ENTRY)]]])
    const violations: string[] = []

    while (queue.length) {
      const file = queue.shift()!
      if (seen.has(file)) continue
      seen.add(file)

      const source = fs.readFileSync(file, 'utf8')
      const chain = via.get(file) ?? []

      for (const specifier of staticImports(source)) {
        if (FORBIDDEN.some((re) => re.test(specifier))) {
          violations.push(`${[...chain].join('\n    → ')}\n    → imports "${specifier}"`)
          continue
        }
        const resolved = resolveSpecifier(specifier, file)
        if (!resolved || seen.has(resolved)) continue
        via.set(resolved, [...chain, path.relative(SRC, resolved)])
        queue.push(resolved)
      }
    }

    expect(
      violations,
      `tool-registrations.ts is bundled into the workflow runtime, which has NO Node.js modules.\n`
      + `Each chain below reaches one. Move the Node-only code behind a separate module that only\n`
      + `agent-tools.ts imports (see workspace-beat.ts / workspace-beat-loader.ts):\n\n`
      + violations.join('\n\n'),
    ).toEqual([])
  })

  /** The walk is only meaningful if it actually traverses; a broken resolver would pass vacuously. */
  it('actually walks the graph rather than passing on an empty set', () => {
    const source = fs.readFileSync(ENTRY, 'utf8')
    const specifiers = staticImports(source)

    expect(specifiers.length).toBeGreaterThan(3)
    expect(resolveSpecifier('./scan-trending', ENTRY)).not.toBeNull()
    // And it must see through a real edge that exists today.
    expect(resolveSpecifier('@/lib/agent/workspace-beat', ENTRY)).not.toBeNull()
  })

  /** The parser itself, since a walk that cannot see an edge reports zero violations for free. */
  it('sees imports, side-effect imports and re-exports, but not type-only ones', () => {
    const source = [
      "import { a } from './value'",
      "import type { B } from './erased'",
      "import './side-effect'",
      "export { c } from './re-exported'",
      "export * from './star-re-exported'",
      "export type { D } from './type-re-exported'",
      "// import { e } from './commented-out'",
    ].join('\n')

    expect(staticImports(source).sort()).toEqual([
      './re-exported', './side-effect', './star-re-exported', './value',
    ])
  })

  /** The exact regression: the pure beat module must not grow a Node-reaching import again. */
  it('keeps workspace-beat.ts import-free', () => {
    const beat = fs.readFileSync(path.resolve(__dirname, '../workspace-beat.ts'), 'utf8')

    expect(staticImports(beat)).toEqual([])
  })
})

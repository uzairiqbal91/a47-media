import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = process.cwd()
const SRC_ROOT = path.join(REPO_ROOT, 'src')
const PLATFORM_LEARNING_ROOT = path.join(SRC_ROOT, 'lib/platform-learning')
const IMPORT_PATTERN =
  /(?:import|export)\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

function walkTypeScriptFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const absolute = path.join(dir, entry)
    if (statSync(absolute).isDirectory()) {
      files.push(...walkTypeScriptFiles(absolute))
    } else if (/\.(?:ts|tsx)$/.test(entry)) {
      files.push(absolute)
    }
  }
  return files
}

function isProductionSource(file: string): boolean {
  return !file.includes(`${path.sep}__tests__${path.sep}`) && !/\.test\.(?:ts|tsx)$/.test(file)
}

function resolveLocalImport(importer: string, specifier: string): string | null {
  let unresolved: string
  if (specifier.startsWith('@/')) {
    unresolved = path.join(SRC_ROOT, specifier.slice(2))
  } else if (specifier.startsWith('.')) {
    unresolved = path.resolve(path.dirname(importer), specifier)
  } else {
    return null
  }

  const candidates = path.extname(unresolved)
    ? [unresolved]
    : [
        `${unresolved}.ts`,
        `${unresolved}.tsx`,
        path.join(unresolved, 'index.ts'),
        path.join(unresolved, 'index.tsx'),
      ]

  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null
}

function localDependencies(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  const dependencies = new Set<string>()
  for (const match of source.matchAll(new RegExp(IMPORT_PATTERN.source, 'g'))) {
    const resolved = resolveLocalImport(file, match[1] ?? match[2])
    if (resolved && isProductionSource(resolved)) dependencies.add(resolved)
  }
  return Array.from(dependencies)
}

function findPath<T>(
  start: T,
  dependenciesFor: (node: T) => readonly T[],
  isForbidden: (node: T) => boolean,
): T[] | null {
  const visit = (node: T, pathToNode: T[], seen: Set<T>): T[] | null => {
    if (isForbidden(node)) return [...pathToNode, node]
    if (seen.has(node)) return null
    seen.add(node)

    for (const dependency of dependenciesFor(node)) {
      const found = visit(dependency, [...pathToNode, node], seen)
      if (found) return found
    }
    return null
  }

  return visit(start, [], new Set<T>())
}

function collectReachable(start: string, dependencyCache: Map<string, string[]>): Set<string> {
  const reachable = new Set<string>()
  const pending = [start]
  while (pending.length > 0) {
    const current = pending.pop()
    if (!current || reachable.has(current)) continue
    reachable.add(current)
    const dependencies = dependencyCache.get(current) ?? localDependencies(current)
    dependencyCache.set(current, dependencies)
    pending.push(...dependencies)
  }
  return reachable
}

function relative(file: string): string {
  return path.relative(REPO_ROOT, file)
}

describe('platform learning read-path isolation', () => {
  it('detects an indirect dependency path to the forbidden module', () => {
    const graph = new Map<string, string[]>([
      ['workspace-context', ['prompt-helper']],
      ['prompt-helper', ['platform-learning']],
      ['platform-learning', []],
    ])

    expect(
      findPath(
        'workspace-context',
        (node) => graph.get(node) ?? [],
        (node) => node === 'platform-learning',
      ),
    ).toEqual(['workspace-context', 'prompt-helper', 'platform-learning'])
  })

  it('keeps platform learning unreachable from prompts, brand, guidelines, and applied rules', () => {
    const sourceFiles = walkTypeScriptFiles(SRC_ROOT).filter(isProductionSource)
    const fixedRoots = [
      path.join(SRC_ROOT, 'lib/agent/workspace-context.ts'),
      path.join(SRC_ROOT, 'lib/brand/brand-identity.ts'),
      path.join(SRC_ROOT, 'lib/learning/rule-actions.ts'),
    ]
    const discoveredRoots = sourceFiles.filter((file) => {
      const basename = path.basename(file).toLowerCase()
      return basename.includes('prompt') || file.includes(`${path.sep}editorial-guideline${path.sep}`)
    })
    const roots = Array.from(new Set([...fixedRoots, ...discoveredRoots]))

    expect(fixedRoots.every((file) => roots.includes(file) && existsSync(file))).toBe(true)

    const dependencyCache = new Map<string, string[]>()
    const importViolations: string[] = []
    const directReadViolations: string[] = []

    for (const root of roots) {
      const forbiddenPath = findPath(
        root,
        (file) => {
          const cached = dependencyCache.get(file)
          if (cached) return cached
          const dependencies = localDependencies(file)
          dependencyCache.set(file, dependencies)
          return dependencies
        },
        (file) => file === PLATFORM_LEARNING_ROOT || file.startsWith(`${PLATFORM_LEARNING_ROOT}${path.sep}`),
      )
      if (forbiddenPath) {
        importViolations.push(forbiddenPath.map(relative).join(' -> '))
      }

      for (const file of collectReachable(root, dependencyCache)) {
        if (readFileSync(file, 'utf8').includes('platform_learning_signals')) {
          directReadViolations.push(`${relative(root)} -> ${relative(file)}`)
        }
      }
    }

    expect(importViolations, 'protected read paths must not import platform learning').toEqual([])
    expect(directReadViolations, 'protected read paths must not query the platform table').toEqual([])
  })
})

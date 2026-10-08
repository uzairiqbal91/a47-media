/**
 * ENG-1073 — the client view must not pull in the team's workspace UI.
 *
 * `WorkspaceProvider` loads the whole staff workspace (chats, automations, credits), `ContentFeed` is
 * the team's feed with its edit and publish controls, and `WorkspaceConnectors` offers Disconnect and
 * WordPress. An invited client gets none of these, so no file in this folder may import them.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = __dirname
const FORBIDDEN = /from\s+['"][^'"]*\/(WorkspaceProvider|ContentFeed|WorkspaceConnectors)['"]/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && full !== __filename ? [full] : []
  })
}

describe('client view imports', () => {
  const files = sourceFiles(DIR)

  it('finds the client view files', () => {
    expect(files.length).toBeGreaterThan(5)
  })

  it.each(files.map((f) => [path.relative(DIR, f), f]))('%s imports no team workspace UI', (_name, file) => {
    const source = readFileSync(file, 'utf8')
    const imports = source.split('\n').filter((line) => FORBIDDEN.test(line) || /import\(['"][^'"]*(WorkspaceProvider|ContentFeed|WorkspaceConnectors)['"]\)/.test(line))
    expect(imports).toEqual([])
  })
})

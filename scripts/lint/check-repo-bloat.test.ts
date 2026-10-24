import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, closeSync, ftruncateSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { auditTrackedFiles, auditServerTraces } from './check-repo-bloat.mjs'

const roots: string[] = []
const limit = 5 * 1024 * 1024
function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'a47-bloat-guard-'))
  roots.push(root)
  execFileSync('git', ['init', '--quiet', root])
  return root
}
function add(root: string, name: string, bytes = 10) {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  const fd = openSync(path, 'w')
  ftruncateSync(fd, bytes)
  closeSync(fd)
  execFileSync('git', ['add', '--force', '--', name], { cwd: root })
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

describe('tracked bloat guard', () => {
  it('ignores untracked local output and accepts normal source/assets', () => {
    const root = makeRoot()
    add(root, 'src/build/helper.ts')
    add(root, 'public/example.webp', limit)
    mkdirSync(join(root, '.next'), { recursive: true })
    writeFileSync(join(root, '.next', 'cache'), 'local only')
    expect(auditTrackedFiles(root)).toEqual([])
  })
  it.each(['.next/cache.bin', 'apps/studio/node_modules/pkg/index.js', 'build/result.js', 'coverage/report.json'])('rejects tracked generated output: %s', (name) => {
    const root = makeRoot()
    add(root, name)
    expect(auditTrackedFiles(root).join('\n')).toContain(`${name}: generated output`)
  })
  it('checks staged Git blob bytes rather than modified local bytes', () => {
    const root = makeRoot()
    add(root, 'public/new clip.mp4', limit + 1)
    writeFileSync(join(root, 'public/new clip.mp4'), 'now tiny but not staged')
    expect(auditTrackedFiles(root).join('\n')).toContain('public/new clip.mp4:')
    expect(auditTrackedFiles(root).join('\n')).toContain('5 MiB')
  })
  it('accepts a bounded exception with an owner and reason, but rejects growth', () => {
    const root = makeRoot()
    add(root, 'public/demo.mp4', limit + 1)
    const exceptions = { 'public/demo.mp4': { owner: 'Marketing', reason: 'Existing product explainer', maxBytes: limit + 1 } }
    expect(auditTrackedFiles(root, exceptions)).toEqual([])
    add(root, 'public/demo.mp4', limit + 2)
    expect(auditTrackedFiles(root, exceptions).join('\n')).toContain('exceeds exception')
  })
  it('rejects exceptions without an owner or rationale', () => {
    const root = makeRoot()
    add(root, 'public/demo.mp4', limit + 1)
    expect(auditTrackedFiles(root, { 'public/demo.mp4': { maxBytes: limit + 1 } }).join('\n')).toContain('owner, reason')
  })
})

const routes = ['api/internal/agent-effects', 'api/content-feed/[id]/render-carousel', '.well-known/workflow/v1/step']
function traces(root: string, files: string[]) {
  for (const route of routes) {
    const file = join(root, '.next/server/app', route, 'route.js.nft.json')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ files: files.map(path => relative(dirname(file), join(root, path))) }))
  }
}
describe('production trace bloat guard', () => {
  it('accepts the required runtime and rejects unrelated repo docs', () => {
    const root = makeRoot()
    const required = ['node_modules/worker/index.js', 'node_modules/ffmpeg-static/ffmpeg']
    traces(root, required)
    expect(auditServerTraces(root, required)).toEqual([])
    traces(root, [...required, 'docs/engineering/overview.md'])
    expect(auditServerTraces(root, required).join('\n')).toContain('unrelated repository file')
  })
  it('fails when the OCR/FFmpeg closure is missing from any required route', () => {
    const root = makeRoot()
    const required = ['node_modules/worker/index.js', 'node_modules/ffmpeg-static/ffmpeg']
    traces(root, [required[0]])
    expect(auditServerTraces(root, required)).toHaveLength(3)
    expect(auditServerTraces(root, required).join('\n')).toContain('missing runtime file: node_modules/ffmpeg-static/ffmpeg')
  })
  it('fails clearly when no production build exists', () => {
    const root = makeRoot()
    expect(auditServerTraces(root, []).join('\n')).toContain('production trace is missing')
  })
  it('fails when the logo route lost a file its storage client loads (ENG-1520)', () => {
    const root = makeRoot()
    traces(root, [])
    const logo = join(root, '.next/server/app/api/internal/showcase-logo/route.js.nft.json')
    mkdirSync(dirname(logo), { recursive: true })
    const write = (files: string[]) => writeFileSync(logo, JSON.stringify({ files: files.map(path => relative(dirname(logo), join(root, path))) }))
    const loads = { 'api/internal/showcase-logo': ['node_modules/debug/src/index.js'] }
    write(['node_modules/debug/package.json'])
    expect(auditServerTraces(root, [], loads)).toEqual(['api/internal/showcase-logo: missing file it loads: node_modules/debug/src/index.js'])
    write(['node_modules/debug/package.json', 'node_modules/debug/src/index.js'])
    expect(auditServerTraces(root, [], loads)).toEqual([])
  })
})

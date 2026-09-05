/**
 * ENG-535 — the two `next.config.js` entries that decide whether the composed reel exists in
 * production at all.
 *
 * Neither is provable by `tsc` or by any behavioural test: bundling `ffmpeg-static` rewrites its
 * `__dirname` and the resolved binary path points at a file that was never copied, and an external
 * package is excluded from the automatic dependency trace, so the ~78MB binary has to be named for
 * every function that shells out to it. Both failures appear first on Vercel, at a client's slot
 * time. This asserts the WHOLE branch of the config file (never `toContain('ffmpeg')`, which a
 * comment mentioning ffmpeg would satisfy), with the needles imported from production code.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const configSource = readFileSync(join(process.cwd(), 'next.config.js'), 'utf8')

describe('next.config.js — the clip compositor\'s deployment contract', () => {
  it('lists ffmpeg-static in serverExternalPackages', () => {
    const block = /serverExternalPackages:\s*\[([\s\S]*?)\]/.exec(configSource)
    expect(block).not.toBeNull()
    expect(block![1]).toMatch(/(['"])ffmpeg-static\1/)
  })

  it('traces the ffmpeg BINARY, not just the package, into the routes that call it', () => {
    const block = /outputFileTracingIncludes:\s*\{([\s\S]*?)\n\s{2}\}/.exec(configSource)
    expect(block).not.toBeNull()
    // The binary itself — `node_modules/ffmpeg-static` alone would ship the 48KB shim and no ffmpeg.
    expect(block![1]).toMatch(/node_modules\/ffmpeg-static\/ffmpeg/)
    expect(block![1]).toMatch(/\/api\/cron\/editorial-sweep\/route/)
  })

  it('keeps ffmpeg-static pinned to an exact version', () => {
    // A caret range would let a postinstall pull a different ffmpeg build into the lambda between
    // two deploys of identical source.
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies['ffmpeg-static']).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('the clip-reel library stays out of the workflow bundle', () => {
  it('is not reachable from the agent tool registry', () => {
    // `tool-registrations.ts` and its whole static import graph are bundled for a runtime with no
    // Node. This library imports sharp, ffmpeg-static, child_process and fs — one import from the
    // registry breaks the deploy, and only `npm run build` would say so.
    const registry = readFileSync(join(process.cwd(), 'src/lib/agent/tool-registrations.ts'), 'utf8')
    // Prove the file was actually read and does contain imports before asserting one is absent —
    // a moved file or an empty read would otherwise make this pass forever.
    expect(registry.match(/^import .+ from '.+'$/gm)?.length ?? 0).toBeGreaterThan(0)
    expect(registry).not.toMatch(/from\s+['"][^'"]*clip-reel/)
  })
})

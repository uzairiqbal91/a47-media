// @vitest-environment node
/**
 * ENG-535 — the two `next.config.js` entries that decide whether the composed reel exists in
 * production at all.
 *
 * Neither is provable by `tsc` or by any behavioural test: bundling `ffmpeg-static` rewrites its
 * `__dirname` so the resolved binary path points at a file that was never copied, and an external
 * package is excluded from the automatic dependency trace. Both failures appear first on Vercel, at
 * a client's slot time.
 *
 * Asserted on the BUILT config object, the way `__tests__/config/next-config.test.ts` does — not on
 * a regex over the source text, which a comment mentioning ffmpeg would satisfy.
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

type BuiltConfig = {
  serverExternalPackages?: string[]
  outputFileTracingIncludes?: Record<string, string[]>
  outputFileTracingExcludes?: Record<string, string[]>
}

async function buildConfig(): Promise<BuiltConfig> {
  const factory = require('../../../../next.config.js') as (
    phase: string,
    context: { defaultConfig: Record<string, unknown> },
  ) => Promise<BuiltConfig>
  return factory('phase-production-build', { defaultConfig: {} })
}

const BINARY = './node_modules/ffmpeg-static/ffmpeg'

describe('next.config.js — the clip compositor\'s deployment contract', () => {
  it('keeps ffmpeg-static out of the server bundle', async () => {
    // Bundling it rewrites `__dirname` into `.next/`, where the 78MB binary is not.
    const config = await buildConfig()
    expect(config.serverExternalPackages).toContain('ffmpeg-static')
  })

  it('traces the ffmpeg BINARY into every API route, by glob', async () => {
    // A named-route key is a key someone has to remember to add. The two this replaced were both
    // phantoms — the routes did not exist — so nothing was ever traced by them.
    const config = await buildConfig()
    const includes = config.outputFileTracingIncludes ?? {}
    expect(Object.keys(includes)).toContain('/api/**')
    // The BINARY, not the package: `node_modules/ffmpeg-static` alone ships the 48KB shim.
    expect(includes['/api/**']).toContain(BINARY)
  })

  it('traces the binary into the WORKFLOW step route, where the agent tool actually runs', async () => {
    // ENG-565. The durable agent executes its tools inside `/.well-known/workflow/v1/step`, which
    // `/api/**` does NOT match. Without this key `watch_video` shrinks nothing in production: the
    // shim resolves a path to a binary that was never deployed, and every video over the shrink
    // threshold fails after the operator has already been charged. Nothing else catches a missing
    // tracing key — not tsc, not the suite, and the failure only appears once deployed.
    const config = await buildConfig()
    const includes = config.outputFileTracingIncludes ?? {}
    expect(Object.keys(includes)).toContain('/.well-known/workflow/**')
    expect(includes['/.well-known/workflow/**']).toContain(BINARY)
  })

  it('excludes the binary from everything else, as a wildcard include requires', async () => {
    const config = await buildConfig()
    expect(config.outputFileTracingExcludes?.['*']).toContain(BINARY)
  })

  it('pins ffmpeg-static to an exact version', () => {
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
    // Prove the file was read and does contain imports before asserting one is absent — a moved
    // file or an empty read would otherwise make this pass forever.
    expect(registry.match(/^import .+ from '.+'$/gm)?.length ?? 0).toBeGreaterThan(0)
    expect(registry).not.toMatch(/from\s+['"][^'"]*clip-reel/)
  })
})

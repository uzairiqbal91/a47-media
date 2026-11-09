import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { NextConfig } from 'next'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const buildConfig = require('../../next.config.js') as (phase: string, context: { defaultConfig: Record<string, unknown> }) => Promise<NextConfig>

describe('Next.js server package configuration', () => {
  it('redirects the legacy Help Center to public docs before protected routes render', async () => {
    const config = await buildConfig('phase-production-server', { defaultConfig: {} })
    expect(await config.redirects!()).toContainEqual({
      source: '/dashboard/help',
      destination: 'https://docs.a47media.com/',
      permanent: true,
    })
  })

  it('keeps the Vercel OIDC runtime out of the Webpack server bundle', async () => {
    const config = await buildConfig('phase-production-server', {
      defaultConfig: {},
    })

    expect(config.serverExternalPackages).toContain('@vercel/oidc')
  })

  it('allows BytePlus connections and playback through the existing wildcard', async () => {
    const config = await buildConfig('phase-production-server', { defaultConfig: {} })
    const headers = await config.headers!()
    const csp = headers.flatMap(rule => rule.headers).find(header => header.key === 'Content-Security-Policy')!.value
    for (const directive of ['connect-src', 'media-src']) {
      const sources = csp.split(';').map(value => value.trim()).find(value => value.startsWith(`${directive} `))!.split(/\s+/)
      expect(sources).toContain('https://*.bytepluses.com')
      expect(sources).not.toContain('*')
      expect(sources).not.toContain('https:')
    }
  })

  it('packages the ffmpeg binary for API routes and durable workflow steps', async () => {
    const config = await buildConfig('phase-production-server', { defaultConfig: {} })
    expect(config.serverExternalPackages).toContain('ffmpeg-static')
    expect(config.outputFileTracingIncludes?.['/api/**']).toContain('./node_modules/ffmpeg-static/ffmpeg')
    expect(config.outputFileTracingIncludes?.['/.well-known/workflow/**']).toContain('./node_modules/ffmpeg-static/ffmpeg')
    expect(config.outputFileTracingExcludes?.['*']).toContain('./node_modules/ffmpeg-static/ffmpeg')
    expect(config.serverExternalPackages).toContain('showcase-ffmpeg')
    expect(config.outputFileTracingIncludes?.['/api/internal/showcase-logo']).toEqual(['./node_modules/showcase-ffmpeg/ffmpeg'])
    expect(config.outputFileTracingIncludes?.['/api/internal/ad-captions']).toEqual([
      './node_modules/showcase-ffmpeg/ffmpeg',
      './public/fonts/catalog-static/inter-700.ttf',
    ])
    expect(config.outputFileTracingExcludes?.['*']).not.toContain('./node_modules/showcase-ffmpeg/ffmpeg')
    const captionExcludes = config.outputFileTracingExcludes?.['/api/internal/ad-captions'] ?? []
    expect(captionExcludes.join(' ')).not.toContain('ttf')
    expect(captionExcludes).not.toContain('./node_modules/showcase-ffmpeg/ffmpeg')
    expect(captionExcludes).toContain('./node_modules/ffmpeg-static/ffmpeg')
    expect(captionExcludes).toContain('**/ffmpeg-static/**')
    expect(captionExcludes).toContain('**/ffmpeg-static-*')
  })

  /**
   * ENG-1520. Turbopack matches an exclude anywhere in a traced path, so `./src/**` behaves like
   * `**\/src/**` and stripped `node_modules/debug/src/index.js` from the logo route (every request
   * then failed with a 500). Model that here: no logo-route exclude may match package runtime code.
   */
  it('never lets a logo-route exclude remove package runtime code', async () => {
    const config = await buildConfig('phase-production-server', { defaultConfig: {} })
    const picomatch = require('next/dist/compiled/picomatch') as (glob: string[], options: { dot: boolean }) => (path: string) => boolean
    const excludes = config.outputFileTracingExcludes?.['/api/internal/showcase-logo'] ?? []
    const matchesAnywhere = picomatch(excludes.map(glob => `**/${glob.replace(/^\.\//, '')}`), { dot: true })

    for (const runtime of [
      'node_modules/debug/src/index.js',
      'node_modules/debug/src/node.js',
      'node_modules/pkg/public/index.cjs',
      'node_modules/pkg/scripts/run.mjs',
      'node_modules/pkg/docs/data.json',
      'node_modules/pkg/dev_resources/addon.node',
      'node_modules/pkg/src/codec.wasm',
    ]) {
      expect(matchesAnywhere(runtime), runtime).toBe(false)
    }
    for (const repoFile of ['public/videos/hero.mp4', 'src/lib/dashboard/showcase-recreation.ts', 'scripts/audio-lab.ts', 'docs/README.md', 'CONCEPTS.md']) {
      expect(matchesAnywhere(repoFile), repoFile).toBe(true)
    }
  })

  it('keeps the Seed Audio credential out of routes, client entry points, and exposed config', async () => {
    const config = await buildConfig('phase-production-server', { defaultConfig: {} })
    expect(JSON.stringify(config.env)).not.toContain('BYTEPLUS_SEED_AUDIO_API_KEY')
    const sourceRoot = resolve(__dirname, '../../src')
    const files = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' }).filter(file => /\.[cm]?[jt]sx?$/.test(file) && !file.includes('__tests__/'))
    for (const file of files) {
      const source = readFileSync(resolve(sourceRoot, file), 'utf8')
      if (/(^|\/)route\.[jt]sx?$/.test(file) || /^\s*['"]use client['"]/m.test(source)) {
        expect(source, file).not.toContain('BYTEPLUS_SEED_AUDIO_API_KEY')
      }
    }
  })
})

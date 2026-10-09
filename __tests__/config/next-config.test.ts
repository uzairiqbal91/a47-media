import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { NextConfig } from 'next'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const buildConfig = require('../../next.config.js') as (phase: string, context: { defaultConfig: Record<string, unknown> }) => Promise<NextConfig>

describe('Next.js server package configuration', () => {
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
    expect(config.outputFileTracingExcludes?.['*']).not.toContain('./node_modules/showcase-ffmpeg/ffmpeg')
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

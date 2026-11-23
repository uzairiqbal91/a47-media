import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KNOWN_ROUTES, OPEN_SECTIONS, PUBLIC_ENTRIES, isMissingPath } from '../known-paths'

const ROOT = join(__dirname, '../../../..')
const APP = join(ROOT, 'src/app')

// Metadata files whose URL has no extension of its own. favicon.ico, icon.png and the like pass as files.
const METADATA_ROUTES: Record<string, string> = {
  'manifest.ts': 'manifest.webmanifest',
  'robots.ts': 'robots.txt',
  'sitemap.ts': 'sitemap.xml',
  'opengraph-image.tsx': 'opengraph-image',
}

/** Every page and route URL in src/app, route groups flattened. */
function appRoutes(dir: string, prefix = ''): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name.startsWith('_')) continue // private folders and __tests__
      out.push(...appRoutes(full, name.startsWith('(') && name.endsWith(')') ? prefix : `${prefix}/${name}`))
    } else if (/^(page|route)\.(tsx?|jsx?|mdx?)$/.test(name)) {
      out.push(prefix || '/')
    } else if (METADATA_ROUTES[name]) {
      out.push(`${prefix}/${METADATA_ROUTES[name]}`)
    }
  }
  return out
}

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? filesIn(full) : [relative(join(ROOT, 'public'), full)]
  })
}

const routes = [...new Set(appRoutes(APP))]
const firstSegment = (route: string) => route.split('/')[1] ?? ''

describe('KNOWN_ROUTES (ENG-2298)', () => {
  it('lists exactly the routes in src/app outside the open sections', () => {
    const closed = routes.filter((route) => !OPEN_SECTIONS.has(firstSegment(route))).sort()
    expect([...KNOWN_ROUTES].sort(), 'update src/lib/agent-ready/known-paths.ts').toEqual(closed)
  })

  it('keeps every route with an id or catch-all inside an open section', () => {
    const dynamic = routes.filter((route) => route.includes('['))
    expect(dynamic.length).toBeGreaterThan(0)
    for (const route of dynamic) expect(OPEN_SECTIONS.has(firstSegment(route)), route).toBe(true)
  })

  it('every open section is a real section', () => {
    for (const section of OPEN_SECTIONS) expect(routes.some((route) => firstSegment(route) === section), section).toBe(true)
  })

  it('PUBLIC_ENTRIES lists public/ and the icon files in src/app exactly', () => {
    const icons = readdirSync(APP).filter((name) => /^(favicon\.ico|icon\.\w+|apple-icon\.\w+)$/.test(name))
    const expected = [...readdirSync(join(ROOT, 'public')).filter((name) => !name.startsWith('.')), ...icons].sort()
    expect([...PUBLIC_ENTRIES].sort(), 'update PUBLIC_ENTRIES in src/lib/agent-ready/known-paths.ts').toEqual(expected)
  })

  it('every file in public/ has an extension, so file paths are never called missing', () => {
    expect(filesIn(join(ROOT, 'public')).filter((file) => !/\.[A-Za-z0-9]+$/.test(file))).toEqual([])
  })
})

describe('isMissingPath', () => {
  it('flags paths no route can answer, at any depth', () => {
    for (const path of [
      '/__ora-404-probe-buzagkjb',
      '/some-path-that-does-not-exist',
      '/about-us/x',
      '/pricing/old-plans',
      '/developers/api',
      '/landing',
      '/auth/nope',
      '/iconography',
      '/%E0%A4%A',
      '/about-us/x.html',
      '/wp-login.php',
      '/developers/v1.2',
      '/auth%2Flogin',
    ]) {
      expect(isMissingPath(path), path).toBe(true)
    }
  })

  it('never flags real routes, open sections, files or framework paths', () => {
    for (const path of [
      '/',
      '/pricing',
      '/about-us/',
      '/auth/login',
      '/oauth/mcp/authorize',
      '/dashboard/anything',
      '/api/mcp',
      '/w/123/today',
      '/e/some-slug',
      '/mission-control/demo',
      '/.well-known/oauth-protected-resource',
      '/llms.txt',
      '/robots.txt',
      '/mcp/launch-film.mp4',
      '/a47-logo.png',
      '/_next/data/x',
      '/_vercel/insights/script.js',
      '/__nextjs_original-stack-frame',
      '/opengraph-image-abc123',
      '/icon-x1y2.png',
      '/favicon.ico',
      '/pricing/reel.mp4',
      '/pricing/v1.2', // public/pricing exists, so this may be a file
      '/about-us/opengraph-image-abc123',
    ]) {
      expect(isMissingPath(path), path).toBe(false)
    }
  })
})

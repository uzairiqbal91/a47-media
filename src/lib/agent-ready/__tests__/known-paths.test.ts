import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KNOWN_TOP_LEVEL_SEGMENTS, isUnknownTopLevelPath } from '../known-paths'

const ROOT = join(__dirname, '../../../..')
const APP = join(ROOT, 'src/app')

// Metadata files at the app root and the URL each one serves.
const METADATA_ROUTES: Record<string, string> = {
  'favicon.ico': 'favicon.ico',
  'icon.png': 'icon.png',
  'apple-icon.png': 'apple-icon.png',
  'manifest.ts': 'manifest.webmanifest',
  'robots.ts': 'robots.txt',
  'sitemap.ts': 'sitemap.xml',
  'opengraph-image.tsx': 'opengraph-image',
}

/** First URL segments the app serves: folders (route groups flattened) and metadata files. */
function appSegments(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name.startsWith('(') && name.endsWith(')')) out.push(...appSegments(full))
      else if (!name.startsWith('_')) out.push(name)
    } else if (METADATA_ROUTES[name]) {
      out.push(METADATA_ROUTES[name])
    }
  }
  return out
}

describe('KNOWN_TOP_LEVEL_SEGMENTS (ENG-2298)', () => {
  it('lists every top-level route in src/app, so a real page never gets a Markdown 404', () => {
    const missing = appSegments(APP).filter((segment) => !KNOWN_TOP_LEVEL_SEGMENTS.has(segment))
    expect(missing, 'add these to src/lib/agent-ready/known-paths.ts').toEqual([])
  })

  it('lists every file and folder in public/', () => {
    const missing = readdirSync(join(ROOT, 'public')).filter((name) => !name.startsWith('.') && !KNOWN_TOP_LEVEL_SEGMENTS.has(name))
    expect(missing, 'add these to src/lib/agent-ready/known-paths.ts').toEqual([])
  })

  it('has no dynamic top-level route, which would make every path real', () => {
    expect(appSegments(APP).filter((segment) => segment.startsWith('['))).toEqual([])
  })
})

describe('isUnknownTopLevelPath', () => {
  it('flags a path whose first segment is no route', () => {
    expect(isUnknownTopLevelPath('/__ora-404-probe-buzagkjb')).toBe(true) // the readiness scan's own probe
    expect(isUnknownTopLevelPath('/ora-404-probe-buzagkjb')).toBe(true)
    expect(isUnknownTopLevelPath('/some-path-that-does-not-exist')).toBe(true)
    expect(isUnknownTopLevelPath('/%E0%A4%A')).toBe(true)
    expect(isUnknownTopLevelPath('/iconography')).toBe(true)
    expect(isUnknownTopLevelPath('/opengraph-image-old/page')).toBe(false) // hashed image form
    expect(isUnknownTopLevelPath('/opengraph-images-gallery')).toBe(true)
  })

  it('never flags real routes, the root or framework paths', () => {
    for (const path of ['/', '/pricing', '/about-us/', '/dashboard/x', '/api/mcp', '/w/123', '/llms.txt', '/_next/data/x', '/_vercel/insights/script.js', '/__nextjs_original-stack-frame', '/opengraph-image-abc123', '/icon-x1y2.png', '/apple-icon.png']) {
      expect(isUnknownTopLevelPath(path), path).toBe(false)
    }
  })
})

/**
 * Two crawl rules that broke quietly on production (Search Console, 5 Nov 2026):
 * - `/auth/login` stayed indexed because robots.txt blocked `/auth`, so Google never read the noindex
 *   the auth layout sets. The disallow list must leave `/auth` crawlable.
 * - `/ads` shipped with no `og:image`: a page that sets its own `openGraph` drops the file-convention
 *   image unless it lists `SITE_OG_IMAGE` (ENG-1461). Every public site page that sets `openGraph` must.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import robots from '../robots'

function sitePages(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) sitePages(p, out)
    else if (name === 'page.tsx') out.push(p)
  }
  return out
}

describe('robots.txt', () => {
  const rules = ([] as NonNullable<typeof robots extends () => infer R ? R : never>['rules'][]).concat(robots().rules)
  const disallow = rules.flatMap((r) => (Array.isArray(r.disallow) ? r.disallow : r.disallow ? [r.disallow] : []))

  it('keeps the private surfaces out of the crawl', () => {
    expect(disallow).toEqual(expect.arrayContaining(['/dashboard', '/api', '/mission-control', '/w/', '/internal']))
  })

  it('leaves /auth crawlable so its noindex is read', () => {
    expect(disallow.some((d) => d.startsWith('/auth'))).toBe(false)
    const layout = readFileSync(join(__dirname, '../auth/layout.tsx'), 'utf8')
    expect(layout).toMatch(/robots:\s*\{\s*index:\s*false/)
  })
})

describe('public site pages that set openGraph', () => {
  const pages = sitePages(join(__dirname, '../(site)')).filter((p) => readFileSync(p, 'utf8').includes('openGraph:'))

  it('finds the pages', () => {
    expect(pages.length).toBeGreaterThan(0)
  })

  it.each(pages.map((p) => [p.split('/(site)/')[1], p]))('%s lists SITE_OG_IMAGE', (_label, path) => {
    expect(readFileSync(path, 'utf8')).toContain('SITE_OG_IMAGE')
  })
})

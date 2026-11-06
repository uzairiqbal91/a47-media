import type { MetadataRoute } from 'next'

// `/auth` is not disallowed on purpose: its pages carry noindex (src/app/auth/layout.tsx), and Google
// only reads that tag when it may crawl the page. Blocking the crawl kept /auth/login indexed.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: ['/dashboard', '/api', '/mission-control', '/w/', '/internal'] },
    ],
    sitemap: 'https://a47media.com/sitemap.xml',
  }
}

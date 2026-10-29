import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: ['/dashboard', '/auth', '/api', '/mission-control', '/w/', '/internal'] },
    ],
    sitemap: 'https://a47media.com/sitemap.xml',
  }
}

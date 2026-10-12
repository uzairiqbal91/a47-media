import type { MetadataRoute } from 'next'

const SITE = 'https://a47media.com'

// ENG-1186: the landing plus About us, Contact, Privacy and Terms. The old B2B pages redirect
// to / (next.config.js) and stay out of the sitemap.
const ROUTES = ['', '/about-us', '/contact', '/privacy-policy', '/terms-of-service'] as const

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date()
  return ROUTES.map((path) => ({
    url: `${SITE}${path || '/'}`,
    lastModified,
    changeFrequency: path === '' ? 'weekly' : 'monthly',
    priority: path === '' ? 1.0 : 0.6,
  }))
}

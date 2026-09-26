import type { MetadataRoute } from 'next'

const SITE = 'https://a47media.com'

const ROUTES = [
  '',
  '/for-business',
  '/how-it-works',
  '/how-it-works/verify',
  '/how-it-works/editorial',
  '/solutions/news-publishing',
  '/solutions/ott-streaming',
  '/solutions/financial-trade',
  '/customers',
  '/company',
  '/investors',
  '/contact',
  '/privacy-policy',
  '/terms-of-service',
] as const

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date()
  return ROUTES.map((path) => ({
    url: `${SITE}${path || '/'}`,
    lastModified,
    changeFrequency: path === '' ? 'weekly' : 'monthly',
    priority: path === '' ? 1.0 : path.startsWith('/solutions') || path === '/customers' ? 0.8 : 0.6,
  }))
}

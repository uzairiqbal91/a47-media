import type { MetadataRoute } from 'next'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'

const SITE = 'https://a47media.com'

// ENG-1186: the landing plus About us, Contact, Privacy and Terms. The old B2B pages redirect
// to / (next.config.js) and stay out of the sitemap. /showcase is the portfolio (ENG-1783). /pricing is in while it is switched on (ENG-1301, on by default). /ads is the ad-testing studio (ENG-1811). /mcp is A47 inside Claude and ChatGPT (ENG-2143). /developers is the A47 Media API and MCP for developers (ENG-2298, ENG-2304).
const ROUTES = ['', '/about-us', '/showcase', '/contact', '/ads', '/mcp', '/developers', '/privacy-policy', '/terms-of-service'] as const

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date()
  const routes: string[] = [...ROUTES, ...(isPricingPageEnabled() ? ['/pricing'] : [])]
  return routes.map((path) => ({
    url: `${SITE}${path || '/'}`,
    lastModified,
    changeFrequency: path === '' ? 'weekly' : 'monthly',
    priority: path === '' ? 1.0 : 0.6,
  }))
}

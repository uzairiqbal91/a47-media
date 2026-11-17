import type { Metadata } from 'next'
import { META } from '@/components/mcp-landing/mcp-content'
import { McpLanding } from '@/components/mcp-landing/McpLanding'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import { SITE_OG_IMAGE } from '@/lib/seo/site'

// /mcp (ENG-2143): A47 inside Claude and ChatGPT, for marketing teams and agencies. Linked from the
// homepage banner and the footers, not the header.

// The film's still is the share card; the site card follows it (ENG-1461: every page that sets openGraph keeps SITE_OG_IMAGE).
const OG_IMAGE = { url: '/mcp/launch-film-poster.jpg', width: 1280, height: 720, alt: 'A47 inside Claude: one chat makes a whole campaign.' }

export const metadata: Metadata = {
  title: { absolute: META.title },
  description: META.description,
  alternates: { canonical: '/mcp' },
  openGraph: { title: META.title, description: META.description, url: '/mcp', type: 'website', images: [OG_IMAGE, SITE_OG_IMAGE] },
  twitter: { card: 'summary_large_image', title: META.title, description: META.description, images: [OG_IMAGE.url] },
}

export default function McpPage() {
  return <McpLanding showPricing={isPricingPageEnabled()} />
}

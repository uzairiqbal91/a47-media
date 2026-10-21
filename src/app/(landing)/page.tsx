import type { Metadata } from 'next'
import { Landing } from '@/components/landing/Landing'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import { ORGANIZATION, SITE_DESCRIPTION, SITE_OG_IMAGE, SITE_TITLE, SITE_URL, jsonLdHtml } from '@/lib/seo/site'

const title = SITE_TITLE
const description = SITE_DESCRIPTION

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { absolute: title },
  description,
  alternates: { canonical: '/' },
  openGraph: { title, description, url: '/', type: 'website', locale: 'en_US', siteName: 'A47 Media', images: [SITE_OG_IMAGE] },
  twitter: { card: 'summary_large_image', title, description, images: [SITE_OG_IMAGE.url] },
}

// Organization + WebSite on the homepage, so a search for "A47" can resolve to this company
// (name, logo, profiles) and Google can show the site name. About us carries the fuller Organization.
const JSON_LD = jsonLdHtml([
  { ...ORGANIZATION, description },
  { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, name: 'A47 Media', alternateName: 'A47', url: SITE_URL, publisher: { '@id': ORGANIZATION['@id'] } },
])

export default function HomePage() {
  return (
    <>
      {/* JSON_LD is built from constants in src/lib/seo/site.ts, never from user input. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON_LD }} />
      <Landing showPricing={isPricingPageEnabled()} />
    </>
  )
}

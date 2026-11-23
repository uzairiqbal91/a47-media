import type { Metadata } from 'next'
import { Landing } from '@/components/landing/Landing'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import { ORGANIZATION, SITE_DESCRIPTION, SITE_OG_IMAGE, SITE_TITLE, SITE_URL, STUDIO_APPLICATION, jsonLdEntityHtml } from '@/lib/seo/site'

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

// Organization, WebSite and the A47 Studio app on the homepage, so a search for "A47" can resolve to this
// company (name, logo, profiles), Google can show the site name, and agents can read what the product is.
// About us carries the fuller Organization. ENG-2298: one top-level object per entity (see jsonLdEntityHtml).
const JSON_LD = [
  { ...ORGANIZATION, description },
  { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, name: 'A47 Media', alternateName: 'A47', description, url: SITE_URL, publisher: { '@id': ORGANIZATION['@id'] } },
  STUDIO_APPLICATION,
].map(jsonLdEntityHtml)

export default function HomePage() {
  return (
    <>
      {/* JSON_LD is built from constants in src/lib/seo/site.ts, never from user input. */}
      {JSON_LD.map((html, index) => (
        <script key={index} type="application/ld+json" dangerouslySetInnerHTML={{ __html: html }} />
      ))}
      <Landing showPricing={isPricingPageEnabled()} />
    </>
  )
}

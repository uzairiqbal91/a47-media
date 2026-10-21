// One home for what search engines and share previews read about a47media.com: the site title and
// description (Fish, 21 Oct), the default share card, and the Organization that structured data
// points at. Pages import from here so the homepage, About us and the app fallback never drift apart.

export const SITE_URL = 'https://a47media.com'

export const SITE_TITLE = 'A47 Media | AI-Powered Content Creation'
export const SITE_DESCRIPTION =
  'A47 Media is an AI content company. Hire our done-for-you content team, or make AI video, images and voice yourself in A47 Studio. Free to start.'

// Served by src/app/opengraph-image.tsx. Pages that set their own `openGraph` replace the parent's
// object, file-convention image included, so each one lists this image explicitly.
export const SITE_OG_IMAGE = {
  url: '/opengraph-image',
  width: 1200,
  height: 630,
  alt: 'A47 Media: AI-powered content creation, done for you or made by you',
}

export const ORGANIZATION_ID = `${SITE_URL}/#organization`

// "A47" on its own is a shared name (6.8k impressions in 3 months at 1% CTR, Search Console
// 18 Jul–18 Oct). alternateName + sameAs tell Google which A47 this site is.
export const ORGANIZATION = {
  '@type': 'Organization',
  '@id': ORGANIZATION_ID,
  name: 'A47 Media',
  alternateName: ['A47', 'A47 AI Media'],
  url: SITE_URL,
  logo: `${SITE_URL}/marketing/logos/header-logo.svg`,
  // LinkedIn = the footer's page (Fish, 21 Oct), not the old a47-news-network page.
  sameAs: [
    'https://www.linkedin.com/company/a47media/',
    'https://www.instagram.com/a47_media',
    'https://www.instagram.com/a47news.ai/',
    'https://x.com/a47news_ai',
  ],
} as const

/** Serialises a JSON-LD graph for a <script type="application/ld+json">; escapes `<` so no value can close the tag. */
export function jsonLdHtml(graph: object[]): string {
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')
}

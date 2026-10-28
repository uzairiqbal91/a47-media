import type { Metadata } from 'next'
import { Fraunces } from 'next/font/google'
import { SiteHeader } from '@/components/site/SiteHeader'
import { SiteFooter } from '@/components/site/SiteFooter'
import '@/components/site/site.css'
import { SITE_DESCRIPTION, SITE_OG_IMAGE, SITE_URL } from '@/lib/seo/site'

// Same Fraunces setup as the (landing) group, so headings match the homepage.
const fraunces = Fraunces({
  subsets: ['latin'],
  axes: ['opsz'],
  display: 'swap',
  variable: '--font-fraunces',
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: 'A47 Media', template: '%s | A47 Media' },
  description: SITE_DESCRIPTION,
  openGraph: { type: 'website', locale: 'en_US', siteName: 'A47 Media', images: [SITE_OG_IMAGE] },
  twitter: { card: 'summary_large_image', images: [SITE_OG_IMAGE.url] },
}

// About us (ENG-1300), Contact, Privacy and Terms in the landing's look (ENG-1186). About us
// lays the same header over its dark hero (src/components/about/about.css).
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    // `theme-site` (D2) on a wrapper, so site.css's own variables on .site-r5 still win inside it.
    <div className={`${fraunces.variable} theme-site`}>
      <div className="site-r5">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:z-[100] focus:m-2 focus:inline-block focus:self-start focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <SiteHeader />
        <main id="main-content">{children}</main>
        <SiteFooter />
      </div>
    </div>
  )
}

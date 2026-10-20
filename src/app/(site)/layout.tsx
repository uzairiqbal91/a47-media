import type { Metadata } from 'next'
import { Fraunces } from 'next/font/google'
import { SiteHeader } from '@/components/site/SiteHeader'
import { SiteFooter } from '@/components/site/SiteFooter'
import '@/components/site/site.css'

// Same Fraunces setup as the (landing) group, so headings match the homepage.
const fraunces = Fraunces({
  subsets: ['latin'],
  axes: ['opsz'],
  display: 'swap',
  variable: '--font-fraunces',
})

const description =
  'Make AI video, images and voice from one sentence. Start from a real example and its recipe, change a few words and create.'

export const metadata: Metadata = {
  metadataBase: new URL('https://a47media.com'),
  title: { default: 'A47 Media', template: '%s | A47 Media' },
  description,
  openGraph: { type: 'website', locale: 'en_US', siteName: 'A47 Media' },
  twitter: { card: 'summary_large_image' },
}

// About us (ENG-1300), Contact, Privacy and Terms in the landing's look (ENG-1186). About us
// lays the same header over its dark hero (src/components/about/about.css).
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${fraunces.variable} site-r5`}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:z-[100] focus:m-2 focus:inline-block focus:self-start focus:rounded-md focus:bg-[#973126] focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main-content">{children}</main>
      <SiteFooter />
    </div>
  )
}

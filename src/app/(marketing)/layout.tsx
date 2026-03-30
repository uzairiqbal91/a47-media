import type { Metadata } from 'next'
import { MarketingHeader } from '@/components/marketing/MarketingHeader'
import { MarketingFooter } from '@/components/marketing/MarketingFooter'

export const metadata: Metadata = {
  title: {
    default: 'A47 Media — The AI Engine Behind Smarter Enterprises',
    template: '%s | A47 Media',
  },
  description:
    'One platform that monitors, creates, and distributes enterprise content. So your team doesn\'t have to.',
  keywords:
    'AI content creation, enterprise content automation, multi-format publishing, brand voice, content generation, media automation',
  authors: [{ name: 'A47 Media' }],
  openGraph: {
    title: 'A47 Media — The AI Engine Behind Smarter Enterprises',
    description:
      'One platform that monitors, creates, and distributes enterprise content. So your team doesn\'t have to.',
    type: 'website',
    locale: 'en_US',
    siteName: 'A47 Media',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'A47 Media — The AI Engine Behind Smarter Enterprises',
    description:
      'One platform that monitors, creates, and distributes enterprise content.',
  },
}

export default function MarketingLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-screen flex-col bg-marketing-bg">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:bg-marketing-red focus:px-4 focus:py-2 focus:text-white focus:rounded-md focus:m-2">
        Skip to content
      </a>
      <MarketingHeader />
      <main id="main-content" className="flex-1">{children}</main>
      <MarketingFooter />
    </div>
  )
}

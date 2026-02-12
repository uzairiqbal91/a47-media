import type { Metadata } from 'next'
import { Montserrat, Saira_Semi_Condensed } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import './globals.css'

const montserrat = Montserrat({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-montserrat',
})

const sairaSemiCondensed = Saira_Semi_Condensed({
  subsets: ['latin'],
  display: 'swap',
  weight: ['100', '200', '300', '400', '500', '600', '700', '800', '900'],
  variable: '--font-saira',
})

export const metadata: Metadata = {
  title: 'Publisher Lens - Transform News Into Your Content',
  description: 'AI-powered platform that converts verified news into publish-ready content across video, audio, text, and graphics—all in your unique brand voice.',
  keywords: 'AI content creation, news automation, multi-format publishing, brand voice, content generation',
  authors: [{ name: 'Publisher Lens' }],
  openGraph: {
    title: 'Publisher Lens - Transform News Into Your Content',
    description: 'AI-powered platform that converts verified news into publish-ready content across video, audio, text, and graphics—all in your unique brand voice.',
    type: 'website',
    locale: 'en_US',
    siteName: 'Publisher Lens',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Publisher Lens - Transform News Into Your Content',
    description: 'AI-powered platform that converts verified news into publish-ready content across video, audio, text, and graphics.',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={`${montserrat.variable} ${sairaSemiCondensed.variable}`}>
      <body className={`${montserrat.className} antialiased`}>
        {children}
        <Analytics />
      </body>
    </html>
  )
}
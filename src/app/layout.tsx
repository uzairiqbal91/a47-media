import type { Metadata } from 'next'
import { Analytics } from '@vercel/analytics/next'
import { fraunces, inter } from './fonts'
import './globals.css'

export const metadata: Metadata = {
  title: 'A47 Media — The agentic newsroom for digital publishers',
  description: 'A47 runs your newsroom on six AI agents — source to verified, on-brand, multi-format story at $0.20 each, with no editors in the loop.',
  keywords: 'agentic newsroom, AI newsroom, AI publishing, AI for media, vertical AI, news verification, AI fact-checking, multi-format publishing',
  authors: [{ name: 'A47 Media' }],
  openGraph: {
    title: 'A47 Media — The agentic newsroom for digital publishers',
    description: 'A47 runs your newsroom on six AI agents — source to verified, on-brand, multi-format story at $0.20 each, with no editors in the loop.',
    type: 'website',
    locale: 'en_US',
    siteName: 'A47 Media',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'A47 Media — The agentic newsroom for digital publishers',
    description: 'Six AI agents run your newsroom — source to verified, on-brand, multi-format story at $0.20 each.',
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
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body className={`${inter.className} antialiased`}>
        {children}
        <Analytics />
      </body>
    </html>
  )
}
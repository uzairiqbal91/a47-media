import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import './globals.css'

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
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
    <html lang="en" className={inter.variable}>
      <body className={`${inter.className} antialiased`}>
        {children}
        <Analytics />
      </body>
    </html>
  )
}
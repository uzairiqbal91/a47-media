import type { Metadata } from 'next'
import { Analytics } from '@vercel/analytics/next'
import { sairaSemiCondensed, montserrat, fraunces, inter } from './fonts'
import './globals.css'

export const metadata: Metadata = {
  title: 'A47 Media - AI Video Studio',
  description: 'Create stunning AI-generated videos in seconds. AI-powered platform for video, audio, text, and graphics content creation.',
  keywords: 'AI video generation, AI content creation, text to video, multi-format publishing, content generation',
  authors: [{ name: 'A47 Media' }],
  openGraph: {
    title: 'A47 Media - AI Video Studio',
    description: 'Create stunning AI-generated videos in seconds. AI-powered platform for video, audio, text, and graphics content creation.',
    type: 'website',
    locale: 'en_US',
    siteName: 'A47 Media',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'A47 Media - AI Video Studio',
    description: 'Create stunning AI-generated videos in seconds. AI-powered platform for video, audio, text, and graphics content creation.',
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
    <html lang="en" className={`${sairaSemiCondensed.variable} ${montserrat.variable} ${fraunces.variable} ${inter.variable}`}>
      <body className={`${montserrat.className} antialiased`}>
        {children}
        <Analytics />
      </body>
    </html>
  )
}
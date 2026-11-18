import { Fraunces, Inter } from 'next/font/google'

// The Mission Control client preview brings its own header and footer. It lives under /mission-control
// but outside the (staff) group, so the staff gate and its chrome never wrap it.
// Fraunces carries the headlines, with italics for the rust words; Inter adds its italic for the closing
// line and the channel labels. Only this route loads them. ENG-2201: the LinkedIn post preview now uses
// Inter (`--ui`), not a third Google font. Roboto was the only font named in every Vercel build that failed at
// random (18 "Module not found: Can't resolve '@vercel/turbopack-next/internal/font/google/font'" errors, all
// on Roboto's files); the cause inside Turbopack's font loader is not known. If another Google font ever
// fails the same way, self-host the fonts with next/font/local.
const fraunces = Fraunces({
  subsets: ['latin'],
  axes: ['opsz'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-fraunces',
})

const inter = Inter({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-inter',
})

export default function MissionControlDemoLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${fraunces.variable} ${inter.variable}`}>{children}</div>
}

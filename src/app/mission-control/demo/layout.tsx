import { Fraunces, Inter, Roboto } from 'next/font/google'

// The Mission Control client preview brings its own header and footer. It lives under /mission-control
// but outside the (staff) group, so the staff gate and its chrome never wrap it.
// Fraunces carries the headlines, with italics for the rust words; Inter adds its italic for the closing
// line and the channel labels; Roboto is only for the LinkedIn post preview. Only this route loads them.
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

const roboto = Roboto({
  subsets: ['latin'],
  weight: ['400', '500'],
  display: 'swap',
  variable: '--font-roboto',
})

export default function MissionControlDemoLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${fraunces.variable} ${inter.variable} ${roboto.variable}`}>{children}</div>
}

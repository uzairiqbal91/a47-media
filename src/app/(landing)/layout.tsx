import { Fraunces } from 'next/font/google'

// Fraunces is the homepage's headline face (Fish's landing, v11+). It is declared here,
// not in app/fonts.ts, so only this route group loads it. The optical-size axis gives
// display sizes Fraunces' tighter cut, as the design does.
const fraunces = Fraunces({
  subsets: ['latin'],
  axes: ['opsz'],
  display: 'swap',
  variable: '--font-fraunces',
})

// The signed-out homepage brings its own header and footer, so it sits outside the
// (marketing) group and its B2B chrome. Signed-in visitors never see it: middleware
// sends them from / to /dashboard.
export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return <div className={fraunces.variable}>{children}</div>
}

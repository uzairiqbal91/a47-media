import { Fraunces, Inter } from 'next/font/google'

// Unified type system (both surfaces) — see the design tokens and component contract
// Fraunces = headlines/display; Inter = body/UI + kicker (600).
// Saira Semi Condensed and Montserrat were retired from the UI in May 2026.
// The self-hosted carousel faces ('Saira SemiCondensed Carousel' /
// 'Montserrat Carousel' in globals.css) are a separate ComfyUI render-parity
// contract and are intentionally NOT loaded here.

// `axes` is only valid for fully variable fonts (no explicit weight array),
// so we let next/font load all variable axes at default and rely on
// font-weight in CSS instead.
export const fraunces = Fraunces({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-fraunces',
})

export const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
})

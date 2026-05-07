import { Saira_Semi_Condensed, Montserrat, Fraunces, Inter } from 'next/font/google'

export const sairaSemiCondensed = Saira_Semi_Condensed({
  subsets: ['latin'],
  weight: ['400', '600', '700', '800'],
  display: 'swap',
  variable: '--font-saira-sc',
})

export const montserrat = Montserrat({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-montserrat',
})

// Marketing site (editorial) typography — magazine-grade serif + clean sans.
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

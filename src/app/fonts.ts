import { Fraunces, Inter, Newsreader } from 'next/font/google'

// Newsreader supplies editorial display moments; Inter is the default product
// and body/UI face.
// Saira Semi Condensed and Montserrat were retired from the UI in May 2026.
// The self-hosted carousel faces ('Saira SemiCondensed Carousel' /
// 'Montserrat Carousel' in globals.css) are a separate ComfyUI render-parity
// contract and are intentionally NOT loaded here.

// `axes` is only valid for fully variable fonts (no explicit weight array),
// so we let next/font load all variable axes at default and rely on
// font-weight in CSS instead.
export const newsreader = Newsreader({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-newsreader',
})

export const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
})

/** Headings for Creator New Direction (`theme-a47`). Loaded on `<html>` only when that flag is on. */
export const fraunces = Fraunces({
  subsets: ['latin'],
  axes: ['opsz'],
  display: 'swap',
  variable: '--font-fraunces',
})

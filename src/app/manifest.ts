import type { MetadataRoute } from 'next'
import { BACKGROUND_COLOR, THEME_COLOR } from '@/lib/constants/theme-color'

/**
 * The web app manifest (ENG-303 U14, R16–R18) — Next's file convention serves this at
 * `/manifest.webmanifest` and links it from every page.
 *
 * The install name is "A47 Media Workbench": the root metadata says "A47 Media" and the
 * in-app branding says "Media Workbench", and every dashboard page title already reads
 * "… | A47 Media Workbench", so that is the name a user has actually seen. `short_name`
 * is what fits under a home-screen icon — roughly twelve characters, not a subtitle.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'A47 Media Workbench',
    short_name: 'A47',
    description: 'Create AI videos, images, avatars and voiceovers from your phone.',

    // R17 — an installed launch must land on an authenticated page. `/` is the marketing
    // site, and `/dashboard` is a redirect stub; `/dashboard/ai-videos` is where the
    // sidebar logo already points, so an install opens exactly where a tap on the logo does.
    start_url: '/dashboard/ai-videos',

    // R18 — `/`, not `/dashboard`. The auth routes live at `/auth/*`, so a narrower scope
    // would push an expired session out into the browser mid-sign-in and strand the user
    // there, signed in, with the installed window still showing the old page.
    scope: '/',

    display: 'standalone',
    background_color: BACKGROUND_COLOR,
    // Read from the same constant as the root layout's `viewport` export — a manifest
    // whose theme colour disagrees with the meta tag hands the OS two answers.
    theme_color: THEME_COLOR,
    orientation: 'portrait-primary',

    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // Android crops a launcher icon to its own shape; the maskable variant carries the
      // safe-zone padding so the mark is not clipped by a circle or a squircle.
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}

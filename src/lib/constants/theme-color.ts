/**
 * The colour a phone paints its system chrome with — the browser's address bar and,
 * once installed, the standalone window's status bar.
 *
 * It is `--editorial-ink` (the design tokens and component contract), the same value `bg-secondary` resolves to,
 * because the mobile dashboard header is an ink bar and the chrome above it should
 * read as part of that bar rather than a seam.
 *
 * The root layout's `viewport` export and the web app manifest both read this one
 * constant so they cannot drift — a manifest whose `theme_color` disagrees with the
 * meta tag hands the OS two different answers for the same surface.
 */
export const THEME_COLOR = '#1A1A1A'

/** The manifest's `background_color` — the editorial cream the app paints behind content. */
export const BACKGROUND_COLOR = '#F9FAFB'

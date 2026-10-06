/**
 * The reel's limits that the CARD needs too. Kept free of server imports so a client component can
 * read them without pulling the compositor's chain (sharp, ffmpeg) into the browser bundle.
 */

/** ENG-1038 — the longest headline that renders on a reel without cutting it (Phase 1 measure). */
export const REEL_HEADLINE_MAX_CHARS = 90

/** ENG-1039 — a reel's shortest and longest window when a person sets the trim. */
export const REVIEW_TRIM_MIN_SECONDS = 8
export const REVIEW_TRIM_MAX_SECONDS = 60

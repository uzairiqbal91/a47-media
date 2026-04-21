// Shared validation primitives for the presenter & voice registry.
// Kept next to each other so the API routes, dialogs, and resolve
// endpoint never drift on format.

// Slug format: 2-30 chars, lowercase alpha-numeric + hyphen,
// must start AND end with alpha-numeric (no leading/trailing hyphens).
// Mirrored in DB by presenters_slug_format and video_voices_slug_format CHECK.
export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/

// ElevenLabs voice IDs are 15-30 char alphanumeric strings.
export const VOICE_ID_REGEX = /^[a-zA-Z0-9]{15,30}$/

// Derive a slug from a human name. Lowercase, collapse non-alphanumeric to
// a single hyphen, trim hyphens, cap at 30 chars. Result is NOT guaranteed
// to satisfy SLUG_REGEX (e.g. names of all punctuation produce '') — callers
// must still validate with SLUG_REGEX before submitting.
export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30)
}

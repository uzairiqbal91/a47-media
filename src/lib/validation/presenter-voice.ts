// Shared validation primitives for the presenter registry.

// Slug format: 2-30 chars, lowercase alpha-numeric + hyphen,
// must start AND end with alpha-numeric (no leading/trailing hyphens).
// Mirrored in DB by the presenters_slug_format CHECK.
export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/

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

/**
 * ENG-1983 finding 2 — the retry key for a video started from one picture.
 *
 * The key used to be the picture's id alone, so two different videos from the same picture (a new
 * prompt, a new length) shared one key, and the second quietly replayed the first: no new video,
 * and a reply about the old one. The key is now the picture id plus a fingerprint of the request,
 * so a true retry (the same request again) still replays, and a different request starts its own video.
 *
 * Pure and dependency-free: the chat card (browser bundle) and the server both build keys with it.
 * The result always fits the claim's key rule (8–200 of letters, numbers, `. _ : -`).
 */

/** JSON with object keys sorted at every level and `undefined` dropped, so equal requests match. */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`
}

/** Two seeded 32-bit FNV-1a passes, as 16 hex characters. A fingerprint, not a secret. */
function fingerprint(text: string): string {
  const pass = (seed: number) => {
    let hash = seed >>> 0
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return hash.toString(16).padStart(8, '0')
  }
  return `${pass(0x811c9dc5)}${pass(0x050c5d1f)}`
}

export function pictureRequestKey(pictureId: string, request: unknown): string {
  return `${pictureId}:${fingerprint(stableJson(request))}`
}

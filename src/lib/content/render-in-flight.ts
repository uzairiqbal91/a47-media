// No server imports: the open piece's Style block reads this in the browser.
/**
 * ENG-1561 — a render still `queued`/`rendering` this long after its last write is dead: the switch
 * paints inside a 600 s function and the first render's lease is 600 s, and a killed function never
 * settles its row. Past this it no longer blocks a switch (or keeps the open piece polling).
 */
export const STALE_RENDER_MS = 15 * 60_000

export function renderInFlight(status: unknown, updatedAt: unknown, now = Date.now()): boolean {
  if (status !== 'queued' && status !== 'rendering') return false
  const at = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN
  return !Number.isFinite(at) || now - at < STALE_RENDER_MS
}

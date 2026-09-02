// Tracks which countUp instances have already animated, so a stat does not
// re-animate on a second scroll-into-view within the same page session
// (the design tokens and component contract stat counter: "After completion, no further animation").
// Module-level state resets on full page load, which is the intended scope.

const played = new Set<string>()

export function hasPlayed(id: string): boolean {
  return played.has(id)
}

export function markPlayed(id: string): void {
  played.add(id)
}

/** Test-only: clear the played set so each test starts isolated. */
export function resetPlayed(): void {
  played.clear()
}

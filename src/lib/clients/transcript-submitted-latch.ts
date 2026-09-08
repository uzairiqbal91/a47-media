/**
 * ENG-477 — "I already pasted that", remembered in the browser until the server agrees.
 *
 * ─── The gap this closes ───
 *
 * Andre, fifth run-through: *"I could still click back or go to another page and come back here,
 * but what I see is that the text box is filled up with the transcript, and the button for 'Build
 * your voice guide' is available to click... After about 10 seconds, I see a note that says
 * 'Reading transcript and building their voice guide'. By right, there should be no text block.
 * There should be no button there at all."*
 *
 * The screen's "building" state is server-derived — captured answers exist and no master lens does
 * — which is right, because it has to survive a refresh and a closed tab. What it cannot do is
 * survive the seconds between the click and the next server render reaching the browser: the
 * write lands, but a navigation away and back can be served from the router cache, and until a
 * fresh render arrives the screen still offers the box and the button.
 *
 * An operator looking at a filled box and an enabled button submits again. That is a second
 * extraction, a second confirm, and a second voice-guide chain for a client who already has one.
 *
 * ─── Why it EXPIRES ───
 *
 * A latch that never lifts is a way to hide the only control that can retry. If the extraction
 * failed after the latch was set — or the chain died — the operator must get the box back, or the
 * client is stuck with no way forward but a support call.
 *
 * So the latch carries the time it was set and stops counting after {@link LATCH_TTL_MS}. Past
 * that, the server's answer governs alone: if it says building, the screen still says building; if
 * it says nothing happened, the box returns and the operator can paste again.
 *
 * ─── Why `sessionStorage` ───
 *
 * It is a claim about THIS sitting at THIS desk, not a fact about the client — that lives in
 * `client_interviews`. A tab that closes has ended the sitting, and the server signal is what
 * greets the operator when they come back. Every access is wrapped, like `useDraft`'s: this helper
 * must never be the reason a page throws.
 */

const PREFIX = 'a47:onboarding-transcript-submitted:'

/**
 * How long the browser's own memory of the click outranks a server render that has not caught up.
 *
 * Ten minutes: far longer than the seconds it actually takes (Andre measured about ten), and short
 * enough that a run which died silently gives the box back within one sitting. The number is a
 * CEILING on being wrong, not an estimate of the wait — the latch is normally overtaken by the
 * server signal within a render or two.
 */
export const LATCH_TTL_MS = 10 * 60 * 1000

function keyFor(workspaceId: string): string {
  return `${PREFIX}${workspaceId}`
}

/** Record that a transcript was just submitted for this workspace. */
export function latchTranscriptSubmitted(workspaceId: string, now = Date.now()): void {
  try {
    window.sessionStorage.setItem(keyFor(workspaceId), String(now))
  } catch {
    // Private window, blocked site data, or a webview with no storage. The server signal still
    // arrives a beat later; only the instant feedback is missing.
  }
}

/** Forget it — called once the voice guide exists, so the latch cannot outlive its purpose. */
export function clearTranscriptLatch(workspaceId: string): void {
  try {
    window.sessionStorage.removeItem(keyFor(workspaceId))
  } catch {
    // A latch we cannot remove expires on its own; nothing here is load-bearing.
  }
}

/**
 * Was a transcript submitted recently enough for the browser's memory to still count?
 *
 * A stored value that is missing, unparseable, in the future, or older than the TTL all answer
 * false — the direction that shows the operator a control rather than hiding one.
 */
export function transcriptSubmittedRecently(workspaceId: string, now = Date.now()): boolean {
  try {
    const raw = window.sessionStorage.getItem(keyFor(workspaceId))
    if (!raw) return false
    const at = Number(raw)
    if (!Number.isFinite(at)) return false
    // A clock that moved backwards (or a value from another machine's clock) must not latch
    // forever. Anything not inside the window from now is treated as expired.
    const age = now - at
    return age >= 0 && age < LATCH_TTL_MS
  } catch {
    return false
  }
}

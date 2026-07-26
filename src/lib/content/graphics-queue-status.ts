/**
 * The `runs.status` vocabulary the graphics queue adds, in ONE place (ENG-179 KTD3/KTD4).
 *
 * Four things have to agree about these two strings, and they are spread across the server, a cron
 * and a client bundle: the pipeline that writes `awaiting_image`, the worker that claims it into
 * `rendering`, the reaper that must NOT sweep the first and MUST sweep the second, and the feed that
 * paints a spinner for both. Three copies of a literal is how a queued graphic gets reaped alive.
 *
 * This module is deliberately dependency-free — no Supabase, no `sharp`, no server-only imports — so
 * the client components can import the same constants the worker uses instead of re-declaring them.
 *
 * `runs.status` is plain `text` with NO check constraint (verified on prod 2026-07-26; live rows
 * already carry the legacy `angles_generated`), so these values need no migration.
 */

/** Copy + caption are persisted and the row exists; the picture is outstanding, waiting for a tick. */
export const RUN_STATUS_AWAITING_IMAGE = 'awaiting_image'

/** A worker has won the CAS claim and is inside the render. */
export const RUN_STATUS_RENDERING = 'rendering'

/**
 * Run statuses that mean "work is happening, show the operator a placeholder".
 *
 * `draft` is deliberately absent: it is a storyboard parked awaiting a human decision, not work in
 * flight, and counting it would pin a permanent spinner on every un-reviewed storyboard.
 */
export const IN_FLIGHT_RUN_STATUSES: ReadonlySet<string> = new Set([
  'generating',
  RUN_STATUS_AWAITING_IMAGE,
  RUN_STATUS_RENDERING,
])

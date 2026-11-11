/**
 * ENG-1984 — a paid start (background removal, Topaz upscale) whose reply never came back.
 *
 * The browser picks the job id before it calls the server and saves it with the choice it was for.
 * Pressing Start again for the same choice sends the same id, and the server answers with the first
 * run instead of charging again. A different choice gets a new id.
 */

/** What a block saves: `<id>|<choice key>`. A job id never contains `|`. */
export function encodePendingStart(id: string, choiceKey: string): string {
  return `${id}|${choiceKey}`
}

/** The saved id when it was picked for this same choice, else null. */
export function pendingStartIdFor(saved: unknown, choiceKey: string): string | null {
  if (typeof saved !== 'string') return null
  const cut = saved.indexOf('|')
  if (cut <= 0) return null
  return saved.slice(cut + 1) === choiceKey ? saved.slice(0, cut) : null
}

/** The saved id whatever choice it was for (to look the run up after a reload), else null. */
export function pendingStartId(saved: unknown): string | null {
  if (typeof saved !== 'string') return null
  const cut = saved.indexOf('|')
  return cut > 0 ? saved.slice(0, cut) : null
}

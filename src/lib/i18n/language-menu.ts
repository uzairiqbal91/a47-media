/**
 * ENG-404 — the workspace language MENU and its MAIN language (KD1, KD2, KD3; KTD1).
 *
 * Three rules, in one place, because three surfaces enforce them: the Basics route (U2), the
 * language-resolution helper every generation entry point calls (U3), and the chat tool that
 * accepts an explicit language argument (U3).
 *
 *   1. English is always in the menu and can never be removed (R2). It is the default for
 *      human-created pieces, regardless of what the client's main language is.
 *   2. The main language is `client_workspaces.content_language` — unchanged in meaning — and must
 *      be a member of the menu (R4). Automated pipeline pieces are written in it.
 *   3. A workspace that has never had a language set stays entirely unset: menu NULL and main NULL.
 *      That is not "English"; it is directive-free, and its output must stay byte-identical to
 *      today's until an operator touches the setting (R4). Do NOT collapse it to `['en']`.
 *
 * Server- and client-safe (no runtime deps), like `content-languages.ts` beside it.
 */
import { CONTENT_LANGUAGES } from './content-languages'

/** The one language that is always allowed, and the fallback for a human-created piece (KD2). */
export const ALWAYS_ALLOWED_LANGUAGE = 'en'

const KNOWN = new Set(CONTENT_LANGUAGES.map((l) => l.value))

/** True when `code` is one of the offered content languages. The menu is a closed list (KD4-style
 *  reasoning applied to languages: the value steers a prompt directive, so it is never free text). */
export function isKnownContentLanguage(code: unknown): code is string {
  return typeof code === 'string' && KNOWN.has(code)
}

export type LanguageMenuInput = {
  /** The allowed-language menu. `null`/`undefined` means "not set" only when `main` is also unset. */
  menu?: readonly string[] | null
  /** The main language (`content_language`). `null` clears the whole setting. */
  main?: string | null
}

export type LanguageMenuResult =
  | {
      ok: true
      menu: string[] | null
      main: string | null
      /**
       * Did the caller MENTION the language pair at all?
       *
       * `false` only when both keys were absent from the body — the caller is saving something else
       * (a jurisdiction, an approver) and must leave the columns alone. `true` covers an explicit
       * clear (`null`/`''`/`[]`), which DOES write NULL. Modelled on `normalizeWebsiteUrl`, and for
       * the same reason: without the distinction, a Basics save that never mentioned languages
       * silently wiped the client's whole language configuration, dropping the WRITE-IN directive
       * from every future prompt with no error and no log. This route is the PERMANENT settings
       * surface (R26), not a wizard step that always posts every field.
       */
      changed: boolean
    }
  | { ok: false; error: string }

/**
 * Validate and normalise a menu + main pair for storage.
 *
 * Returns the exact values to write to `content_languages` and `content_language`. English is
 * added to a non-empty menu rather than rejected, because the UI pins it on and a caller omitting
 * it is a client bug, not an operator decision — but a main language outside the menu IS rejected,
 * because silently rewriting which language a client's automated pieces are written in is the kind
 * of quiet substitution this plan exists to remove.
 */
export function normalizeLanguageMenu(input: LanguageMenuInput): LanguageMenuResult {
  // Neither key was sent: the caller is not touching languages. Distinct from "both cleared",
  // which is an explicit decision and does write NULL below.
  if (input.main === undefined && input.menu === undefined) {
    return { ok: true, menu: null, main: null, changed: false }
  }

  const rawMain = input.main === undefined ? null : input.main
  const rawMenu = input.menu === undefined ? null : input.menu

  const mainTrimmed = typeof rawMain === 'string' ? rawMain.trim() : rawMain
  const clearedMain = mainTrimmed === null || mainTrimmed === ''

  // ─── The untouched-workspace state: both unset. Preserved deliberately (R4). ───
  if (clearedMain && (rawMenu === null || rawMenu.length === 0)) {
    return { ok: true, menu: null, main: null, changed: true }
  }

  if (rawMenu !== null && !Array.isArray(rawMenu)) {
    return { ok: false, error: 'content_languages must be an array of language codes' }
  }

  // A menu with no main language would leave automated pipeline pieces with nothing to write in.
  if (clearedMain) {
    return {
      ok: false,
      error: 'A main language is required whenever the language menu is set',
    }
  }
  if (!isKnownContentLanguage(mainTrimmed)) {
    return { ok: false, error: `Unknown main language "${String(rawMain)}"` }
  }

  // Derive the menu from the main language when the caller sent none (the pre-ENG-404 body shape).
  const source = rawMenu === null ? [mainTrimmed] : rawMenu
  const seen = new Set<string>()
  for (const entry of source) {
    if (!isKnownContentLanguage(entry)) {
      return { ok: false, error: `Unknown language "${String(entry)}" in the language menu` }
    }
    seen.add(entry)
  }
  seen.add(ALWAYS_ALLOWED_LANGUAGE)

  if (!seen.has(mainTrimmed)) {
    return {
      ok: false,
      error: `The main language "${mainTrimmed}" must be one of the selected languages`,
    }
  }

  // Stable order: the CONTENT_LANGUAGES order, so a stored menu never churns on re-save (a
  // changing array would look like an edit to the writer-inputs panel's saved-at stamp).
  const menu = CONTENT_LANGUAGES.map((l) => l.value).filter((code) => seen.has(code))
  return { ok: true, menu, main: mainTrimmed, changed: true }
}

/**
 * The menu a UI should offer for a workspace, given what is stored.
 *
 * A workspace with no menu stored has no allowed set to offer — callers render the "not set" state
 * rather than pretending English is selected.
 */
export function storedMenuOrNull(menu: readonly string[] | null | undefined): string[] | null {
  if (!menu || menu.length === 0) return null
  const seen = new Set(menu.filter(isKnownContentLanguage))
  if (seen.size === 0) return null
  seen.add(ALWAYS_ALLOWED_LANGUAGE)
  return CONTENT_LANGUAGES.map((l) => l.value).filter((code) => seen.has(code))
}

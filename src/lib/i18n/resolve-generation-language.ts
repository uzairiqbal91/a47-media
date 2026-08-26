/**
 * ENG-404 U3 — the ONE place a piece's language is decided (R3, R4, R28; KTD2).
 *
 * Every generation entry point calls this: the automation pipeline, the agent's
 * `generate_full_pipeline` and `generate_video` tools, and the compliance gate intake that stamps
 * the recorded value. Before this existed the rule was spelled three different ways in three files
 * — `content_language ?? 'en'` at the video seam, a bare `'en'` default at gate intake, and nothing
 * at all elsewhere — which is why a Malay client's regulated pieces came out recorded as English.
 *
 * ─── The two rules ───
 *
 *   - **Pipeline origin** (cron / automation): the workspace's MAIN language (KD3). Automated
 *     pieces keep running in whatever language the client's audience reads.
 *   - **Chat origin** (an operator asking for a piece): English unless they name another language
 *     from the workspace's menu (KD2). One rule for every piece type, video included — a
 *     chat-origin video is English by default like everything else.
 *
 * ─── Why the resolved value is never null ───
 *
 * `content_outputs.language` records what was actually written, so it always gets a concrete code.
 * That is separate from the PROMPT directive, which stays absent for a workspace whose language was
 * never set — see `workspaceLanguageDirective`. Conflating the two is what would change output for
 * clients nobody has touched.
 */
import { CONTENT_LANGUAGE_NAMES } from './content-languages'
import { ALWAYS_ALLOWED_LANGUAGE, isKnownContentLanguage, storedMenuOrNull } from './language-menu'

export type GenerationOrigin = 'chat' | 'pipeline'

export type LanguageWorkspace = {
  /** `client_workspaces.content_language` — the MAIN language. */
  content_language?: string | null
  /** `client_workspaces.content_languages` — the MENU. Null for a never-set workspace. */
  content_languages?: string[] | null
}

export type ResolveGenerationLanguageInput = {
  origin: GenerationOrigin
  /**
   * The workspace row. Nullish is accepted and treated as "nothing configured" — the same answer an
   * unset workspace gets. A generation path must never crash for want of a language: this function
   * sits between the operator's request and the run, and a throw here would surface as an opaque
   * tool failure on a piece that was otherwise fine.
   */
  workspace: LanguageWorkspace | null | undefined
  /** Only meaningful for chat origin: the language the operator explicitly asked for. */
  requested?: string | null
}

export type ResolveGenerationLanguageResult =
  | { ok: true; language: string }
  | { ok: false; error: string }

/**
 * The set of languages a workspace may have a piece written in.
 *
 * English is always a member — including for a workspace with no menu at all, whose pieces are
 * English by default today and must stay that way.
 */
export function allowedLanguages(workspace: LanguageWorkspace | null | undefined): string[] {
  const menu = storedMenuOrNull(workspace?.content_languages)
  if (menu) return menu
  const main = workspace?.content_language
  if (isKnownContentLanguage(main) && main !== ALWAYS_ALLOWED_LANGUAGE) {
    return [ALWAYS_ALLOWED_LANGUAGE, main]
  }
  return [ALWAYS_ALLOWED_LANGUAGE]
}

function nameOf(code: string): string {
  return CONTENT_LANGUAGE_NAMES[code] ?? code
}

export function resolveGenerationLanguage(
  input: ResolveGenerationLanguageInput,
): ResolveGenerationLanguageResult {
  const { origin, workspace } = input
  const allowed = allowedLanguages(workspace)

  const requested = typeof input.requested === 'string' ? input.requested.trim() : null
  if (requested) {
    if (!isKnownContentLanguage(requested)) {
      return {
        ok: false,
        error:
          `"${requested}" is not a language this system writes in. ` +
          `Choose one of: ${allowed.map(nameOf).join(', ')}.`,
      }
    }
    if (!allowed.includes(requested)) {
      return {
        ok: false,
        error:
          `${nameOf(requested)} is not in this client's language menu. ` +
          `Allowed: ${allowed.map(nameOf).join(', ')}. ` +
          `Add ${nameOf(requested)} in the client's Basics settings first.`,
      }
    }
    return { ok: true, language: requested }
  }

  if (origin === 'pipeline') {
    const main = workspace?.content_language
    // A main language that is not in the menu should be impossible (the Basics route refuses it),
    // but if a row ever holds one, honour the stored main rather than silently rewriting the
    // client's language — the mismatch is a data problem to surface, not to paper over.
    return { ok: true, language: isKnownContentLanguage(main) ? main : ALWAYS_ALLOWED_LANGUAGE }
  }

  // Chat origin, nothing requested → English (KD2), for every piece type.
  return { ok: true, language: ALWAYS_ALLOWED_LANGUAGE }
}

/**
 * The prompt's WRITE-IN section for a workspace, or `null` when it should be omitted entirely.
 *
 * Omitted means omitted: a workspace whose language was never set gets NO section, so its prompt is
 * byte-identical to what it is today. Do not substitute a "write in English" line for those — that
 * would be a live behaviour change on every untouched client.
 */
export function workspaceLanguageDirective(
  workspace: LanguageWorkspace | null | undefined,
): string | null {
  const main = workspace?.content_language
  if (!main || !main.trim()) return null

  const menu = allowedLanguages(workspace)
  const mainName = nameOf(main)

  if (menu.length === 1) {
    return `## Content language — WRITE IN ${mainName.toUpperCase()}

Every piece you generate for this client — scripts, captions, headlines, body copy — MUST be written in ${mainName} (${main}). This is the client's only configured language. Each piece is written once, in one language.`
  }

  const others = menu.filter((c) => c !== ALWAYS_ALLOWED_LANGUAGE)
  return `## Content language — ONE LANGUAGE PER PIECE

This client's allowed languages: ${menu.map((c) => `${nameOf(c)} (${c})`).join(', ')}. Their MAIN language is ${mainName} (${main}).

- Every piece is written in exactly ONE of those languages — never two, never a translation pair.
- Pieces the automated pipeline produces are written in ${mainName}.
- Pieces YOU generate are written in English unless the operator names another allowed language, in which case pass it as the \`language\` argument to the generation tool. Never switch language by writing the instruction into the prompt text.
- Because this client has more than one allowed language${others.length > 0 ? ` (${others.map(nameOf).join(', ')} besides English)` : ''}, STATE the language you are about to write in before you generate, so the operator can correct you first.
- A language outside the allowed list is refused by the tool. If the operator wants one, tell them to add it in the client's Basics settings.`
}

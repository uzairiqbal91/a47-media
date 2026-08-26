/**
 * ENG-404 U3 — the language a RUN's piece is recorded in, resolved at the writer seam.
 *
 * Two sources, in order:
 *
 *   1. `runs.metadata.language` — what the caller already resolved and stamped at `prepareRun`.
 *      That metadata column is SERVER-MANAGED: a non-service write to `runs.metadata` is refused
 *      with 42501 on INSERT and UPDATE alike (`runs-generation-context-guard.test.ts`), so this is
 *      not a client-supplied value wearing a server's hat.
 *   2. Otherwise the workspace joined onto the run, with the origin DERIVED from server-owned run
 *      state: a run carrying a `conversation_id` came from chat, anything else is the automated
 *      pipeline. Deriving rather than trusting a passed flag is what keeps a legacy or third-party
 *      call site from recording a language nobody chose.
 *
 * Returns `null` only when there is no workspace to ask — a publisher-scoped run with no client
 * workspace keeps today's behaviour (no language written), rather than being stamped English.
 */
import { isKnownContentLanguage } from './language-menu'
import { resolveGenerationLanguage, type LanguageWorkspace } from './resolve-generation-language'

export type RunLanguageRow = {
  client_workspace_id?: string | null
  conversation_id?: string | null
  metadata?: unknown
  /**
   * The run's workspace, joined in by the caller's own `runs` select
   * (`client_workspaces!runs_client_workspace_id_fkey ( content_language, content_languages )`).
   *
   * Joined rather than fetched on purpose: the writer seam already reads the run row, and a second
   * round trip here would also be a second table for every pipeline test double to model. Absent
   * (an older caller, or a run with no workspace) resolves to `null` — no language written, which
   * is exactly today's behaviour.
   */
  client_workspaces?: LanguageWorkspace | LanguageWorkspace[] | null
}

function stampedLanguage(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object') return null
  const value = (metadata as { language?: unknown }).language
  return isKnownContentLanguage(value) ? value : null
}

export function resolveRunLanguage(run: RunLanguageRow): string | null {
  const stamped = stampedLanguage(run.metadata)
  if (stamped) return stamped

  if (!run.client_workspace_id) return null
  const joined = Array.isArray(run.client_workspaces) ? run.client_workspaces[0] : run.client_workspaces
  if (!joined) return null

  const resolved = resolveGenerationLanguage({
    origin: run.conversation_id ? 'chat' : 'pipeline',
    workspace: joined,
  })
  return resolved.ok ? resolved.language : null
}

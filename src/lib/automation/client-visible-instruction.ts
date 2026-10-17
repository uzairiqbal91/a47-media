/**
 * ENG-492 — hide the unattended standing order from client-visible chat.
 *
 * Automations persist `${brief}\n\n${HEADLESS_DIRECTIVE}` (and editorial sweep also appends
 * `EXECUTION_DIRECTIVE`) as the user turn. The agent still needs those clauses on
 * `agent_tasks.input.message`. The orange bubble must not.
 */

import { withoutEvergreenBeatNote } from './evergreen-beat'

export const STARTED_BY_AUTOMATION_LABEL = 'Started by automation'

/**
 * One bracketed standing-order block. Matches the current `HEADLESS_DIRECTIVE` /
 * `EXECUTION_DIRECTIVE` wording and older one-line variants that share the same opener.
 * Human text that does not open with `[Automated run —` / `[Automated execution run —` is
 * left byte-for-byte intact, including trailing whitespace.
 */
const OPERATOR_BLOCK_RE =
  /(?:\r?\n){0,2}\[Automated(?: execution)? run —[^\]]*\]/g

export function stripHeadlessOperatorBlock(content: string): string {
  if (!content.includes('[Automated')) return content
  OPERATOR_BLOCK_RE.lastIndex = 0
  const stripped = content.replace(OPERATOR_BLOCK_RE, '')
  if (stripped === content) return content
  return stripped.replace(/(?:\r?\n)+$/u, '').replace(/[ \t]+$/u, '')
}

export function clientVisibleUserContent(
  content: string,
  metadata?: { fromAutomation?: unknown } | null,
): { content: string; fromAutomation: boolean } {
  // ENG-1359 — the Evergreen beat note is for the agent and the writers, not the client's bubble. It
  // is removed here only: `stripHeadlessOperatorBlock` also builds the writers' brief, which keeps it.
  const stripped = withoutEvergreenBeatNote(stripHeadlessOperatorBlock(content)).replace(/(?:\r?\n)+$/u, '')
  return {
    content: stripped,
    fromAutomation: stripped !== content || metadata?.fromAutomation === true,
  }
}

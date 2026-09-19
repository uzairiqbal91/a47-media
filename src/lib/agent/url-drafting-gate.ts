import type { TrackedUrl, TurnUrlState } from '@/lib/agent/agent-tools'

/**
 * ENG-176 R13 / ENG-714 — the pasted-link gate, in one place for BOTH producers.
 *
 * The inline executor refused a drafting tool while a pasted link was `unresolved`, `refused` or
 * `asked`; the durable handler that production chat actually runs for `generate_full_pipeline`
 * loaded the turn state only for the article id and never looked at the links. So the assistant
 * could write a piece from another article while the operator's link was an open question — the
 * rule the prompt promises ("do not decide it yourself") was enforced on the path that does not ship.
 */

/** The tools that PRODUCE CONTENT. None of them may run while a source URL is unresolved. */
export const DRAFTING_TOOLS: ReadonlySet<string> = new Set(['generate_full_pipeline', 'generate_video'])

/** URLs whose state still blocks drafting. `read` and `reference_routed` are the only clear states. */
export function blockingUrls(state: TurnUrlState | null | undefined): TrackedUrl[] {
  if (!state) return []
  return state.urls.filter(
    (u) => u.state === 'unresolved' || u.state === 'refused' || u.state === 'asked',
  )
}

/** The refusal a drafting tool returns while a URL is outstanding — it NAMES which one and why. */
export function urlGateRefusal(blocked: TrackedUrl[]): string {
  const lines = blocked.map((u) => {
    if (u.state === 'refused') {
      return `- ${u.url} — could not be read${u.detail ? `: ${u.detail}` : ''}`
    }
    if (u.state === 'asked') {
      return `- ${u.url} — is this a SOURCE to write from, or a visual REFERENCE to copy the look of?`
    }
    return `- ${u.url} — not read yet`
  })
  const anyUnresolved = blocked.some((u) => u.state === 'unresolved')
  const next = anyUnresolved
    ? 'Call research_topic with that URL in `source_urls` first — it fetches and cites the page. '
    : ''
  return (
    `The operator pasted a link this turn that is not resolved, so no content can be produced yet:\n` +
    `${lines.join('\n')}\n${next}` +
    'Do NOT research the topic instead, and do not describe the link as though you had read it — ' +
    'tell the operator plainly what happened and what you need from them.'
  )
}

/**
 * ENG-714 (half 2) — which research failures say something about the OPERATOR'S LINK.
 *
 * Only a pinned read that failed, or too many pinned links, means "your link could not be read".
 * A search-backend outage, a synthesis error, or a verdict of no survivors is not a fact about the
 * link — the inline executor already knew this; the durable handler marked every pasted URL refused
 * on ANY failure, with the outage text as the link's "reason".
 */
export function researchFailureRefusesUrls(reason: string | undefined | null): boolean {
  return reason === 'pinned_read_failed' || reason === 'too_many_source_urls'
}

/**
 * What operators are told about what takes a workspace live (U9a · R29).
 *
 * Spelled once, because the previous sentence — "Approve its editorial guideline … before
 * generating" — was true, then false, in seven places at once, and only one of them had a test
 * pinning it. A constant is what makes the next change one edit rather than a search.
 *
 * NO IMPORTS. Client components render these, so anything pulled in here would be bundled with
 * them.
 *
 * Note none of these strings contains the word "unlock". The scan that keeps them honest
 * (the `R29` describe block in `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`) therefore
 * matches the CAUSAL CLAIM — approval co-occurring with the guideline and a go-live verb — rather
 * than a keyword, because a keyword scan would have matched none of the sentences it exists to
 * catch.
 */

/** The 403 body ~20 gated call sites render. */
export const WORKSPACE_LOCKED_REFUSAL =
  'This client is still onboarding. Generate and promote its Master Lens in Mission Control to take ' +
  'the workspace live — then generating, publishing, and automations open up.'

/** One sentence naming the gate. Use wherever an operator needs to know what to do next. */
export const UNLOCK_RULE =
  'A workspace goes live automatically once its Master Lens reaches Definitive.'

/** What the Editorial Guideline is for, now that it is not the gate (R29, KD13). */
export const GUIDELINE_OPTIONAL =
  'The Editorial Guideline is optional configuration you can add at any time after go-live. ' +
  'Approving it switches on the agent’s brand document and the per-masthead anti-slop check.'

/**
 * The go-live follow-up ask (U15 · R45). Rendered in the completion banner the moment a workspace
 * is live with no confirmed writer constraints on its promoted lens version. It DESCRIBES a state
 * ("runs on house limits" — the confirmation card's own phrase), never a gate: the workspace is
 * already live, and confirming remains optional (R3).
 */
export const CONSTRAINTS_FOLLOW_UP =
  'Next: confirm the writer constraints — until then this client runs on house limits.'

/** Follow-up for migrated confirmations whose original four decisions remain in force. */
export const LEGACY_CONSTRAINTS_FOLLOW_UP =
  'Next: review the new article requirements and research style — the earlier writing limits remain confirmed.'

/**
 * ENG-2450 — the same refusal for an MCP caller, who works from chat, not Mission Control. Only an actor
 * who may use the workspace ever sees it (`resolveWorkspaceActor` checks onboarding after authorization),
 * so naming the brand and its state leaks nothing to a stranger, who still gets the generic refusal.
 */
export const mcpWorkspaceLockedRefusal = (name: string) =>
  `${quotedBrandName(name)} is still being set up, so this tool cannot use it yet. Its brand voice has to be set up ` +
  'and approved first: call set_up_brand_voice with its workspaceId to finish it (a brand made in Mission Control ' +
  'is finished in Mission Control). Nothing was charged.'

/**
 * The brand name is chosen by the brand's owner and read by someone else's model, so it is quoted, kept on
 * one line and capped: it can never pass as tool guidance or push the next step out of a cut-short reply.
 */
function quotedBrandName(name: string): string {
  const flat = String(name ?? '').replace(/[\u0000-\u001f\u007f"“”]+/g, ' ').replace(/\s+/g, ' ').trim()
  const short = flat.length > 80 ? `${flat.slice(0, 79).trimEnd()}…` : flat
  return short ? `"${short}"` : 'This brand'
}

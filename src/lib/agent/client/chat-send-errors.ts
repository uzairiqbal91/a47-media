/**
 * ENG-540 — what a refused send looks like by the time the chat panel sees it.
 *
 * The ticket's first candidate was that `captureHeaders` never checks `response.ok` and so passes a
 * non-2xx straight through. It does not check — but it does not need to: `WorkflowChatTransport`
 * (@ai-sdk/workflow 1.0.44) collapses every non-2xx send into one thrown Error whose message is
 * `Failed to fetch chat: <status> <body>`. The status AND the route's own JSON body therefore do
 * reach `useChat`'s `onError` intact. The panel simply never read them, and called every failure a
 * lost connection — including a refusal, where the connection was fine and the operator's next
 * action is to WAIT, not to retry.
 *
 * So the fix belongs at the point the error is read, not at the point it is fetched.
 */

/** The route's stable marker for "this conversation already has a turn running". */
export const AGENT_BUSY_CODE = 'agent_busy'

export const AGENT_BUSY_NOTICE
  = 'The agent is still finishing your previous message. Your text is back in the box — send it again once that one lands.'

export const CONNECTION_LOST_NOTICE = 'Connection to agent lost. Please try again.'

/**
 * ENG-1144 — the route refused because the workspace's client account is out of usage. Staff are
 * offered "Run on A47"; the re-send carries `runOnA47: true`.
 */
export const CLIENT_OUT_OF_USAGE_CODE = 'client_out_of_usage'
/** ENG-1144 — the sender's own account (a personal workspace) is out of usage. Nothing to offer. */
export const OUT_OF_USAGE_CODE = 'out_of_usage'
/** ENG-2107: staff in a customer's own brand that is out of usage. Told, never offered "Run on A47". */
export const CUSTOMER_BRAND_OUT_OF_USAGE_CODE = 'customer_brand_out_of_usage'

export const CLIENT_OUT_OF_USAGE_QUESTION = "The client's weekly usage is used up — run anyway on A47?"
export const OUT_OF_USAGE_NOTICE = 'Your weekly usage is used up. It comes back when your week resets, or add extra usage.'
/** ENG-2107: staff in a brand a customer created for themselves. A47 does not cover it, so no "Run on A47". */
export const CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE =
  "This customer's weekly usage is used up, so nothing was run. A47 does not cover a customer's own brand. It comes back when their week resets or they add extra usage."

/** The SDK's own wrapper around a non-2xx send. Anchored so a 429 inside a body cannot match. */
const SEND_FAILURE_STATUS = /Failed to fetch chat: (\d{3})\b/

export interface ChatSendErrorNotice {
  notice: string
  /**
   * True when the server refused the send because a turn is already running. The panel restores the
   * operator's text on this and only this: a genuine failure may have started work, and re-arming
   * the composer with the same words invites a duplicate turn.
   */
  agentBusy: boolean
  /**
   * ENG-1144 — 'client': the client's account is out of usage (staff may run it on A47). 'own': the
   * sender's own account is out. Null otherwise. Like a busy refusal, no turn was started.
   */
  outOfUsage: 'client' | 'customer' | 'own' | null
}

/**
 * Two independent tells, because either alone can go missing. The status prefix is the SDK's
 * wording, which an upgrade may reword; the code is ours, and is absent from any 429 the route did
 * not shape (a proxy or edge limiter's own). Missing both degrades to the connection wording, which
 * is the honest fallback for an error we cannot identify.
 */
export function chatSendErrorNotice(error: unknown): ChatSendErrorNotice {
  const message = error instanceof Error ? error.message : String(error)
  const agentBusy = SEND_FAILURE_STATUS.exec(message)?.[1] === '429'
    || message.includes(`"${AGENT_BUSY_CODE}"`)
  const outOfUsage = message.includes(`"${CLIENT_OUT_OF_USAGE_CODE}"`)
    ? 'client'
    : message.includes(`"${CUSTOMER_BRAND_OUT_OF_USAGE_CODE}"`)
      ? 'customer'
      : message.includes(`"${OUT_OF_USAGE_CODE}"`) ? 'own' : null
  return {
    notice: agentBusy
      ? AGENT_BUSY_NOTICE
      : outOfUsage === 'client'
        ? CLIENT_OUT_OF_USAGE_QUESTION
        : outOfUsage === 'customer'
          ? CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE
          : outOfUsage === 'own' ? OUT_OF_USAGE_NOTICE : CONNECTION_LOST_NOTICE,
    agentBusy,
    outOfUsage,
  }
}

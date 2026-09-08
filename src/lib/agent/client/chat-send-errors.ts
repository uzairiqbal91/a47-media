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
  return {
    notice: agentBusy ? AGENT_BUSY_NOTICE : CONNECTION_LOST_NOTICE,
    agentBusy,
  }
}

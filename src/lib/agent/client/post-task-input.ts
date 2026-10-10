/**
 * ENG-1211 — POST the operator's answers, and retry a brief "Hook not found".
 *
 * The chips are clickable as soon as the question row exists. The workflow hook that resume
 * needs is armed just before that row, but a click in that gap (or a slow hook register)
 * comes back 409 Hook not found. Same clientRequestId on every try so record_agent_task_input
 * stays idempotent.
 */

export const HOOK_NOT_FOUND_RETRIES = 5
export const HOOK_NOT_FOUND_RETRY_MS = 400

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function isHookNotFoundError(message: string | undefined): boolean {
  return /hook not found/i.test(message ?? '')
}

export async function postAgentTaskInput(input: {
  workspaceId: string
  taskId: string
  waitSequence: number
  message: string
  answers?: unknown
  fetchImpl?: typeof fetch
}): Promise<void> {
  const fetchImpl = input.fetchImpl ?? fetch
  const clientRequestId = crypto.randomUUID()
  let lastError = 'Could not send your answers'

  for (let attempt = 0; attempt <= HOOK_NOT_FOUND_RETRIES; attempt += 1) {
    const response = await fetchImpl(`/api/agent/${input.workspaceId}/tasks/${input.taskId}/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientRequestId,
        waitSequence: input.waitSequence,
        message: input.message,
        ...(input.answers !== undefined ? { answers: input.answers } : {}),
      }),
    })
    if (response.ok) return
    const body = await response.json().catch(() => ({})) as { error?: string }
    lastError = body.error ?? lastError
    if (response.status === 409 && isHookNotFoundError(body.error) && attempt < HOOK_NOT_FOUND_RETRIES) {
      await sleep(HOOK_NOT_FOUND_RETRY_MS * (attempt + 1))
      continue
    }
    throw new Error(lastError)
  }

  throw new Error(lastError)
}

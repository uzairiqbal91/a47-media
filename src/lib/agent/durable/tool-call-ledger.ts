export type ToolCallStatus = 'pending' | 'in_flight' | 'done' | 'failed'

export interface ToolCallIdentity {
  taskId: string
  toolCallId: string
  toolName: string
}

export interface ToolCallRecord<T> extends ToolCallIdentity {
  status: ToolCallStatus
  result: T | null
  externalId: string | null
  error?: string | null
}

export interface ToolCallLedger<T> {
  read(toolCallId: string): Promise<ToolCallRecord<T> | null>
  ensurePending(input: ToolCallIdentity): Promise<ToolCallRecord<T>>
  claim(toolCallId: string): Promise<ToolCallRecord<T> | null>
  complete(toolCallId: string, result: T, externalId?: string): Promise<void>
  fail(toolCallId: string, error: string): Promise<void>
}

export class IndeterminateToolCallError extends Error {
  constructor(toolCallId: string, status: ToolCallStatus) {
    super(`Tool call ${toolCallId} is ${status}; reconcile it before retrying the external effect`)
    this.name = 'IndeterminateToolCallError'
  }
}

function completedResult<T>(record: ToolCallRecord<T>): T {
  if (record.status === 'done' && record.result !== null) return record.result
  throw new IndeterminateToolCallError(record.toolCallId, record.status)
}

function resultOrThrow<T>(record: ToolCallRecord<T>): T | undefined {
  if (record.status === 'done') return completedResult(record)
  if (record.status === 'in_flight' || record.status === 'failed') {
    throw new IndeterminateToolCallError(record.toolCallId, record.status)
  }
  return undefined
}

/**
 * Claim-before-effect orchestration for paid/destructive tools.
 *
 * A workflow retry may call this function repeatedly. A completed row returns its stored result;
 * an in-flight/failed row stops for reconciliation. Neither path re-enters the external effect.
 */
export async function executeClaimedToolCall<T>(
  input: ToolCallIdentity,
  deps: {
    ledger: ToolCallLedger<T>
    effect: () => Promise<{ result: T; externalId?: string }>
  },
): Promise<T> {
  let record = await deps.ledger.read(input.toolCallId)
  if (record) {
    const existing = resultOrThrow(record)
    if (existing !== undefined) return existing
  } else {
    record = await deps.ledger.ensurePending(input)
    const existing = resultOrThrow(record)
    if (existing !== undefined) return existing
  }

  const claimed = await deps.ledger.claim(input.toolCallId)
  if (!claimed) {
    const raced = await deps.ledger.read(input.toolCallId)
    if (!raced) throw new IndeterminateToolCallError(input.toolCallId, 'in_flight')
    const existing = resultOrThrow(raced)
    if (existing !== undefined) return existing
    throw new IndeterminateToolCallError(input.toolCallId, raced.status)
  }

  try {
    const output = await deps.effect()
    await deps.ledger.complete(input.toolCallId, output.result, output.externalId)
    return output.result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await deps.ledger.fail(input.toolCallId, message)
    throw error
  }
}

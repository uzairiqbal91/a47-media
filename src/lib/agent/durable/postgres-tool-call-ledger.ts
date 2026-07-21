import type {
  ToolCallIdentity,
  ToolCallLedger,
  ToolCallRecord,
  ToolCallStatus,
} from './tool-call-ledger'

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>
}

interface ToolCallRow<T> {
  task_id: string
  tool_call_id: string
  tool_name: string
  status: ToolCallStatus
  result: T | null
  external_id: string | null
  error: string | null
}

const RETURNING = `
  RETURNING task_id, tool_call_id, tool_name, status, result, external_id, error
`

function mapRow<T>(row: ToolCallRow<T>): ToolCallRecord<T> {
  return {
    taskId: row.task_id,
    toolCallId: row.tool_call_id,
    toolName: row.tool_name,
    status: row.status,
    result: row.result,
    externalId: row.external_id,
    error: row.error,
  }
}

/** Raw-Postgres adapter for the non-PostgREST `agent_runtime` schema. */
export class PostgresToolCallLedger<T> implements ToolCallLedger<T> {
  constructor(private readonly db: Queryable) {}

  async read(toolCallId: string): Promise<ToolCallRecord<T> | null> {
    const result = await this.db.query(
      `SELECT task_id, tool_call_id, tool_name, status, result, external_id, error
         FROM agent_runtime.agent_tool_calls
        WHERE tool_call_id = $1`,
      [toolCallId],
    )
    return result.rows[0] ? mapRow(result.rows[0] as ToolCallRow<T>) : null
  }

  async ensurePending(input: ToolCallIdentity): Promise<ToolCallRecord<T>> {
    await this.db.query(
      `INSERT INTO agent_runtime.agent_tool_calls (task_id, tool_call_id, tool_name, status)
       VALUES ($1, $2, $3, 'pending')
       ON CONFLICT (tool_call_id) DO NOTHING`,
      [input.taskId, input.toolCallId, input.toolName],
    )
    const record = await this.read(input.toolCallId)
    if (!record) throw new Error(`Failed to create tool-call ledger row ${input.toolCallId}`)
    if (record.taskId !== input.taskId || record.toolName !== input.toolName) {
      throw new Error(`Tool-call id collision for ${input.toolCallId}`)
    }
    return record
  }

  async claim(toolCallId: string): Promise<ToolCallRecord<T> | null> {
    const result = await this.db.query(
      `UPDATE agent_runtime.agent_tool_calls
          SET status = 'in_flight', updated_at = now()
        WHERE tool_call_id = $1
          AND status = 'pending'
        ${RETURNING}`,
      [toolCallId],
    )
    return result.rows[0] ? mapRow(result.rows[0] as ToolCallRow<T>) : null
  }

  async complete(toolCallId: string, result: T, externalId?: string): Promise<void> {
    await this.db.query(
      `UPDATE agent_runtime.agent_tool_calls
          SET status = 'done', result = $2::jsonb, external_id = $3, error = NULL,
              updated_at = now()
        WHERE tool_call_id = $1
          AND status = 'in_flight'`,
      [toolCallId, JSON.stringify(result), externalId ?? null],
    )
  }

  async fail(toolCallId: string, error: string): Promise<void> {
    await this.db.query(
      `UPDATE agent_runtime.agent_tool_calls
          SET status = 'failed', error = $2, updated_at = now()
        WHERE tool_call_id = $1
          AND status = 'in_flight'`,
      [toolCallId, error.slice(0, 2_000)],
    )
  }
}

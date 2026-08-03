import { INTENTIONAL_CHECKPOINT_STRIP_KEYS } from '@/lib/agent/tool-operation-checkpoints'

/**
 * ENG-193 strips unrecognized checkpoint keys so working orchestrator payloads can settle.
 * ENG-218 makes unexpected strips visible — key names only, never values — with enough
 * operation context to act on. Intentional working-payload keys stay quiet so every
 * successful pipeline step does not look like a provider leak.
 */
export function reportStrippedCheckpointKeys(input: {
  value: unknown
  parsed: unknown
  toolName: string
  operationKey: string
}): void {
  if (
    !input.value || typeof input.value !== 'object' || Array.isArray(input.value)
    || !input.parsed || typeof input.parsed !== 'object' || Array.isArray(input.parsed)
  ) return

  const kept = new Set(Object.keys(input.parsed as Record<string, unknown>))
  const dropped = Object.keys(input.value as Record<string, unknown>)
    .filter((key) => !kept.has(key))
  if (dropped.length === 0) return

  const unexpected = dropped.filter((key) => !INTENTIONAL_CHECKPOINT_STRIP_KEYS.has(key))
  if (unexpected.length === 0) return

  console.warn(
    '[agent-effect] unexpected checkpoint fields stripped before the ledger write',
    {
      toolName: input.toolName,
      operationKey: input.operationKey,
      keys: unexpected.sort().join(', '),
    },
  )
}

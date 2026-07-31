/**
 * Redact operator-provided free text before persisting routing audit records.
 * The decision ledger stores lengths and flags only — never raw scripts or prompts.
 */
export function redactSensitiveRoutingText(value: string | null | undefined): string | null {
  if (value == null) return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  return `[redacted:${trimmed.length} chars]`
}

export function redactUrlForAudit(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`
  } catch {
    return '[invalid-url]'
  }
}

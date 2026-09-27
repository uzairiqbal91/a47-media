import type { z } from 'zod'

/**
 * ENG-848 — a model's "nothing" on an optional field, read as "omitted".
 *
 * ─── The failure this exists for ───
 *
 * GPT-6 Sol fills EVERY field of a tool call, including optional ones it has no value for. On
 * staging (2026-09-26, task d0362e97) it called
 * `research_topic({ topic, source_urls: [], from_library_article_id: " ", research_posture, widen_search })`
 * twice. The single space got through the SDK's gate and died at the effect executor with
 * `INVALID_TOOL_ARGUMENTS`, before any effect row existed, and chat told the operator it could not
 * research. Sonnet leaves such fields out, which is why nothing caught it before.
 *
 * ─── Why two checks disagreed ───
 *
 * The SDK checks a tool call against the JSON Schema serialised from our zod schema, with a bare
 * AJV. JSON Schema cannot express `.trim()`, so `z.string().trim().min(1)` goes out as
 * `minLength: 1` and `" "` passes. The executor (and the local tool path) parse with the zod schema
 * itself, which trims first and then refuses the empty string. Every trimmed-then-bounded optional
 * string has the same gap: `research_topic.from_library_article_id`, `generate_full_pipeline.article_id`,
 * `generate_video.article_id`, `watch_video.path`, and the blank entries of optional path arrays.
 *
 * ─── Why this is safe ───
 *
 * A field is dropped only when ALL of these hold, so a call can only move from "refused" to
 * "exactly what the model would have got by leaving the field out":
 *
 * 1. The call as sent FAILS the tool's own schema. A call that already validates is returned
 *    untouched (same object) — Sonnet's calls, and every recorded call's idempotency hash, are unchanged.
 * 2. The field is named by one of the schema's own issues. Nothing the schema accepted is removed.
 * 3. The value carries no content: `null`, a whitespace-only string, or an array holding only those.
 * 4. With those fields removed, the WHOLE call then passes the same schema. That re-check is what
 *    proves each field was optional (removing a required one fails it) and that nothing else in
 *    the call was wrong. If it fails, the original arguments are returned and refused exactly as
 *    before — no half-repaired call ever reaches an effect.
 *
 * A value with content is never touched: `"none"`, `"."`, a malformed URL, a bad enum or a too-short
 * topic is still refused. Required fields are never dropped: `content_output_id: " "` or
 * `format_description: " "` still fail. The executor's own validation is unchanged.
 *
 * `null` never reaches this today — the SDK's AJV rejects it on a `type: "string"` field and hands
 * the error back to the model, which is visible and retried. It is handled here only so that the
 * same "no value" reads the same way if it ever does.
 *
 * Pure (zod types only): it runs in the workflow runtime, which admits no Node.js built-ins.
 */
export interface OmittedToolArgs {
  args: Record<string, unknown>
  /** Top-level keys that were dropped. Empty when the arguments were returned untouched. */
  omitted: string[]
}

function isBlank(value: unknown): boolean {
  return value === null || (typeof value === 'string' && value.trim().length === 0)
}

function carriesNoContent(value: unknown): boolean {
  if (isBlank(value)) return true
  return Array.isArray(value) && value.every(isBlank)
}

export function omitRefusedBlankOptionalArgs(
  schema: z.ZodType,
  args: Record<string, unknown>,
): OmittedToolArgs {
  const unchanged: OmittedToolArgs = { args, omitted: [] }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return unchanged

  const first = schema.safeParse(args)
  if (first.success) return unchanged

  const implicated = new Set<string>()
  for (const issue of first.error.issues) {
    const key = issue.path[0]
    if (typeof key === 'string') implicated.add(key)
  }
  const omitted = [...implicated].filter(
    (key) => Object.hasOwn(args, key) && carriesNoContent(args[key]),
  )
  if (omitted.length === 0) return unchanged

  const next: Record<string, unknown> = { ...args }
  for (const key of omitted) delete next[key]
  if (!schema.safeParse(next).success) return unchanged
  return { args: next, omitted: omitted.sort() }
}

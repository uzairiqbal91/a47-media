/**
 * Deterministic repair for a tool call the schema rejected on a TYPE it can already handle.
 *
 * ─── The failure this exists for ───
 *
 * The agent emitted `generate_full_pipeline({ …, target_words: "400" })` — the length as a JSON
 * string. `target_words` is declared `z.number()`, so AJV rejected the call before `execute` ever
 * ran. The model retried the identical call four times, then gave up and dropped the field. The
 * operator asked for ~400 words and got 621, because the writer's prompt fell through to
 * "No fixed length".
 *
 * What makes that a defect rather than the schema doing its job: `clampIntentInt`, the FIRST thing
 * the executor behind that schema does with the value, is `typeof v === 'number' ? v : Number(v)`.
 * The room accepts `"400"`. Only the front door does not. The strictness bought nothing and cost a
 * silently dropped instruction, four wasted model round-trips, and four stack traces in the chat.
 *
 * ─── Why coercion here, not a looser schema ───
 *
 * Widening `target_words` to `z.union([z.number(), z.string()])` would fix this one field and tell
 * the model something untrue — the tool does want a number. It would also have to be repeated on
 * `target_slides`, `target_seconds`, `recency_days`, and every numeric field added later, with the
 * next omission producing exactly this bug again. Repairing at the boundary fixes the whole class
 * once, keeps every schema honest about its intent, and leaves the model's instructions unchanged.
 *
 * ─── Why it is deterministic ───
 *
 * The AI SDK's repair hook is usually wired to a second model call ("here's the error, try again").
 * That is the wrong instrument here: the fault is a JSON string/number mismatch with exactly one
 * correct reading, so a model adds latency, cost and a chance of inventing a different value. This
 * walks the tool's own JSON Schema and rewrites nothing else.
 *
 * A repair is attempted ONCE per tool call by the SDK, and {@link repairNumericToolInput} returns
 * `null` when it changed nothing — so a genuinely malformed call still fails loudly rather than
 * looping.
 *
 * ─── ⚠ CURRENTLY UNWIRED. Read this before wiring it back. ───
 *
 * This was shipped through `WorkflowAgent`'s `repairToolCall` option and TOOK PRODUCTION DOWN.
 *
 * The durable runtime serialises a step's arguments so a run can resume on another invocation, and
 * the agent's options ride along in that payload. A function cannot be serialised, so every turn
 * died before its first step with `Failed to serialize step arguments at path
 * ".args[4].repairToolCall" — Cannot stringify a function`, then retried on a growing backoff
 * forever. Tasks sat at `running` with zero steps, in every workspace. `tools` survives the same
 * trip only because the SDK knows how to rehydrate it; nothing else in the options does.
 *
 * So the rule is not "avoid this hook" — it is that no function may be added to a `WorkflowAgent`
 * option THAT THE SDK FORWARDS INTO THE `'use step'` CALL, and a local `npm run build` will not tell
 * you, because the failure is at runtime serialisation.
 *
 * The wider phrasing this replaces — "NO raw function may be added to the options" — is false, and
 * the boundary is exactly locatable. The SDK calls `doStreamStep(prompt, model, writable, tools,
 * options)` with `'use step'`, and `options` — argument index 4, which is why the error read
 * `.args[4].repairToolCall` — is the only one of them carrying agent options. `repairToolCall` is
 * in it. `stopWhen` and `onStepEnd` are not: they are read in the orchestrating generator, which
 * replays rather than serialising, and both are live in production today
 * (`stopWhen: isStepCount(15)` on the constructor, `onStepEnd` on `agent.stream()`).
 *
 * The distinction is worth the words. A rule that forbids what production already does gets
 * disbelieved as a whole, including the half that is load-bearing.
 *
 * The serialisation-safe route to the same outcome is the tool's OWN `inputSchema`, which already
 * makes that trip intact: widen the numeric fields to accept a numeric string and let
 * `clampIntentInt` coerce, exactly as it already does. This module's walker is then the thing that
 * decides which fields those are. Kept, with its tests, for that follow-up.
 */

/**
 * The slice of JSON Schema this walker reads.
 *
 * Declared locally rather than imported from `json-schema`: that package ships types only, is not a
 * direct dependency here, and reaching through `@ai-sdk/provider` for a re-export would tie this
 * module to a transitive package's export surface. Structural typing means the SDK's real
 * `JSONSchema7` satisfies this without a cast.
 */
export interface JsonSchemaNode {
  type?: string | readonly string[]
  properties?: Record<string, JsonSchemaDef>
  items?: JsonSchemaDef | readonly JsonSchemaDef[]
  oneOf?: readonly JsonSchemaDef[]
  anyOf?: readonly JsonSchemaDef[]
  allOf?: readonly JsonSchemaDef[]
}
/** A schema slot may hold `true`/`false` (allow-all / deny-all) as well as a node. */
export type JsonSchemaDef = JsonSchemaNode | boolean

/** `"400"` / `" 12 "` / `"-3"` / `"1.5"` → the number. Anything else (including `""`) → null. */
function numericString(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!/^[-+]?\d+(?:\.\d+)?$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/** `"true"` / `"false"` (case-insensitive) → the boolean. Anything else → null. */
function booleanString(value: unknown): boolean | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().toLowerCase()
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  return null
}

function typesOf(schema: JsonSchemaNode): Set<string> {
  const { type } = schema
  if (Array.isArray(type)) return new Set<string>(type)
  return typeof type === 'string' ? new Set([type]) : new Set<string>()
}

/**
 * Every branch a value at this position could legally satisfy.
 *
 * A discriminated union (`z.discriminatedUnion`, which `generate_full_pipeline` uses) serialises to
 * `oneOf`, and the sibling branches are what the AJV error reported twice — "data/target_words must
 * be number, data/target_words must be number". Coercion cannot know which branch was intended, so
 * it considers them all: if ANY branch wants a number at this path, a numeric string there is a
 * mistake under every reading, and rewriting it cannot make a passing call fail.
 */
function branches(schema: JsonSchemaDef | undefined): JsonSchemaNode[] {
  if (!schema || typeof schema === 'boolean') return []
  const out: JsonSchemaNode[] = [schema]
  for (const key of ['oneOf', 'anyOf', 'allOf'] as const) {
    for (const sub of schema[key] ?? []) out.push(...branches(sub))
  }
  return out
}

/**
 * Coerce a value to what the schema asks for, recursing into objects and arrays.
 *
 * Returns the value UNCHANGED (same reference for containers with no repair inside) when nothing
 * applied, which is how the caller tells "repaired" from "left alone" without a deep compare.
 */
export function coerceToSchema(value: unknown, schema: JsonSchemaDef | undefined): unknown {
  const nodes = branches(schema)
  if (nodes.length === 0) return value

  const wanted = new Set<string>()
  for (const node of nodes) for (const t of typesOf(node)) wanted.add(t)

  // Scalars: only ever widen a STRING into the type the schema wants. Never the reverse — a schema
  // wanting a string and a model sending 400 is a different mistake, and stringifying it would
  // paper over a real disagreement about what the field means.
  if (typeof value === 'string') {
    if ((wanted.has('number') || wanted.has('integer')) && !wanted.has('string')) {
      const n = numericString(value)
      if (n !== null) return wanted.has('integer') && !Number.isInteger(n) ? value : n
    }
    if (wanted.has('boolean') && !wanted.has('string')) {
      const b = booleanString(value)
      if (b !== null) return b
    }
    return value
  }

  if (Array.isArray(value)) {
    // `items` may be a single schema (the common case) or a tuple; both are handled by indexing
    // into the tuple when there is one and falling back to the shared schema otherwise.
    let changed = false
    const next = value.map((entry, index) => {
      const itemSchema = nodes
        .map((node) => (Array.isArray(node.items) ? node.items[index] : node.items))
        .find((s) => s !== undefined)
      const coerced = coerceToSchema(entry, itemSchema)
      if (coerced !== entry) changed = true
      return coerced
    })
    return changed ? next : value
  }

  if (value && typeof value === 'object') {
    let changed = false
    const next: Record<string, unknown> = { ...(value as Record<string, unknown>) }
    for (const [key, entry] of Object.entries(next)) {
      const propSchema = nodes.map((node) => node.properties?.[key]).find((s) => s !== undefined)
      if (propSchema === undefined) continue
      const coerced = coerceToSchema(entry, propSchema)
      if (coerced !== entry) {
        next[key] = coerced
        changed = true
      }
    }
    return changed ? next : value
  }

  return value
}

/**
 * Repair a rejected tool call's arguments, or report that nothing was repairable.
 *
 * Returns the corrected argument JSON, or `null` when the input is unparseable or coercion changed
 * nothing — `null` tells the caller to let the original error stand.
 */
export function repairNumericToolInput(
  rawInput: string,
  schema: JsonSchemaNode | undefined,
): { input: string; changedPaths: string[] } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawInput)
  } catch {
    return null
  }
  const coerced = coerceToSchema(parsed, schema)
  if (coerced === parsed) return null

  // Report WHICH fields moved. This is the whole audit trail for a silent rewrite of a client's
  // instruction — without it, "the agent asked for 400 words" and "the tool received 400 words"
  // are two claims with nothing connecting them.
  const changedPaths: string[] = []
  const walk = (before: unknown, after: unknown, path: string) => {
    if (before === after) return
    if (
      before && after && typeof before === 'object' && typeof after === 'object'
      && Array.isArray(before) === Array.isArray(after)
    ) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)])
      for (const key of keys) {
        walk(
          (before as Record<string, unknown>)[key],
          (after as Record<string, unknown>)[key],
          path ? `${path}.${key}` : key,
        )
      }
      return
    }
    changedPaths.push(path)
  }
  walk(parsed, coerced, '')

  return { input: JSON.stringify(coerced), changedPaths }
}

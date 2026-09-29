/**
 * Pulling a JSON object out of a model's reply. Dependency-free, so any reader of model output can
 * use it without importing a prompt module.
 */

/**
 * The first complete JSON object in a response, or null.
 *
 * Scans for a balanced `{}` pair, tracking string literals and escapes so a brace inside a quoted
 * `reason` cannot end the object early.
 *
 * WHY NOT `JSON.parse(stripFences(raw))`. That is what shipped, and the gate's very first
 * production verdict came back `judge_failed` on a piece it had judged correctly. The real response
 * was a fenced object with an ENGLISH SENTENCE AFTER IT:
 *
 *   ```json
 *   {"violations":[]}
 *   ```
 *
 *   The article honours the red line by including the required phrase "I love you, Michael Jackson!"
 *
 * A trailing-fence strip only matches when the fence is last, so the commentary reached `JSON.parse`
 * and the whole verdict was discarded. Note also that `responseFormat: { type: 'json_object' }` did
 * NOT prevent this — the request asked for JSON and got JSON plus a postscript.
 *
 * That failure mode is the dangerous kind: a correct judgment recorded as a non-event, quietly
 * shrinking the denominator instead of showing up as a wrong answer. The unit test that was supposed
 * to cover it used a fixture with nothing after the fence — written from what the model was asked
 * for rather than what it actually returns.
 */
export function extractFirstJsonObject(raw: string): string | null {
  const start = raw.indexOf('{')
  if (start === -1) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i]
    if (escaped) { escaped = false; continue }
    if (ch === '\\') { escaped = true; continue }
    if (ch === '"') { inString = !inString; continue }
    if (inString) continue
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return raw.slice(start, i + 1)
    }
  }
  return null
}

/**
 * The first balanced JSON object that PARSES, trying up to `candidates` opening braces in turn:
 * "lesson {1}: {…}" starts with a brace that is not JSON, and the object after it is the answer; a
 * stray brace in the prose before the answer ("Checking :{ now") never closes, and is skipped. But a
 * brace that OPENS JSON ("{" then a quoted key) and never closes is a reply cut off mid-answer: every
 * later brace is inside it, an inner object is never the answer, and the search ends there (the
 * caller repairs the whole reply).
 */
export function extractParsableJsonObject(raw: string, candidates = 5): Record<string, unknown> | null {
  let from = 0
  for (let tried = 0; tried < candidates; tried += 1) {
    const start = raw.indexOf('{', from)
    if (start === -1) return null
    const text = extractFirstJsonObject(raw.slice(start))
    if (text === null) {
      if (/^\{\s*("|\}|$)/.test(raw.slice(start))) return null
      from = start + 1
      continue
    }
    try {
      const parsed: unknown = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      // balanced but not JSON ("{1}") — try the next brace after it
    }
    from = start + text.length
  }
  return null
}

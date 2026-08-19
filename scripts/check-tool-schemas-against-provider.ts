/**
 * Send every registered agent tool schema to the real model provider and report what it refuses.
 *
 * WHY THIS EXISTS. On 2026-08-19 a top-level `allOf` on `generate_avatar` took chat down in every
 * workspace for ~10 minutes. Nothing in the repo could see it coming: the unit suites validate tool
 * schemas with ajv, which is correct — ajv IS the SDK's validator — but it is the SECOND validator a
 * schema has to pass. The provider validates it FIRST, and is stricter. ajv compiled the bad schema
 * happily; Anthropic answered `input_schema does not support oneOf, allOf, or anyOf at the top
 * level` and every turn died on its first step with zero recorded steps.
 *
 * The tool set is sent as ONE payload, so a single malformed schema fails every call in the app, not
 * just its own tool's. That is what makes this worth a real network call.
 *
 * `tool-schema-wire-contract.test.ts` encodes the rule this script discovered, so the unit suite
 * catches the known shape offline. Run this when adding or reshaping a tool schema, to catch the
 * shapes nobody has discovered yet.
 *
 *   npx tsx scripts/check-tool-schemas-against-provider.ts
 *
 * Costs a handful of cents: one minimal completion per tool, plus one with all tools attached.
 */
import { readFileSync } from 'node:fs'

import { AGENT_TOOL_DEFINITIONS } from '@/lib/agent/tool-registry'

const MODEL = 'anthropic/claude-sonnet-4.5'

function apiKey(): string {
  const fromEnv = process.env.OPENROUTER_API_KEY
  if (fromEnv) return fromEnv
  // Same fallback the rest of the local tooling uses: `.env.local` is gitignored and holds the key.
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    if (line.startsWith('OPENROUTER_API_KEY=')) {
      return line.slice('OPENROUTER_API_KEY='.length).replace(/^"|"$/g, '').trim()
    }
  }
  throw new Error('OPENROUTER_API_KEY not found in the environment or .env.local')
}

type ToolPayload = { type: 'function'; function: { name: string; description: string; parameters: unknown } }

/** The provider's verdict on one request, with the underlying message dug out of the wrapper. */
async function ask(key: string, tools: ToolPayload[]): Promise<{ ok: boolean; reason: string }> {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 16,
      messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
      tools,
    }),
  })
  const text = await response.text()
  if (response.ok) return { ok: true, reason: '' }
  // OpenRouter wraps the provider's own error; the useful sentence is inside `metadata.raw`.
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; metadata?: { raw?: string } } }
    const raw = parsed.error?.metadata?.raw
    const inner = raw ? (JSON.parse(raw) as { error?: { message?: string }; message?: string }) : undefined
    return { ok: false, reason: inner?.error?.message ?? inner?.message ?? parsed.error?.message ?? text.slice(0, 300) }
  } catch {
    return { ok: false, reason: text.slice(0, 300) }
  }
}

async function main(): Promise<void> {
  const key = apiKey()
  const tools = AGENT_TOOL_DEFINITIONS.map((definition) => ({
    type: 'function' as const,
    function: {
      name: definition.function.name,
      description: definition.function.description,
      parameters: definition.function.parameters,
    },
  }))

  console.log(`Checking ${tools.length} tool schemas against ${MODEL}\n`)
  const rejected: string[] = []

  // One at a time first: with all of them attached, the provider names only the first offender, so a
  // second bad schema would hide behind the first and reappear on the next deploy.
  for (const tool of tools) {
    const verdict = await ask(key, [tool])
    if (verdict.ok) {
      console.log(`  ok        ${tool.function.name}`)
    } else {
      rejected.push(tool.function.name)
      console.log(`  REJECTED  ${tool.function.name}\n            ${verdict.reason}`)
    }
  }

  // Then the whole set as the app actually sends it — a payload can fail for reasons no single
  // schema shows, such as a total size limit or a duplicate name.
  console.log('\nChecking the full tool set as one payload, the way the agent sends it…')
  const combined = await ask(key, tools)
  if (!combined.ok) {
    console.log(`  REJECTED  the full set\n            ${combined.reason}`)
  } else {
    console.log('  ok        the full set')
  }

  if (rejected.length > 0 || !combined.ok) {
    console.log(`\nFAILED — ${rejected.length} tool(s) rejected${combined.ok ? '' : ', and the full set was rejected'}.`)
    console.log('Do not deploy: the tool set is one payload, so this fails EVERY agent turn, not just these tools.')
    process.exit(1)
  }
  console.log('\nAll tool schemas accepted.')
}

void main()

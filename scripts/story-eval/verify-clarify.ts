#!/usr/bin/env npx tsx
/**
 * Verify the Phase-2 clarify triage: conflict → asks; aligned → silent; thin → asks.
 *   npx tsx scripts/story-eval/verify-clarify.ts
 */
import { config } from 'dotenv'
config({ path: '.env.local' })

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildClarifyPrompts } from '@/lib/ai/story-studio/prompts'
import { clarifyResponseSchema, type DramaSubgenre } from '@/types/story-studio'

async function triage(label: string, idea: string, sub: DramaSubgenre | null) {
  const { system, user } = buildClarifyPrompts('fictional_drama', idea, sub)
  let p = clarifyResponseSchema.safeParse(null)
  for (let i = 0; i < 3 && !p.success; i++) {
    const raw = await callOpenRouter(system, user, { temperature: 0.4, maxTokens: 700, timeout: 45_000, responseFormat: { type: 'json_object' } })
    p = clarifyResponseSchema.safeParse(parseAIResponse(raw))
  }
  console.log(`\n═══ ${label} ═══ (sub=${sub ?? 'none'})`)
  if (!p.success) { console.log('  parse failed'); return }
  if (p.data.questions.length === 0) { console.log('  → 0 questions (clear + aligned) ✅'); return }
  for (const q of p.data.questions) console.log(`  Q: ${q.question}\n     [${q.options.join(']  [')}]`)
}

async function main() {
  await triage('CONFLICT: revenge sub + love idea', 'A love story between two florists.', 'revenge')
  await triage('ALIGNED: revenge sub + revenge idea', 'A chef framed and fired by her mentor returns years later, unrecognized, to take his restaurant.', 'revenge')
  await triage('THIN: no sub, bare idea', 'Two people meet.', null)
  await triage('CLEAR: no sub, specific idea', 'A night-shift nurse notices the same stranger visiting a comatose patient nobody can identify, and starts investigating who they are.', null)
}
main().catch(e => { console.error(e); process.exit(1) })

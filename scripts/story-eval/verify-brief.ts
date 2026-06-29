#!/usr/bin/env npx tsx
/**
 * Verify guided-creation: the real buildBriefPrompts → LLM → briefGenerationSchema
 * path produces a valid brief, and buildBeatSheetPrompts(brief) renders the spine.
 *   npx tsx scripts/story-eval/verify-brief.ts
 */
import { config } from 'dotenv'
config({ path: '.env.local' })

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildBriefPrompts, buildBeatSheetPrompts } from '@/lib/ai/story-studio/prompts'
import { briefGenerationSchema, briefInferSchema, type Brief } from '@/types/story-studio'

async function main() {
  const idea = 'A night-shift nurse notices the same stranger visiting a comatose patient nobody can identify.'
  const { system, user } = buildBriefPrompts('fictional_drama', idea, { ending: 'twist', tone: 'tense' }, 'thriller')
  const raw = await callOpenRouter(system, user, { temperature: 0.7, maxTokens: 1200, timeout: 90_000, responseFormat: { type: 'json_object' } })
  const parsed = briefGenerationSchema.safeParse(parseAIResponse(raw))
  if (!parsed.success) {
    console.error('❌ brief failed schema:', JSON.stringify(parsed.error.issues.slice(0, 3)))
    process.exit(1)
  }
  console.log('✅ brief generated + valid:\n', JSON.stringify(parsed.data, null, 2))

  // Confirm the brief threads into the beat prompt (spine + length soft-target).
  const brief: Brief = { length: 'quick', ending: 'twist', tone: 'tense', ...parsed.data, confirmed: true }
  const { user: beatUser } = buildBeatSheetPrompts('fictional_drama', idea, 'thriller', null, brief)
  const hasSpine = beatUser.includes('CONFIRMED BRIEF') && beatUser.includes(parsed.data.logline)
  console.log(`\n✅ beat prompt carries the brief spine: ${hasSpine}`)
  console.log(`✅ length soft-target present (3–4 beats / ~30s): ${buildBeatSheetPrompts('fictional_drama', idea, 'thriller', null, brief).system.includes('3 to 4 beats')}`)

  // INFER mode (rich-paste fast path): omit ending/tone → the model reports them.
  console.log('\n── INFER mode (rich paste, no pills) ──')
  const richIdea = 'Inspector Vale boards the 11:47 to Crane\'s Hollow; Lord Ashby is found dead with no wound and a full glass of port. Three nights later the witness walks in beside her own twin — the alibi was a swap, the poison was foxglove, and Ashby was the magistrate who buried Vale\'s father\'s death as an accident.'
  const { system: iSys, user: iUser } = buildBriefPrompts('fictional_drama', richIdea, {}, 'thriller') // no ending/tone → infer
  const iRaw = await callOpenRouter(iSys, iUser, { temperature: 0.7, maxTokens: 1200, timeout: 90_000, responseFormat: { type: 'json_object' } })
  const iParsed = briefInferSchema.safeParse(parseAIResponse(iRaw))
  if (!iParsed.success) { console.error('❌ infer brief failed schema:', JSON.stringify(iParsed.error.issues.slice(0, 3))); process.exit(1) }
  console.log(`✅ inferred tone=${iParsed.data.tone}, ending=${iParsed.data.ending} (read from the story, not imposed)`)
  console.log(`   logline: ${iParsed.data.logline}`)
}
main().catch(e => { console.error(e); process.exit(1) })

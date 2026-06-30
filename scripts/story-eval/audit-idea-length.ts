#!/usr/bin/env npx tsx
/**
 * AUDIT: how does idea-text length flow through the brief gate?
 *  1) THIN one-liner → brief (should INVENT a sensible spine).
 *  2) RICH pasted story → brief, then beats WITH brief (gated) vs idea-only.
 *     Grades whether the rich story's planted specifics survive each path —
 *     i.e. does forcing a whole story through a one-logline brief FLATTEN it?
 *   npx tsx scripts/story-eval/audit-idea-length.ts
 */
import { config } from 'dotenv'
config({ path: '.env.local' })

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildBriefPrompts, buildBeatSheetPrompts } from '@/lib/ai/story-studio/prompts'
import { briefGenerationSchema, beatsResponseSchema, type Brief } from '@/types/story-studio'

async function callJson<T>(system: string, user: string, maxTokens: number): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    const raw = await callOpenRouter(system, user, { temperature: 0.7, maxTokens, timeout: 120_000, responseFormat: { type: 'json_object' } })
    const p = parseAIResponse<T>(raw)
    if (p) return p
  }
  return null
}

const THIN = 'A barista and a regular who never speaks.'

// A rich "pasted chapter" with CHECKABLE specifics: named lead, a planted prop,
// a twist, a hard fact, a specific setting.
const RICH = `
Inspector Eli Vale arrived at Crane's Hollow station as the fog swallowed the 11:47 train whole. The platform was empty but for a porter and a woman in a grey travelling coat who would not meet his eye. In his coat pocket, as always, the brass pocket-watch with the cracked face — his father's, stopped forever at 3:02.

The body was in the first-class carriage: Lord Ashby, throat unmarked, eyes open. No wound, no struggle, a full glass of port untouched on the table. The woman in grey said she had seen nothing; she had boarded at Marsh End and slept the whole way. But Vale noticed her gloves were soaked through, though it had not rained inside the train.

Over three nights Vale unpicked it: the porter's false ledger, the substituted ticket, the vial of foxglove dissolved in the port that left no mark a country doctor would find. He was certain the woman in grey was the killer — until she walked into the station house on the third night beside her own mirror image. Twins. One had poured the port at Marsh End; the other had ridden the train as an alibi, soaking her gloves in the river so the timeline would not hold. The cracked watch, Vale realised, had stopped at 3:02 the night his own father died on this same line — and Ashby had been the magistrate who called it an accident.
`.trim()

// planted specifics to check for fidelity
const SPECIFICS = ['Eli Vale (named lead)', "the brass cracked-face pocket-watch (3:02)", 'the twin-sisters twist (alibi swap)', 'the 11:47 train / Crane\'s Hollow station', 'foxglove in the port (no-mark poison)']

async function brief(idea: string, ending: string, tone: string) {
  const { system, user } = buildBriefPrompts('fictional_drama', idea, { ending, tone }, 'thriller')
  return callJson<{ logline: string; lead: Brief['lead']; setting: string }>(system, user, 1200)
}

async function beats(idea: string, b: Brief | null) {
  const { system, user } = buildBeatSheetPrompts('fictional_drama', idea, 'thriller', null, b)
  const r = await callJson<unknown>(system, user, 8192)
  const v = beatsResponseSchema.safeParse(r)
  return v.success ? v.data : null
}

async function gradeFidelity(label: string, digest: string, beatTitles: string[]) {
  const system = `You grade how faithfully a generated story outline preserves the SPECIFIC elements of a source story. Return ONLY JSON: { "kept": ["the specifics clearly present"], "lost": ["the specifics dropped or generic-ised"], "fidelity": <int 0-100>, "note": "<=25 words" }`
  const user = `SOURCE SPECIFICS (must survive):\n${SPECIFICS.map(s => `- ${s}`).join('\n')}\n\nGENERATED OUTLINE (${label}):\nDIGEST: ${digest}\nBEATS: ${beatTitles.join(' | ')}\n\nGrade fidelity.`
  return callJson<{ kept: string[]; lost: string[]; fidelity: number; note: string }>(system, user, 600)
}

async function main() {
  // 1) THIN → brief
  console.log('═══ THIN one-liner → brief ═══')
  const thinBrief = await brief(THIN, 'bittersweet', 'heartfelt')
  console.log(JSON.stringify(thinBrief, null, 2))
  console.log('→ expectation: a sensible INVENTED spine (lead/want/flaw/setting) the user can confirm/edit.\n')

  // 2) RICH → brief
  console.log('═══ RICH pasted story → brief ═══')
  const richBriefGen = await brief(RICH, 'twist', 'tense')
  console.log(JSON.stringify(richBriefGen, null, 2))
  if (!richBriefGen) { console.error('rich brief failed'); process.exit(1) }
  const richBrief: Brief = { length: 'extended', ending: 'twist', tone: 'tense', ...richBriefGen, confirmed: true }

  // 3) RICH → beats, two ways
  console.log('\n═══ RICH → beats: WITH brief (gated) vs idea-only ═══')
  const [gated, ideaOnly] = await Promise.all([beats(RICH, richBrief), beats(RICH, null)])
  const tg = gated ? gated.beats.map(b => b.title) : []
  const ti = ideaOnly ? ideaOnly.beats.map(b => b.title) : []

  const [gGated, gIdea] = await Promise.all([
    gated ? gradeFidelity('WITH brief', gated.digest, tg) : Promise.resolve(null),
    ideaOnly ? gradeFidelity('idea-only', ideaOnly.digest, ti) : Promise.resolve(null),
  ])

  console.log('\n── WITH brief (current gated path) ──')
  console.log('beats:', tg.join(' | '))
  console.log('fidelity:', gGated)
  console.log('\n── idea-only (no brief) ──')
  console.log('beats:', ti.join(' | '))
  console.log('fidelity:', gIdea)

  console.log('\n═══ VERDICT ═══')
  if (gGated && gIdea) {
    const delta = gIdea.fidelity - gGated.fidelity
    console.log(`idea-only fidelity ${gIdea.fidelity} vs gated ${gGated.fidelity} → brief path ${delta > 10 ? 'FLATTENS the rich story (−' + delta + ')' : delta < -10 ? 'IMPROVES it (+' + (-delta) + ')' : 'is comparable (' + (delta >= 0 ? '−' : '+') + Math.abs(delta) + ')'}`)
    console.log('gated lost:', gGated.lost)
  }
}
main().catch(e => { console.error(e); process.exit(1) })

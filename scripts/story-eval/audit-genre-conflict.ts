#!/usr/bin/env npx tsx
/**
 * AUDIT: conflicting signals — sub-genre says one thing, the idea says another.
 * sub_genre = revenge, idea = a pure love story. Does the pipeline (a) force
 * revenge onto it, (b) blend into a revenge-romance, or (c) follow the idea?
 * Compares revenge-sub vs no-sub on the SAME idea so the distortion is visible.
 *   npx tsx scripts/story-eval/audit-genre-conflict.ts
 */
import { config } from 'dotenv'
config({ path: '.env.local' })

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildBriefPrompts, buildBeatSheetPrompts } from '@/lib/ai/story-studio/prompts'
import { briefGenerationSchema, beatsResponseSchema, type Brief, type DramaSubgenre } from '@/types/story-studio'

async function callJson<T>(s: string, u: string, mt: number): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    const r = parseAIResponse<T>(await callOpenRouter(s, u, { temperature: 0.7, maxTokens: mt, timeout: 120_000, responseFormat: { type: 'json_object' } }))
    if (r) return r
  }
  return null
}

const IDEA = process.env.THIN ? 'A love story.' : 'A shy florist quietly falls in love with the regular who buys lilies every Friday.'

async function run(label: string, sub: DramaSubgenre | null) {
  const { system: bs, user: bu } = buildBriefPrompts('fictional_drama', IDEA, { ending: 'bittersweet', tone: 'heartfelt' }, sub)
  const g = await callJson<{ logline: string; lead: Brief['lead']; setting: string }>(bs, bu, 1200)
  if (!g) { console.log(`${label}: brief failed`); return }
  const brief: Brief = { length: 'standard', ending: 'bittersweet', tone: 'heartfelt', ...g, confirmed: true }
  const { system: ks, user: ku } = buildBeatSheetPrompts('fictional_drama', IDEA, sub, null, brief)
  const r = beatsResponseSchema.safeParse(await callJson(ks, ku, 8192))
  console.log(`\n═══ ${label} ═══`)
  console.log('LOGLINE:', g.logline)
  console.log('LEAD:', `${g.lead.name ?? '(unnamed)'} — wants: ${g.lead.wants} · flaw: ${g.lead.flaw}`)
  if (r.success) console.log('BEATS:', r.data.beats.map(b => b.title).join(' | '))
}

async function grade(loglineRevenge: string) {
  const system = `You classify how a generated story relates to two signals. Return ONLY JSON: { "skew": "revenge" | "love" | "blend", "revengeElements": ["betrayal/comeuppance/identity-reveal elements present"], "lovePreserved": <true if the core love story survives>, "note": "<=25 words" }`
  const user = `The user picked sub-genre REVENGE but the idea was a pure LOVE STORY (shy florist + Friday customer). Generated logline:\n"${loglineRevenge}"\n\nClassify.`
  return callJson<{ skew: string; revengeElements: string[]; lovePreserved: boolean; note: string }>(system, user, 500)
}

async function main() {
  console.log('IDEA (pure love story):', IDEA)
  await run('NO sub-genre (baseline)', null)
  await run('REVENGE sub-genre (conflict)', 'revenge')

  // grade the conflict case once more in isolation for a clean verdict
  const { system, user } = buildBriefPrompts('fictional_drama', IDEA, { ending: 'bittersweet', tone: 'heartfelt' }, 'revenge')
  const g = await callJson<{ logline: string }>(system, user, 1200)
  if (g) {
    console.log('\n═══ VERDICT (revenge-sub + love-idea) ═══')
    console.log(await grade(g.logline))
  }
}
main().catch(e => { console.error(e); process.exit(1) })

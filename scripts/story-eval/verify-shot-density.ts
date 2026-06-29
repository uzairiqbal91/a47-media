#!/usr/bin/env npx tsx
/**
 * Verify the shot-density fix: a BUSY scene (many distinct beats) should now split
 * into multiple shots, each with FEW internal cuts — not one over-packed clip.
 *   npx tsx scripts/story-eval/verify-shot-density.ts
 */
import { config } from 'dotenv'
config({ path: '.env.local' })

import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildStoryboardScenePrompts } from '@/lib/ai/story-studio/prompts'
import { storyboardSceneResponseSchema, type Beat } from '@/types/story-studio'

const CUT = /\d+(?:\.\d+)?\s*[–\-]\s*\d+(?:\.\d+)?\s*s/g // "0.0–2.5s" timecodes

// A deliberately busy 12s beat with MANY distinct beats (the Hans humiliation).
const beat: Beat = { beatNumber: 1, title: 'The Humiliation', vinRole: 'open_loop',
  summary: 'Hans approaches Elena with a rose; she laughs cruelly, her friends close in and shove him; the rose falls and is crushed; he flees through the door.',
  emotionalIntensity: 8, mood: 'cruel humiliation, rising shame', durationSec: 12 }
const scene = {
  sceneNumber: 1,
  description: 'A rooftop party at dusk. Hans, shabby, steps toward Elena and her wealthy friends, a single rose extended. Elena laughs; a friend shoves him; the rose falls and a heel crushes it; Hans flees through the rooftop door.',
  scriptText: 'You don\'t belong here.',
}

async function main() {
  const { system, user } = buildStoryboardScenePrompts('fictional_drama', 'A revenge drama about a humiliated outsider.', scene, beat, [], 'revenge', null, 'cinematic', null, true)
  const raw = await callOpenRouter(system, user, { temperature: 0.7, maxTokens: 4096, timeout: 120_000, responseFormat: { type: 'json_object' } })
  const parsed = parseAIResponse(raw) as { shots?: Array<Record<string, unknown>> } | null
  // mirror the production route: clamp small duration overshoots instead of failing
  for (const s of parsed?.shots ?? []) {
    if (typeof s.durationSec === 'number') s.durationSec = Math.round(Math.min(15, Math.max(4, s.durationSec)))
  }
  const v = storyboardSceneResponseSchema.safeParse(parsed)
  if (!v.success) { console.error('parse failed', JSON.stringify(v.error.issues.slice(0,2))); process.exit(1) }
  const shots = v.data.shots
  console.log(`BUSY 12s scene → ${shots.length} shot(s):`)
  for (const s of shots) {
    const cuts = (s.videoPrompt.match(CUT) || []).length
    console.log(`  Shot ${s.shotNumber}: ${s.durationSec}s · ${cuts} internal cut-points · "${s.videoPrompt.slice(0, 70)}…"`)
  }
  const maxCuts = Math.max(...shots.map(s => (s.videoPrompt.match(CUT) || []).length))
  console.log(`\n→ ${shots.length} shots, max ${maxCuts} cuts/shot. Goal: split into ≥2 shots, ≤~3 cuts each (was 1 shot / 7 cuts).`)
}
main().catch(e => { console.error(e); process.exit(1) })

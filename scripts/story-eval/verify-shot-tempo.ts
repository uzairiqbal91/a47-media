#!/usr/bin/env npx tsx
/**
 * Emotion-VISUALS verification: does emotionalIntensity actually move shot tempo?
 * Isolates the variable — same scene + same budget, varying ONLY emotionalIntensity
 * across the four shotTempoGuidance bands (2 long · 5 moderate · 8 high · 10 peak),
 * 3x each — through the REAL buildStoryboardScenePrompts. Measures shots/scene, avg
 * shot duration, and montage (timecoded cut-list) rate. Expected: low → few long
 * shots, no montage; high → more short shots + montage.
 *
 *   npx tsx scripts/story-eval/verify-shot-tempo.ts
 */
import { config } from 'dotenv'
config({ path: '.env.local' })

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildStoryboardScenePrompts } from '@/lib/ai/story-studio/prompts'
import { storyboardSceneResponseSchema, type Beat } from '@/types/story-studio'

const GENRE = 'fictional_drama' as const
const SUBGENRE = 'revenge' as const
const REPEATS = 3
const BUDGET = 20 // fixed scene budget (s) so only intensity varies
const LEVELS = [2, 5, 8, 10]
const MONTAGE = /\d+(?:\.\d+)?\s*[–\-]\s*\d+(?:\.\d+)?\s*s/ // "0.0–0.6s" timecode

const digest = JSON.parse(readFileSync(resolve(__dirname, 'frozen-beats.json'), 'utf8')).digest as string
// Fixed, intensity-agnostic scene so the only thing that changes is emotionalIntensity.
const SCENE = {
  sceneNumber: 1,
  description: 'Two rival chefs face each other across a steel kitchen pass under studio lights. One plates a dessert with precise hands; the other watches, jaw tight. Judges sit beyond the pass.',
  scriptText: '',
}

async function shotsFor(intensity: number): Promise<{ shots: number; avgDur: number; montage: boolean } | null> {
  const beat: Beat = { beatNumber: 1, title: 'Face-off', summary: SCENE.description, vinRole: 'escalation', emotionalIntensity: intensity, durationSec: BUDGET }
  const { system, user } = buildStoryboardScenePrompts(GENRE, digest, SCENE, beat, [], SUBGENRE, null, null)
  for (let i = 0; i < 3; i++) {
    const raw = await callOpenRouter(system, user, { temperature: 0.7, maxTokens: 2048, timeout: 120_000, responseFormat: { type: 'json_object' } })
    const v = storyboardSceneResponseSchema.safeParse(parseAIResponse(raw))
    if (v.success) {
      const durs = v.data.shots.map(s => s.durationSec)
      return {
        shots: durs.length,
        avgDur: durs.reduce((a, b) => a + b, 0) / durs.length,
        montage: v.data.shots.some(s => MONTAGE.test(s.videoPrompt)),
      }
    }
  }
  return null
}

async function main() {
  console.log(`Shot-tempo verification — fixed scene, budget ${BUDGET}s, ${REPEATS}x per level\n`)
  const rows: string[] = ['| intensity | band | avg #shots | avg shot dur (s) | montage rate |', '|---|---|---|---|---|']
  for (const lvl of LEVELS) {
    const runs = (await Promise.all(Array.from({ length: REPEATS }, () => shotsFor(lvl)))).filter(Boolean) as NonNullable<Awaited<ReturnType<typeof shotsFor>>>[]
    const band = lvl <= 3 ? 'long (10-15s)' : lvl <= 6 ? 'moderate (5-8s)' : lvl <= 9 ? 'high (4-5s)' : 'peak (4s montage)'
    const avgShots = runs.reduce((a, r) => a + r.shots, 0) / runs.length
    const avgDur = runs.reduce((a, r) => a + r.avgDur, 0) / runs.length
    const montageRate = runs.filter(r => r.montage).length / runs.length
    rows.push(`| ${lvl} | ${band} | ${avgShots.toFixed(1)} | ${avgDur.toFixed(1)} | ${Math.round(montageRate * 100)}% |`)
    console.log(`  intensity ${lvl} (${band}): ${avgShots.toFixed(1)} shots, ${avgDur.toFixed(1)}s avg, montage ${Math.round(montageRate * 100)}%`)
  }
  console.log('\n' + rows.join('\n'))
}
main().catch(e => { console.error(e); process.exit(1) })

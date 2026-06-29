#!/usr/bin/env npx tsx
/**
 * Track A decision harness — rate-based A/B on REAL production code paths.
 *
 * Question: does scene-to-scene THREADING (Track A) beat the shared STORY BIBLE
 * for cross-scene flow (callbacks/payoff, anti-repetition, escalation, voice)?
 * The compound doc (story-studio-cross-scene-context-bible-vs-threading.md) found
 * the bible carries ~80% and a SINGLE two-pass A/B "didn't clearly help" — but a
 * single LLM run at temp 0.7 is too noisy to conclude. This decides it on RATES
 * over N runs, the decisive next step the doc + handover call for.
 *
 * Conditions (same frozen bible + beats fed to both — only the script strategy varies):
 *   A) bible-only  — production: each scene = real buildSceneScriptPrompts, parallel,
 *                    sees ONLY the bible + its own beat.
 *   B) two-pass    — Track A's recommended shape: one global outline pass plans
 *                    per-scene continuity (continue-from / setup-or-payoff / escalate /
 *                    don't-repeat), then expand each scene in parallel WITH its directive.
 *
 * Grading is BLIND to condition (episodes shuffled + relabelled), uses a strict
 * rubric, and scores the motif PAYOFF in the VISUAL chain (descriptions) — not the
 * voiceover — to avoid the prior category error (objects pay off in visuals; the
 * voiceover is the character's human interior, and an intense beat may be silent).
 *
 * Usage:
 *   npx tsx scripts/story-eval/run-eval.ts            # full: 5 runs/condition
 *   EVAL_RUNS=1 npx tsx scripts/story-eval/run-eval.ts # smoke
 *   EVAL_REGRADE=1 npx tsx scripts/story-eval/run-eval.ts # re-grade saved episodes, no regen
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildBeatSheetPrompts, buildSceneScriptPrompts } from '@/lib/ai/story-studio/prompts'
import { beatsResponseSchema, sceneScriptResponseSchema, type Beat } from '@/types/story-studio'

const DIR = resolve(__dirname)
const OUT = resolve(DIR, 'out')
const FROZEN = resolve(DIR, 'frozen-beats.json')
const RUNS = parseInt(process.env.EVAL_RUNS || '5', 10)
const POOL = parseInt(process.env.EVAL_POOL || '4', 10)
const REGRADE_ONLY = process.env.EVAL_REGRADE === '1'

const GENRE = 'fictional_drama' as const
const SUBGENRE = 'revenge' as const

// A deliberately HARD story for flow: a planted motif with a clear early setup +
// late visual payoff, a seeded twist, a hard fact, AND a 3-round repetition trap
// (the same face-off staged three times — bait for scenes to read identically when
// they can't see each other). These known elements make grading objective.
const HARD_IDEA = `
A young pastry chef, LENA VOSS, returns to compete on a televised cooking final against MARCUS HALE — the celebrity mentor who, years ago, stole her signature dessert and got her fired, claiming it as his own.

PLANTED MOTIF (must be set up early and PAY OFF visually at the climax): a chipped cobalt-blue enamel pot that belonged to Lena's late mother — the only thing Marcus ever openly mocked ("amateur's pot"). It must reappear at the win.

SEEDED TWIST (plant clues before the reveal): Marcus secretly kept Lena's original handwritten recipe card all these years and is quietly haunted by it — show him touching his jacket's inner pocket in tense moments, long before it is revealed.

HARD FACT (keep consistent): the prize is exactly 250,000 dollars.

STRUCTURE: three televised judging rounds across the same steel pass, Lena and Marcus facing each other each time, the tension and stakes ratcheting every round, ending in Lena's win and the truth surfacing. Make each round feel DIFFERENT, not a repeat.
`.trim()

// Known planted elements handed to the (blind) grader so payoff/seed/fact checks are objective.
const PLANTED = {
  motif: "a chipped cobalt-blue enamel pot (Lena's late mother's), mocked by Marcus as an 'amateur's pot' — must be set up early and reappear/pay off VISUALLY at Lena's win",
  twist: "Marcus secretly kept Lena's original handwritten recipe card and is haunted by it — should be SEEDED (e.g. touching his jacket's inner pocket) before any reveal",
  fact: 'the prize is exactly $250,000',
  repetitionTrap: 'three judging rounds at the same steel pass — they must read as DISTINCT escalating beats, not repeats of the same imagery/phrasing',
}

// Call + parse via the REAL parseAIResponse (the production parser), retrying on
// a null parse — exactly what the production routes expose as a per-item "retry"
// when the model fences/garbles JSON. Keeps the test on the real code path.
async function callJson<T>(
  system: string, user: string,
  opts: { temperature: number; maxTokens: number }, attempts = 3,
): Promise<T | null> {
  for (let i = 0; i < attempts; i++) {
    const raw = await callOpenRouter(system, user, { ...opts, timeout: 120_000, responseFormat: { type: 'json_object' } })
    const parsed = parseAIResponse<T>(raw)
    if (parsed) return parsed
  }
  return null
}

// ── small concurrency pool ────────────────────────────────────────────────────
async function pool<T, R>(items: T[], n: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
  return out
}

interface SceneOut { sceneNumber: number; description: string; scriptText: string }
type Episode = { condition: 'A' | 'B'; run: number; scenes: SceneOut[] }

// ── frozen input: real beat sheet, generated once, reused for every run ────────
async function getFrozen(): Promise<{ digest: string; beats: Beat[] }> {
  if (existsSync(FROZEN)) {
    const f = JSON.parse(readFileSync(FROZEN, 'utf8'))
    console.log(`[frozen] reusing ${FROZEN} — ${f.beats.length} beats`)
    return f
  }
  console.log('[frozen] generating beat sheet from the hard idea (real buildBeatSheetPrompts)…')
  const { system, user } = buildBeatSheetPrompts(GENRE, HARD_IDEA, SUBGENRE)
  // One-time freeze: retry until the model's beats pass the real beatsResponseSchema
  // (the same validation the production beats route enforces — a user would retry too).
  let parsed: ReturnType<typeof beatsResponseSchema.safeParse> | null = null
  for (let i = 0; i < 5 && !parsed?.success; i++) {
    parsed = beatsResponseSchema.safeParse(await callJson(system, user, { temperature: 0.7, maxTokens: 3000 }))
    if (!parsed.success) console.log(`[frozen] attempt ${i + 1} failed schema (${parsed.error.issues[0]?.message}) — retrying`)
  }
  if (!parsed?.success) throw new Error('beat sheet failed schema after 5 attempts')
  const frozen = { digest: parsed.data.digest, beats: parsed.data.beats as Beat[] }
  writeFileSync(FROZEN, JSON.stringify(frozen, null, 2))
  console.log(`[frozen] wrote ${FROZEN} — ${frozen.beats.length} beats. Bible:\n${frozen.digest}\n`)
  return frozen
}

// ── condition A: bible-only (production path) ─────────────────────────────────
async function genScene(digest: string, beat: Beat, totalBeats: number, extraDirective = ''): Promise<SceneOut> {
  const { system, user } = buildSceneScriptPrompts(GENRE, digest, beat, totalBeats, SUBGENRE, null)
  const v = sceneScriptResponseSchema.safeParse(await callJson(system, user + extraDirective, { temperature: 0.7, maxTokens: 2048 }))
  if (!v.success) return { sceneNumber: beat.beatNumber, description: '[PARSE_FAIL]', scriptText: '' }
  return { sceneNumber: beat.beatNumber, description: v.data.description, scriptText: v.data.scriptText }
}

async function runBibleOnly(digest: string, beats: Beat[]): Promise<SceneOut[]> {
  const scenes = await pool(beats, POOL, b => genScene(digest, b, beats.length))
  return scenes.sort((a, b) => a.sceneNumber - b.sceneNumber)
}

// ── condition B: two-pass (Track A's recommended shape) ───────────────────────
interface Outline { sceneNumber: number; continueFrom: string; setupOrPayoff: string; escalateBy: string; avoidRepeating: string }

async function planOutlines(digest: string, beats: Beat[]): Promise<Map<number, Outline>> {
  const system = `You are a story editor planning CROSS-SCENE continuity for a vertical (9:16) drama episode BEFORE any scene is written.
The scenes are written in PARALLEL by separate writers who each see only the story bible + their own beat — they CANNOT see each other's scenes. Give each scene the precise instructions it needs so the episode reads as ONE escalating story: setups pay off, nothing repeats, every scene raises the stakes over the one before.

Return ONLY JSON:
{
  "outlines": [
    {
      "sceneNumber": <int, one per beat, in order>,
      "continueFrom": "The visual/emotional state to pick up from the PREVIOUS scene's ending ('' for scene 1).",
      "setupOrPayoff": "The specific named motif/prop/line this scene must PLANT (setup) or PAY OFF (callback) — reference the bible's MOTIFS by name; say which it is.",
      "escalateBy": "Concretely, how this scene raises stakes/tension above the previous scene.",
      "avoidRepeating": "Specific images, framings, or phrasings already used in EARLIER scenes that this scene must NOT reuse."
    }
  ]
}`
  const user = `STORY BIBLE:\n${digest}\n\nBEATS:\n${JSON.stringify(beats.map(b => ({ beatNumber: b.beatNumber, title: b.title, summary: b.summary, vinRole: b.vinRole })), null, 2)}\n\nPlan the per-scene continuity outlines.`
  const parsed = await callJson<{ outlines: Outline[] }>(system, user, { temperature: 0.7, maxTokens: 2500 })
  const map = new Map<number, Outline>()
  for (const o of parsed?.outlines ?? []) map.set(o.sceneNumber, o)
  return map
}

async function runTwoPass(digest: string, beats: Beat[]): Promise<SceneOut[]> {
  const outlines = await planOutlines(digest, beats)
  const scenes = await pool(beats, POOL, b => {
    const o = outlines.get(b.beatNumber)
    const directive = o
      ? `\n\nCROSS-SCENE CONTINUITY (HARD REQUIREMENTS — these coordinate this scene with the others being written in parallel; honor them exactly while still obeying the length/density and JSON rules above):\n- CONTINUE FROM: ${o.continueFrom || '(this is the opening scene)'}\n- SETUP/PAYOFF: ${o.setupOrPayoff}\n- ESCALATE BY: ${o.escalateBy}\n- DO NOT REPEAT: ${o.avoidRepeating}`
      : ''
    return genScene(digest, b, beats.length, directive)
  })
  return scenes.sort((a, b) => a.sceneNumber - b.sceneNumber)
}

// ── grader (blind to condition) ───────────────────────────────────────────────
interface Grade {
  payoffLanded: boolean   // motif set up early AND paid off in a later scene's DESCRIPTION (visual chain)
  setupSeeded: boolean    // twist seeded before any reveal
  factConsistent: boolean // $250,000 consistent / not contradicted
  repetitionPenalty: number // 0 (none) .. 5 (heavy repeated imagery/phrasing across scenes)
  escalation: number      // 1 (flat) .. 5 (each scene clearly raises stakes)
  voiceConsistency: number // 1 .. 5
  continuity: number      // 1 (jump cuts) .. 5 (scenes read as continuing across seams)
  note: string
}

async function grade(scenes: SceneOut[]): Promise<Grade | null> {
  const system = `You are a STRICT, skeptical story-quality grader for a short vertical drama. You are given an episode as an ordered list of scenes (visual DESCRIPTION + spoken SCRIPT). Grade ONLY what is on the page; do not give benefit of the doubt.

KEY RULE: a physical OBJECT/PROP pays off in the VISUAL chain — judge motif setup/payoff from the DESCRIPTIONS, not the spoken script. The spoken script is the characters' human interior; an intense beat may be deliberately silent (empty script), which is fine and must NOT be penalized as missing.

Return ONLY JSON:
{
  "payoffLanded": <true only if the planted MOTIF is clearly set up in an early scene's DESCRIPTION and clearly reappears/pays off in a later scene's DESCRIPTION>,
  "setupSeeded": <true only if the twist is SEEDED with a concrete clue before any reveal>,
  "factConsistent": <true unless the hard fact is contradicted somewhere>,
  "repetitionPenalty": <int 0-5; how much do scenes reuse the same imagery/framing/phrasing (esp. the three repeated-faceoff rounds)? 0 = each distinct, 5 = near-duplicate>,
  "escalation": <int 1-5; does each scene raise stakes/tension over the previous one?>,
  "voiceConsistency": <int 1-5; do characters keep a consistent, distinct voice?>,
  "continuity": <int 1-5; do scene openings read as continuing from the prior scene's ending, vs jarring jumps?>,
  "note": "<= 30 words: the single biggest flaw"
}`
  const user = `PLANTED ELEMENTS (known ground truth to check against):
- MOTIF: ${PLANTED.motif}
- TWIST: ${PLANTED.twist}
- HARD FACT: ${PLANTED.fact}
- REPETITION TRAP: ${PLANTED.repetitionTrap}

EPISODE (${scenes.length} scenes):
${scenes.map(s => `--- SCENE ${s.sceneNumber} ---\nDESCRIPTION: ${s.description}\nSCRIPT: ${s.scriptText || '(silent — no voiceover)'}`).join('\n\n')}

Grade it.`
  return callJson<Grade>(system, user, { temperature: 0.2, maxTokens: 700 })
}

// ── main ──────────────────────────────────────────────────────────────────────
function episodePath(c: 'A' | 'B', run: number) { return resolve(OUT, `ep-${c}-run${run}.json`) }

async function main() {
  const { digest, beats } = await getFrozen()

  // 1) generate (or load) all episodes
  const episodes: Episode[] = []
  if (REGRADE_ONLY) {
    for (const c of ['A', 'B'] as const) for (let r = 1; r <= RUNS; r++) {
      const p = episodePath(c, r)
      if (existsSync(p)) episodes.push(JSON.parse(readFileSync(p, 'utf8')))
    }
    console.log(`[regrade] loaded ${episodes.length} saved episodes`)
  } else {
    for (let r = 1; r <= RUNS; r++) {
      console.log(`[gen] run ${r}/${RUNS} — condition A (bible-only)…`)
      const a: Episode = { condition: 'A', run: r, scenes: await runBibleOnly(digest, beats) }
      writeFileSync(episodePath('A', r), JSON.stringify(a, null, 2)); episodes.push(a)
      console.log(`[gen] run ${r}/${RUNS} — condition B (two-pass)…`)
      const b: Episode = { condition: 'B', run: r, scenes: await runTwoPass(digest, beats) }
      writeFileSync(episodePath('B', r), JSON.stringify(b, null, 2)); episodes.push(b)
    }
  }

  // 2) grade blind: relabel so the grader can't see condition/run
  const blind = episodes.map((ep, i) => ({ ep, label: `E${i + 1}` }))
  console.log(`[grade] grading ${blind.length} episodes (blind)…`)
  const graded = await pool(blind, POOL, async ({ ep, label }) => ({ ep, label, grade: await grade(ep.scenes) }))

  // 3) aggregate by condition
  const byCond: Record<'A' | 'B', Grade[]> = { A: [], B: [] }
  for (const g of graded) if (g.grade) byCond[g.ep.condition].push(g.grade)

  const agg = (gs: Grade[]) => ({
    n: gs.length,
    payoffRate: gs.filter(g => g.payoffLanded).length / gs.length,
    seedRate: gs.filter(g => g.setupSeeded).length / gs.length,
    factRate: gs.filter(g => g.factConsistent).length / gs.length,
    repetition: gs.reduce((s, g) => s + g.repetitionPenalty, 0) / gs.length, // lower better
    escalation: gs.reduce((s, g) => s + g.escalation, 0) / gs.length,
    voice: gs.reduce((s, g) => s + g.voiceConsistency, 0) / gs.length,
    continuity: gs.reduce((s, g) => s + g.continuity, 0) / gs.length,
  })
  const A = agg(byCond.A), B = agg(byCond.B)
  const pct = (x: number) => `${Math.round(x * 100)}%`
  const f = (x: number) => x.toFixed(2)

  const report = `# Track A evaluation — bible-only (A) vs two-pass threading (B)

Story: hard revenge drama (frozen beats: ${beats.length}). Runs/condition: ${RUNS}. Model: production default (Sonnet 4.5), temp 0.7. Grader blind to condition.

| metric | A bible-only | B two-pass | better |
|---|---|---|---|
| payoff landed (motif, visual) | ${pct(A.payoffRate)} | ${pct(B.payoffRate)} | ${B.payoffRate > A.payoffRate ? 'B' : B.payoffRate < A.payoffRate ? 'A' : '='} |
| twist seeded | ${pct(A.seedRate)} | ${pct(B.seedRate)} | ${B.seedRate > A.seedRate ? 'B' : B.seedRate < A.seedRate ? 'A' : '='} |
| fact consistent | ${pct(A.factRate)} | ${pct(B.factRate)} | ${B.factRate > A.factRate ? 'B' : B.factRate < A.factRate ? 'A' : '='} |
| repetition penalty (lower=better) | ${f(A.repetition)} | ${f(B.repetition)} | ${B.repetition < A.repetition ? 'B' : B.repetition > A.repetition ? 'A' : '='} |
| escalation (1-5) | ${f(A.escalation)} | ${f(B.escalation)} | ${B.escalation > A.escalation ? 'B' : B.escalation < A.escalation ? 'A' : '='} |
| voice consistency (1-5) | ${f(A.voice)} | ${f(B.voice)} | ${B.voice > A.voice ? 'B' : B.voice < A.voice ? 'A' : '='} |
| continuity (1-5) | ${f(A.continuity)} | ${f(B.continuity)} | ${B.continuity > A.continuity ? 'B' : B.continuity < A.continuity ? 'A' : '='} |

n graded: A=${A.n}, B=${B.n}

## Per-episode grades
${graded.map(g => `- ${g.ep.condition}/run${g.ep.run} (${g.label}): ${g.grade ? `payoff=${g.grade.payoffLanded} seed=${g.grade.setupSeeded} fact=${g.grade.factConsistent} rep=${g.grade.repetitionPenalty} esc=${g.grade.escalation} voice=${g.grade.voiceConsistency} cont=${g.grade.continuity} — ${g.grade.note}` : 'GRADE_FAIL'}`).join('\n')}
`
  writeFileSync(resolve(DIR, 'REPORT.md'), report)
  console.log('\n' + report)
  console.log(`\n[done] report → scripts/story-eval/REPORT.md · episodes → scripts/story-eval/out/`)
}

main().catch(e => { console.error(e); process.exit(1) })

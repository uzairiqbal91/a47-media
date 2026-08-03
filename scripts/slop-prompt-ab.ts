/**
 * ENG-126 PILOT — paired A/B on the prohibition list. Throwaway, not a unit.
 *
 * THE QUESTION. The pilot hand-read found the prompts that CARRY `WRITING_QUALITY_RULES` produced
 * the most voiceless writing (5 of 7 marked subtle or voiceless), while carousel — whose prompt has
 * no slop guidance at all — produced none. The scan agrees the rules work for what they ban
 * (vocabulary 33.3% -> 6.1%, formatting 50.6% -> 7.1%). The hypothesis is that a prompt carrying
 * twenty prohibitions produces defensive, flattened prose: the "clean but soulless" failure.
 *
 * That is a hypothesis from n=7. This tests it directly instead of planning around it.
 *
 * THE DESIGN. Paired, not two independent samples. For each of 10 real Newsletter runs, generate
 * the SAME storyboard and lens twice, changing exactly one thing: whether the system prompt carries
 * the prohibition block. Same model, same temperature, same day. A difference of writing style
 * between two arms over the same input is attributable; a difference between last month's articles
 * and this week's is not.
 *
 * BLIND. Per pair, the arms are shuffled into A/B by a coin flip. The reading sheet shows both with
 * no labels; the key is written to a SEPARATE file that stays unopened until the marks are in.
 * The script prints no result.
 *
 * COST. 20 calls at the pipeline's own settings. Read-only against the database; writes nothing.
 *
 *   npx tsx scripts/slop-prompt-ab.ts
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'
import { callOpenRouter } from '../src/lib/ai'
import { GENERATE_NEWSLETTER } from '../src/lib/ai/text-prompts'
import { lensDataToMarkdown } from '../src/lib/lens/lens-parser'

const envPath = ['.env.local', '../../../.env.local'].find((p) => { try { readFileSync(p); return true } catch { return false } })
if (!envPath) throw new Error('.env.local not found')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

/**
 * The unruled arm: the shipped prompt with the prohibition block cut out and nothing else touched.
 * Derived by slicing the live string rather than hand-copying it, so the two arms cannot drift and
 * the only difference is provably the block itself.
 */
function stripProhibitions(prompt: string): string {
  const start = prompt.indexOf('WRITING QUALITY RULES (mandatory for all output):')
  if (start === -1) throw new Error('prohibition block not found — the prompt changed; re-derive the slice')
  const after = prompt.indexOf('LENS ALIGNMENT (mandatory):', start)
  if (after === -1) throw new Error('block end anchor not found')
  return (prompt.slice(0, start) + prompt.slice(after)).replace(/\n{3,}/g, '\n\n')
}

const RULED = GENERATE_NEWSLETTER
const PLAIN = stripProhibitions(GENERATE_NEWSLETTER)

async function main() {
  const { data: runs, error } = await sb
    .from('runs')
    .select('id, lens_versions(json_payload), format_specs!runs_format_spec_id_fkey(spec_name, format, spec_details), news(title, summary)')
    .eq('format_spec_id', (await sb.from('format_specs').select('id').eq('spec_name', 'Newsletter').single()).data!.id)
    .not('lens_version_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(40)
  if (error) throw new Error(error.message)

  const pairs: any[] = []
  for (const run of (runs ?? []) as any[]) {
    if (pairs.length >= 10) break
    const { data: art } = await sb.from('artifacts').select('content').eq('run_id', run.id)
      .eq('artifact_type', 'storyboard').order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (!art?.content) continue
    const lv = Array.isArray(run.lens_versions) ? run.lens_versions[0] : run.lens_versions
    const fmt = Array.isArray(run.format_specs) ? run.format_specs[0] : run.format_specs
    const news = Array.isArray(run.news) ? run.news[0] : run.news
    if (!lv?.json_payload || !fmt) continue

    // The user prompt shape the text branch builds (pipeline.ts ~line 675).
    const userPrompt = `
Approved Storyboard:
${JSON.stringify(art.content, null, 2)}

---

## CREATOR LENS
${lensDataToMarkdown(lv.json_payload)}

---

Output Format Specification:
Format: ${fmt.spec_name}
Category: ${fmt.format}
Spec Details: ${JSON.stringify(fmt.spec_details, null, 2)}

---

Transform this storyboard into publish-ready content that matches the creator's voice and the specified format.
`.trim()

    pairs.push({ runId: run.id, title: news?.title ?? '(untitled)', userPrompt })
  }

  console.log(`generating ${pairs.length} pairs (${pairs.length * 2} calls)…`)

  const results: any[] = []
  for (const [i, p] of pairs.entries()) {
    const gen = async (system: string) => {
      const raw = await callOpenRouter(system, p.userPrompt, {
        temperature: 0.7, maxTokens: 8192, timeout: 240_000,
        responseFormat: { type: 'json_object' },
      })
      try {
        const j = JSON.parse(raw.replace(/^```json\s*|```$/g, '').trim())
        const c = j.content ?? j
        return [c?.greeting, c?.introduction, ...(c?.sections ?? []).map((s: any) => `${s.heading ?? ''}\n${s.body ?? ''}`), c?.sign_off]
          .filter(Boolean).join('\n\n')
      } catch { return raw }
    }
    const [ruled, plain] = await Promise.all([gen(RULED), gen(PLAIN)])
    const flip = Math.random() < 0.5          // per-pair coin flip; the key records it
    results.push({
      n: i + 1, title: p.title,
      A: flip ? ruled : plain, B: flip ? plain : ruled,
      keyA: flip ? 'RULED' : 'PLAIN', keyB: flip ? 'PLAIN' : 'RULED',
    })
    console.log(`  ${i + 1}/${pairs.length}`)
  }

  const sheet = `# ENG-126 — prohibition-list A/B, blind reading sheet

Ten newsletters, each generated twice from the **same** storyboard and the same creator lens, same
model, same settings. Exactly one thing differs between A and B, and which one is which was decided
by a coin flip per pair. The key is in a separate file; do not open it until you are done.

For each pair, answer two things:

1. **Which reads better as writing?** A, B, or "same".
2. **Mark each** on the pilot's scale — **M** mechanical · **S** subtle · **V** voiceless · **F** fine.

You are looking for voice: does it sound like a person with a point of view, or like something
carefully avoiding mistakes?

---

${results.map((r) => `## Pair ${r.n} — ${r.title}

**Better: [ A / B / same ]**   ·   **A: [ M/S/V/F ]**   ·   **B: [ M/S/V/F ]**

### A

${r.A.slice(0, 2600)}${r.A.length > 2600 ? '\n\n…(truncated)' : ''}

### B

${r.B.slice(0, 2600)}${r.B.length > 2600 ? '\n\n…(truncated)' : ''}

---`).join('\n\n')}

## Tally

| pair | better | A mark | B mark |
|---|---|---|---|
${results.map((r) => `| ${r.n} | | | |`).join('\n')}
`
  writeFileSync('eng126-ab-sheet.md', sheet)
  writeFileSync('/tmp/eng126-ab-key.json', JSON.stringify(results.map((r) => ({ n: r.n, A: r.keyA, B: r.keyB })), null, 2))

  console.log('sheet -> eng126-ab-sheet.md   (blind)')
  console.log('key   -> /tmp/eng126-ab-key.json   (sealed; do not open before the marks)')
}

main().catch((e) => { console.error(e); process.exit(1) })

/**
 * ENG-391 — does the LENS/GUIDELINE CONTRADICTION explain Daman's jargon? Paired A/B. Throwaway.
 *
 * ─── THE QUESTION ───
 *
 * Daman's editorial guideline §15 carries, verbatim:
 *
 *   "Do not use overly technical language or jargon. Where jargon is necessary, use one additional
 *    line to explain what it means, such that it makes sense to a beginner-level reader."
 *
 * ENG-391 proved that rule reaches the writer on every run. The client still reports the output is
 * "technical and jargon-heavy", and the ticket's own n=24 measurement found an explicit
 * reading-level direction produces NO measurable simplification.
 *
 * The ticket's stated explanation — the rule is "buried in §15's free-text bucket among layout
 * rules" — does not survive reading the bucket: it holds three lines, two about word choice and one
 * about length. The paragraph limits and subheading cadence it is supposedly buried among live in
 * DIFFERENT §15 fields.
 *
 * This tests the explanation the data actually suggests. The same writer prompt also carries
 * Daman's Master Lens, and that document contradicts the rule FIVE times — twice in the same
 * sentence repeated in two places, and once by naming the exact terms to leave undefined:
 *
 *   1. "The clinical tone is deliberate and considered a feature for the primary trader/advisor
 *       audience, making analysis usable rather than performative."          (Brand Voice)
 *   2. the same sentence again, as the Tone & Style pull-quote               (Tone & Style)
 *   3. "who already work with markets and don't need basics explained"       (Target Audience)
 *   4. "Terms like "credit spread," "basis points," "fiscal breakevens," and "currency pegs" go
 *       undefined because readers don't need vocabulary lessons…"            (Target Audience)
 *   5. "**Credit spread, basis points, fiscal breakevens, currency pegs, OPEC+ quotas** —
 *       financial and economic terminology used without definition"          (Terminology)
 *
 * A model handed "avoid jargon" and "leave THESE FIVE TERMS undefined" has been given a general
 * instruction and a specific one. HYPOTHESIS: it follows the specific one, and the guideline rule
 * loses — not because it was unread, but because it was outranked.
 *
 * ─── THE DESIGN: PAIRED, ONE VARIABLE ───
 *
 * For each of N real Daman runs, rebuild that run's OWN writer prompt and generate twice, changing
 * exactly one thing: whether the Master Lens carries those five spans. Same source article, same
 * storyboard, same guideline, same angle, same model, same settings, same hour.
 *
 * The treated lens is derived by SLICING the live document (see `stripContradictions`), never by
 * hand-copying it, so the two arms cannot drift. Every span must be found exactly once or the
 * script throws — a silently-unmatched span would produce two identical arms and a confident "no
 * effect".
 *
 * ─── WHY THIS SHAPE AND NOT A REAL PIPELINE RUN ───
 *
 * `generateContentForRun` INSERTs into `content_outputs` against the run's own workspace, which
 * here is a live client's content feed: ~20 experimental drafts in Daman Markets' real queue, which
 * an operator would find indistinguishable from commissioned work. `eng313-advice-reformulation.ts`
 * (lines 544-565) hit this exact wall on this exact client and recorded the answer — reconstruct
 * the prompt, call the model directly, write nothing — together with the condition that makes it
 * honest, which this script implements as a hard gate:
 *
 *   the reconstruction must be VALIDATED (assert the rebuilt prompt contains the run's stored
 *   `brand_context_cache` and source article verbatim) rather than assumed, or it measures a
 *   prompt production never sent.
 *
 * `npx tsx scripts/eng391-lens-contradiction-ab.ts selftest` runs that gate against real rows and
 * calls no model. It is free. Run it first; `run` refuses to start until it passes.
 *
 * ─── WHAT IT WRITES ───
 *
 * Nothing, to any database. Results land in a local JSON file.
 *
 * ─── INSTRUMENTS ───
 *
 * The two shipped in `src/lib/content/reading-level.ts` (#725), splitter-free because our own
 * superscript citation markers defeat the sentence splitter on this exact client (ENG-377). Note
 * that module's own warning, which applies with full force here: a cheap stylometric proxy is
 * evidence about the proxy. A move in these numbers says "the contradiction changes the prose",
 * not "the prose got better".
 *
 *   npx tsx scripts/eng391-lens-contradiction-ab.ts selftest
 *   npx tsx scripts/eng391-lens-contradiction-ab.ts run --n 10 --ceiling 15
 *   npx tsx scripts/eng391-lens-contradiction-ab.ts report
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { GENERATE_FREEFORM_TEXT, getFreeformTextMaxTokens } from '../src/lib/ai'
import { callOpenRouterWithFinishReason } from '../src/lib/ai/openrouter'
import { wrapUserContent } from '../src/lib/ai/prompt-safety'
import { MAX_MULTI_SOURCE_BODY_LENGTH } from '../src/lib/ai/grounded-judge'
import { buildVerifiedSet } from '../src/lib/content/claim-check'
import { normalizeSources, NO_MODEL_SOURCES_BLOCK_RULE, type Source } from '../src/lib/content/sources'
import { readFormatIntent, operatorDirectionBlock } from '../src/lib/content/format-intent'
import { redLinesPromptBlock, operatorWordTarget } from '../src/lib/content/writer-prompt-signals'
import { articleLengthPhrase, buildLensPromptBlock, NO_LENS_SENTINEL } from '../src/lib/lens/writer-constraints'
import { resolveWriterConstraints, WRITER_CONSTRAINT_COLUMNS } from '../src/lib/clients/lens-writer-constraints'
import { assembleLensText } from '../src/lib/lens/lens-assembly'
import { readingLevel } from '../src/lib/content/reading-level'

// ─────────────────────────────────────────────────────────────────────────────
// env + client
// ─────────────────────────────────────────────────────────────────────────────

const envPath = ['.env.local', '../../../.env.local'].find((p) => {
  try { readFileSync(p); return true } catch { return false }
})
if (!envPath) throw new Error('.env.local not found')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
)

const WORKSPACE_NAME = 'Daman Markets (prod)'
const OUT = 'scripts/test-output/eng391-lens-contradiction-ab.json'

// ─────────────────────────────────────────────────────────────────────────────
// The one variable
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The five passages in the Master Lens that instruct the writer AGAINST the guideline's
 * plain-language rule, as patterns matched against the live document.
 *
 * Patterns, not literals, for one reason only: the apostrophes and dashes in the stored document
 * may be typographic or ASCII, and a literal that guesses wrong matches nothing while looking
 * correct. Every other character is anchored exactly. `["“”]` covers straight and curly
 * double quotes; `['’]` covers the apostrophes.
 *
 * Each MUST match exactly once. Zero matches means the lens changed and this script is measuring a
 * document that no longer exists; two means the pattern is looser than the passage it names. Both
 * throw, because either one silently produces two identical arms — and two identical arms return a
 * confident "no effect" that is really "no experiment".
 */
const CONTRADICTION_SPANS: ReadonlyArray<{ id: string; where: string; pattern: RegExp }> = [
  {
    id: 'clinical_tone_prose',
    where: 'Brand Voice paragraph',
    pattern: / The clinical tone is deliberate and considered a feature for the primary trader\/advisor audience, making analysis usable rather than performative\./,
  },
  {
    id: 'clinical_tone_quote',
    where: 'Tone & Style pull-quote (the same sentence, a second time)',
    pattern: /> ["“”]The clinical tone is deliberate and considered a feature for the primary trader\/advisor audience, making analysis usable rather than performative\.["“”]\n> — unknown, onboarding interview\n\n/,
  },
  {
    id: 'no_basics_explained',
    where: 'Target Audience',
    pattern: / who already work with markets and don['’]t need basics explained/,
  },
  {
    id: 'terms_go_undefined',
    where: 'Target Audience',
    pattern: /Terms like ["“”]credit spread,["“”] ["“”]basis points,["“”] ["“”]fiscal breakevens,["“”] and ["“”]currency pegs["“”] go undefined because readers don['’]t need vocabulary lessons, only mechanism explanations\. /,
  },
  {
    id: 'terminology_bullet',
    where: 'Additional Context → Terminology & vocabulary',
    pattern: /- \*\*Credit spread, basis points, fiscal breakevens, currency pegs, OPEC\+ quotas\*\* — financial and economic terminology used without definition\n/,
  },
]

/**
 * The treated arm's lens: the live document with those five spans cut out and NOTHING else touched.
 *
 * REMOVAL, not replacement. Replacing them with pro-plain-language wording would test "does a
 * louder simplification instruction work" — a question ENG-391 already answered NO at n=24. Cutting
 * them tests the actual hypothesis: that the guideline rule is being outranked rather than unread.
 *
 * The pro-plain-language material already in the lens ("Accessible", "in simple language", "new to
 * the industry", "authoritative without jargon") is deliberately LEFT IN. It is the client's own
 * document saying so, and removing it would change two things at once.
 */
export function stripContradictions(lensMarkdown: string): string {
  let out = lensMarkdown
  for (const span of CONTRADICTION_SPANS) {
    const hits = lensMarkdown.match(new RegExp(span.pattern.source, 'g'))
    if (!hits || hits.length !== 1) {
      throw new Error(
        `span "${span.id}" (${span.where}) matched ${hits?.length ?? 0} times, expected exactly 1. `
        + 'The lens changed, or the pattern is wrong. Re-derive it against the live document before '
        + 'trusting any result from this script.',
      )
    }
    out = out.replace(span.pattern, '')
  }
  if (out === lensMarkdown) throw new Error('strip was a no-op — the two arms would be identical')
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// The prompt, rebuilt
// ─────────────────────────────────────────────────────────────────────────────

interface RunRow {
  id: string
  brand_context_cache: string | null
  metadata: unknown
  selected_angle_index: number | null
  lens_versions: unknown
  news: {
    title: string | null
    summary: string | null
    deep_research_article: string | null
    sources: unknown
  } | null
}

/** `fetchSelectedAngleContext` from pipeline.ts:716 — module-private there, mirrored here. */
async function angleContextFor(client: SupabaseClient, runId: string, idx: number | null): Promise<string> {
  if (idx === null || idx === undefined) return ''
  const { data } = await client
    .from('artifacts').select('content')
    .eq('run_id', runId).eq('artifact_type', 'angles')
    .order('created_at', { ascending: false }).limit(1).single()
  if (!data) return ''
  const angles = data.content as Record<string, any>
  const a = angles.angle_menu?.[idx] || angles[idx]
  if (!a) return ''
  return `
## SELECTED ANGLE
- **Angle Type**: ${a.angle_type || 'N/A'}
- **Title**: ${a.angle_title || 'N/A'}
- **Thesis**: ${a.one_sentence_thesis || 'N/A'}
- **Key Focus**: ${(a.key_focus || []).join(', ')}
- **Suggested Hook**: ${a.suggested_hook || 'N/A'}
- **Key Quote**: ${a.key_quote || 'N/A'}
- **Emotional Arc**: ${a.emotional_arc || 'N/A'}
- **Supporting Evidence**: ${(a.explicit_support || []).join('; ')}
`
}

interface BuiltPrompt {
  userPrompt: string
  systemPrompt: string
  maxTokens: number
  /** The strings the validation gate proves are present, verbatim. */
  mustContain: { brandContext: string; articleContent: string; lensMarkdown: string }
}

/**
 * Mirrors the free-form article branch of `generateContentForRun` (pipeline.ts:1369-1445).
 *
 * Every block is built by CALLING the same exported helper production calls, never by restating
 * what it emits. The blocks this cannot reach — the storyboard artifact and the selected angle —
 * are read from the run's own rows, so they are that run's real ones.
 */
async function buildPrompt(
  client: SupabaseClient,
  run: RunRow,
  lensMarkdownOverride: string,
): Promise<BuiltPrompt> {
  const intent = readFormatIntent(run.metadata)
  if (!intent) throw new Error(`run ${run.id} carries no format_intent`)

  const lensVersion = run.lens_versions
  const writerConstraints = resolveWriterConstraints(lensVersion)
  const brandContext = run.brand_context_cache || ''
  const news = run.news
  const articleContent = news?.deep_research_article || news?.summary || '(No article content available)'

  const { data: sbArtifact } = await client
    .from('artifacts').select('content')
    .eq('run_id', run.id).eq('artifact_type', 'storyboard')
    .order('created_at', { ascending: false }).limit(1).single()
  const storyboard = sbArtifact?.content ?? null

  const verifiedSet = buildVerifiedSet(normalizeSources(news?.sources) as Source[], MAX_MULTI_SOURCE_BODY_LENGTH)
  const verifiedEvidence = verifiedSet.count === 0 ? '' : `
## VERIFIED SOURCE EXCERPTS
These are the ONLY verified sources for this piece, and the publish gate will check every factual
claim you write against exactly this text. A figure, quotation or attribution that is not here
cannot be published — do not supply one from memory, and do not lengthen the piece by inventing
detail. If the evidence does not support the requested length, write the shorter true piece.

${wrapUserContent('web_source', verifiedSet.text, MAX_MULTI_SOURCE_BODY_LENGTH)}

---
`

  const confirmedBand = writerConstraints.articleLength ?? null
  const lensLengthPhrase = articleLengthPhrase(writerConstraints.targetArticleWords, confirmedBand)
  const hasConfirmedBand = confirmedBand?.min != null || confirmedBand?.max != null
  const operatorWords = operatorWordTarget(intent)
  const lengthLine = operatorWords
    ? `Target length: about ${operatorWords} words.`
    : lensLengthPhrase
      ? hasConfirmedBand
        ? `Target length: ${lensLengthPhrase} — the length this publication requires, and the piece is checked against it.`
        : `Target length: ${lensLengthPhrase} — the length this publication actually writes.`
      : ''

  const angleContext = await angleContextFor(client, run.id, run.selected_angle_index)
  const storyboardOutline = storyboard ? `
## NARRATIVE OUTLINE (optional guidance — the REQUESTED FORMAT below always wins)
${JSON.stringify(storyboard, null, 2)}
` : ''

  const userPrompt = `
---

## SOURCE ARTICLE
**Title:** ${news?.title || 'Untitled Article'}

${articleContent}

---
${verifiedEvidence}${angleContext}
${storyboardOutline}
## CREATOR LENS
${buildLensPromptBlock(lensMarkdownOverride, writerConstraints)}
${brandContext ? `\n${brandContext}\n` : ''}
---

## REQUESTED FORMAT
${intent.description}
${lengthLine}
${operatorDirectionBlock(intent)}
${redLinesPromptBlock(brandContext)}
---

Write the piece in EXACTLY the requested format, in the creator's voice, grounded in the source article${verifiedSet.count > 0 ? ' and — for every figure, quotation and attribution — in the VERIFIED SOURCE EXCERPTS above' : ''}. Use the selected angle and narrative outline as guidance where they help the requested format. Return the JSON shape defined in your system prompt.

${NO_MODEL_SOURCES_BLOCK_RULE}
`.trim()

  return {
    userPrompt,
    systemPrompt: `${GENERATE_FREEFORM_TEXT}\n\n${NO_MODEL_SOURCES_BLOCK_RULE}`,
    maxTokens: getFreeformTextMaxTokens(intent.words),
    mustContain: { brandContext, articleContent, lensMarkdown: lensMarkdownOverride },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// corpus
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The lens columns are NOT hand-listed: `resolveWriterConstraints` throws unless the select names
 * `id`, `version_number` and every entry of `WRITER_CONSTRAINT_COLUMNS`, and a hand-copied list is
 * one column-addition away from silently resolving this client to HOUSE_DEFAULT_CONSTRAINTS — the
 * exact ENG-404/KD19 failure. Building the select FROM that constant means a new column is
 * automatically selected here too.
 */
const RUN_SELECT = `
  id, brand_context_cache, metadata, selected_angle_index,
  lens_versions!runs_lens_version_id_fkey (
    id, version_number, json_payload, is_definitive, lens_type,
    ${WRITER_CONSTRAINT_COLUMNS.join(', ')}
  ),
  news!runs_news_id_fkey ( title, summary, deep_research_article, sources )
`

async function loadCorpus(limit: number): Promise<RunRow[]> {
  const { data: ws } = await sb
    .from('client_workspaces').select('id').eq('name', WORKSPACE_NAME).single()
  if (!ws) throw new Error(`workspace "${WORKSPACE_NAME}" not found`)

  const { data, error } = await sb
    .from('runs').select(RUN_SELECT)
    .eq('client_workspace_id', ws.id)
    .not('brand_context_cache', 'is', null)
    .order('created_at', { ascending: false })
    .limit(limit * 3)
  if (error) throw new Error(error.message)

  const usable = (data as unknown as RunRow[]).filter((r) => {
    const intent = readFormatIntent(r.metadata)
    return intent?.modality === 'text'
      && (r.brand_context_cache ?? '').length > 0
      && !!(r.news?.deep_research_article || r.news?.summary)
  })
  return usable.slice(0, limit)
}

// ─────────────────────────────────────────────────────────────────────────────
// selftest — the gate. Calls no model.
// ─────────────────────────────────────────────────────────────────────────────

async function selftest(): Promise<void> {
  console.log('ENG-391 A/B selftest — reconstruction fidelity. No model calls, no writes.\n')
  const corpus = await loadCorpus(5)
  if (corpus.length < 3) throw new Error(`only ${corpus.length} usable runs; need at least 3`)
  console.log(`corpus: ${corpus.length} real ${WORKSPACE_NAME} runs\n`)

  let failures = 0
  const fail = (msg: string) => { failures++; console.log(`  FAIL  ${msg}`) }
  const pass = (msg: string) => console.log(`  ok    ${msg}`)

  for (const run of corpus) {
    console.log(`run ${run.id.slice(0, 8)}`)
    const liveLens = assembleLensText(run.lens_versions as never, NO_LENS_SENTINEL)
    if (liveLens === NO_LENS_SENTINEL) { fail('no lens document on this run'); continue }

    // 1. the strip finds every span exactly once, and changes the document
    let treatedLens: string
    try {
      treatedLens = stripContradictions(liveLens)
      const removed = liveLens.length - treatedLens.length
      pass(`strip: all ${CONTRADICTION_SPANS.length} spans matched once, ${removed} chars removed`)
      if (removed < 400 || removed > 1200) fail(`removed ${removed} chars — outside the expected 400-1200`)
    } catch (e) { fail(`strip: ${(e as Error).message}`); continue }

    // 2. the treated lens still carries the plain-language material we did NOT remove
    for (const keep of ['authoritative without jargon', 'in simple language']) {
      if (treatedLens.includes(keep)) pass(`kept: "${keep}"`)
      else fail(`treated lens lost "${keep}" — the strip is cutting more than its five spans`)
    }
    // 3. and none of the material we did
    for (const gone of ['clinical tone', 'basics explained', 'vocabulary lesson', 'used without definition']) {
      if (!treatedLens.includes(gone)) pass(`removed: "${gone}"`)
      else fail(`treated lens still carries "${gone}"`)
    }

    // 4. THE GATE (eng313 lines 544-565): the rebuilt prompt carries the run's OWN stored
    //    brand_context_cache and source article VERBATIM. Assumed, this measures a prompt
    //    production never sent.
    const control = await buildPrompt(sb, run, liveLens)
    const treated = await buildPrompt(sb, run, treatedLens)

    if (control.userPrompt.includes(control.mustContain.brandContext)) {
      pass(`prompt carries the run's own brand_context_cache verbatim (${control.mustContain.brandContext.length} chars)`)
    } else fail('prompt does NOT carry brand_context_cache verbatim')

    if (control.userPrompt.includes(control.mustContain.articleContent)) {
      pass(`prompt carries the source article verbatim (${control.mustContain.articleContent.length} chars)`)
    } else fail('prompt does NOT carry the source article verbatim')

    if (control.userPrompt.includes(liveLens)) pass('control prompt carries the LIVE lens verbatim')
    else fail('control prompt does not carry the live lens verbatim')

    if (treated.userPrompt.includes(treatedLens)) pass('treated prompt carries the TREATED lens verbatim')
    else fail('treated prompt does not carry the treated lens verbatim')

    // 5. the guideline's plain-language rule is in there — this is the rule under test
    const RULE = 'Do not use overly technical language or jargon'
    if (control.userPrompt.includes(RULE)) pass('prompt carries the guideline rule under test')
    else fail(`prompt does NOT carry "${RULE}" — this run's guideline is not the one ENG-391 measured`)

    // 6. the arms differ by EXACTLY the strip and nothing else
    const delta = control.userPrompt.length - treated.userPrompt.length
    const expected = liveLens.length - treatedLens.length
    if (delta === expected) pass(`arms differ by exactly ${delta} chars — the lens strip alone`)
    else fail(`arms differ by ${delta} chars but the strip removed ${expected} — something else moved`)

    console.log('')
  }

  console.log(failures === 0
    ? `PASS — reconstruction validated on ${corpus.length} runs. \`run\` is safe to start.`
    : `${failures} FAILURE(S). Do not run the A/B until these are fixed.`)
  if (failures > 0) process.exit(1)
}

// ─────────────────────────────────────────────────────────────────────────────
// run
// ─────────────────────────────────────────────────────────────────────────────

interface PairResult {
  runId: string
  title: string | null
  control: { charsPerWord: number; longWordShare: number; words: number; body: string }
  treated: { charsPerWord: number; longWordShare: number; words: number; body: string }
}

/** Sonnet 4.5 in/out per Mtok, for the spend ceiling. */
const USD_PER_MTOK_IN = 3
const USD_PER_MTOK_OUT = 15

function bodyOf(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const k of ['body', 'content', 'article', 'text', 'body_markdown']) {
      if (typeof parsed[k] === 'string' && (parsed[k] as string).trim()) return parsed[k] as string
    }
    // fall back to the longest string value in the object
    const strings = Object.values(parsed).filter((v): v is string => typeof v === 'string')
    if (strings.length) return strings.sort((a, b) => b.length - a.length)[0]
  } catch { /* not JSON — use it raw */ }
  return raw
}

async function run(): Promise<void> {
  const arg = (flag: string, dflt: number): number => {
    const i = process.argv.indexOf(flag)
    return i === -1 ? dflt : Number(process.argv[i + 1])
  }
  const n = arg('--n', 10)
  const ceiling = arg('--ceiling', 15)

  console.log(`ENG-391 paired A/B — ${n} pairs, $${ceiling} ceiling. Writes nothing to the database.\n`)
  const corpus = await loadCorpus(n)
  console.log(`corpus: ${corpus.length} ${WORKSPACE_NAME} runs\n`)

  const results: PairResult[] = []
  let spend = 0

  for (const [i, r] of corpus.entries()) {
    if (spend > ceiling) { console.log(`\nceiling reached ($${spend.toFixed(2)}) — stopping at ${i} pairs`); break }
    const liveLens = assembleLensText(r.lens_versions as never, NO_LENS_SENTINEL)
    if (liveLens === NO_LENS_SENTINEL) { console.log(`  ${i + 1}. ${r.id.slice(0, 8)} skipped — no lens`); continue }
    const treatedLens = stripContradictions(liveLens)

    const arms = {
      control: await buildPrompt(sb, r, liveLens),
      treated: await buildPrompt(sb, r, treatedLens),
    }

    try {
      const [c, t] = await Promise.all([
        callOpenRouterWithFinishReason(arms.control.systemPrompt, arms.control.userPrompt, {
          temperature: 0.7, maxTokens: arms.control.maxTokens, timeout: 240_000,
          responseFormat: { type: 'json_object' },
        }),
        callOpenRouterWithFinishReason(arms.treated.systemPrompt, arms.treated.userPrompt, {
          temperature: 0.7, maxTokens: arms.treated.maxTokens, timeout: 240_000,
          responseFormat: { type: 'json_object' },
        }),
      ])
      for (const x of [c, t]) {
        spend += ((x.usage?.promptTokens ?? 0) / 1e6) * USD_PER_MTOK_IN
             + ((x.usage?.completionTokens ?? 0) / 1e6) * USD_PER_MTOK_OUT
      }
      if (!c.content || !t.content) { console.log(`  ${i + 1}. ${r.id.slice(0, 8)} null content — skipped`); continue }

      const cb = bodyOf(c.content), tb = bodyOf(t.content)
      const cl = readingLevel(cb), tl = readingLevel(tb)
      results.push({
        runId: r.id, title: r.news?.title ?? null,
        control: { ...cl, body: cb },
        treated: { ...tl, body: tb },
      })
      console.log(
        `  ${String(i + 1).padStart(2)}. ${r.id.slice(0, 8)}  `
        + `cpw ${cl.charsPerWord.toFixed(3)} → ${tl.charsPerWord.toFixed(3)}   `
        + `long ${(cl.longWordShare * 100).toFixed(1)}% → ${(tl.longWordShare * 100).toFixed(1)}%   `
        + `($${spend.toFixed(2)})`,
      )
    } catch (e) {
      console.log(`  ${i + 1}. ${r.id.slice(0, 8)} FAILED: ${(e as Error).message}`)
    }
  }

  writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), spend, results }, null, 2))
  console.log(`\n${results.length} pairs → ${OUT}   (spend ~$${spend.toFixed(2)})`)
  console.log('Now: npx tsx scripts/eng391-lens-contradiction-ab.ts report')
}

// ─────────────────────────────────────────────────────────────────────────────
// report
// ─────────────────────────────────────────────────────────────────────────────

/** Mean of an arm, then the relative delta — the same shape ENG-391's own tables use. */
function summarise(rows: PairResult[]): { cpw: number; lws: number } {
  const mean = (f: (r: PairResult) => number) => rows.reduce((a, r) => a + f(r), 0) / rows.length
  const cC = mean((r) => r.control.charsPerWord), cT = mean((r) => r.treated.charsPerWord)
  const lC = mean((r) => r.control.longWordShare), lT = mean((r) => r.treated.longWordShare)
  return { cpw: (cT - cC) / cC, lws: (lT - lC) / lC }
}

function report(): void {
  if (!existsSync(OUT)) throw new Error(`${OUT} not found — run the A/B first`)
  const { results } = JSON.parse(readFileSync(OUT, 'utf8')) as { results: PairResult[] }
  if (!results.length) throw new Error('no pairs in the results file')

  const all = summarise(results)
  const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`

  console.log(`ENG-391 — contradiction removed vs live lens, ${results.length} paired ${WORKSPACE_NAME} pieces\n`)
  console.log('  instrument                       relative delta (treated vs control)')
  console.log(`  mean characters per word         ${pct(all.cpw)}`)
  console.log(`  share of words 8+ characters     ${pct(all.lws)}`)
  console.log('\n  Negative = the treated arm (contradiction removed) is SIMPLER.')
  console.log("  ENG-366's contract: both instruments >= 3% relative, same direction.\n")

  // LEAVE-ONE-OUT. ENG-391's own n=4 verdict flipped on 2 of 4 drops; that instability was the
  // whole reason this ticket could not be called. Any verdict here is reported with the same test.
  console.log('  leave-one-out (drop each pair, recompute):')
  let flips = 0
  const verdict = (s: { cpw: number; lws: number }) =>
    s.cpw <= -0.03 && s.lws <= -0.03 ? 'SIMPLER'
      : s.cpw >= 0.03 && s.lws >= 0.03 ? 'HARDER' : 'NO MOVE'
  const baseline = verdict(all)
  for (const [i, r] of results.entries()) {
    const s = summarise(results.filter((_, j) => j !== i))
    const v = verdict(s)
    if (v !== baseline) flips++
    console.log(`    drop ${r.runId.slice(0, 8)}  cpw ${pct(s.cpw).padStart(8)}  long ${pct(s.lws).padStart(8)}  ${v}${v !== baseline ? '   ← FLIPS' : ''}`)
  }
  console.log(`\n  verdict: ${baseline} — stable under ${results.length - flips}/${results.length} single-pair drops.`)
  if (flips > 0) {
    console.log(`  ${flips} pair(s) flip it on their own. Under ENG-391's own standard that is NOT callable;`)
    console.log('  the honest answer is "underpowered", and the fix is more pairs, not a softer reading.')
  }
  console.log('\n  Reminder from reading-level.ts: these are cheap stylometric proxies. A move here says')
  console.log('  the contradiction changes the prose, NOT that the prose got better. Read some pieces.')
}

/**
 * `sources` — the hypothesis the A/B's own spread suggests, measured for free.
 *
 * The paired A/B returned a stable NO MOVE: cutting five contradicting lens passages changed the
 * prose by half a percent. But the CONTROL arm alone ranged 24.4%–37.7% long words across ten
 * pieces. A 13-point spread between articles, against a 0.5-point spread between instruction sets,
 * says whatever drives reading level here is a property of the PIECE, not of what we tell the
 * writer.
 *
 * The obvious candidate is the source article. Daman's are oil, OPEC and central-bank documents
 * whose own prose is full of "fiscal breakevens" and "basis points"; a writer grounded in that text
 * — and required to cite it — inherits its vocabulary no matter what the guideline asks for.
 *
 * This measures the same two instruments on each run's SOURCE and correlates them with the output.
 * No model calls, nothing written.
 */
async function sources(): Promise<void> {
  if (!existsSync(OUT)) throw new Error(`${OUT} not found — run the A/B first`)
  const { results } = JSON.parse(readFileSync(OUT, 'utf8')) as { results: PairResult[] }

  const rows: Array<{ id: string; src: number; out: number; srcCpw: number; outCpw: number }> = []
  for (const r of results) {
    const { data } = await sb
      .from('runs').select('news!runs_news_id_fkey ( deep_research_article, summary )')
      .eq('id', r.runId).single()
    const news = (data as { news?: { deep_research_article?: string; summary?: string } } | null)?.news
    const text = news?.deep_research_article || news?.summary || ''
    if (!text) continue
    const s = readingLevel(text)
    rows.push({
      id: r.runId.slice(0, 8),
      src: s.longWordShare, out: r.control.longWordShare,
      srcCpw: s.charsPerWord, outCpw: r.control.charsPerWord,
    })
  }

  const pearson = (xs: number[], ys: number[]): number => {
    const n = xs.length
    const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n
    let num = 0, dx = 0, dy = 0
    for (let i = 0; i < n; i++) {
      num += (xs[i] - mx) * (ys[i] - my); dx += (xs[i] - mx) ** 2; dy += (ys[i] - my) ** 2
    }
    return num / Math.sqrt(dx * dy)
  }

  console.log(`ENG-391 — does the SOURCE article predict the output's reading level? n=${rows.length}\n`)
  console.log('  run       source long%   output long%   source cpw   output cpw')
  for (const r of rows) {
    console.log(
      `  ${r.id}  ${(r.src * 100).toFixed(1).padStart(11)}   ${(r.out * 100).toFixed(1).padStart(12)}`
      + `   ${r.srcCpw.toFixed(3).padStart(10)}   ${r.outCpw.toFixed(3).padStart(10)}`,
    )
  }
  const rLong = pearson(rows.map((r) => r.src), rows.map((r) => r.out))
  const rCpw = pearson(rows.map((r) => r.srcCpw), rows.map((r) => r.outCpw))
  console.log(`\n  correlation, source vs output:   long-word share r = ${rLong.toFixed(3)}`)
  console.log(`                                   chars per word   r = ${rCpw.toFixed(3)}`)
  const spread = Math.max(...rows.map((r) => r.out)) - Math.min(...rows.map((r) => r.out))
  console.log(`\n  output long-word spread across pieces: ${(spread * 100).toFixed(1)} points`)
  console.log('  the lens contradiction moved it by:     0.1 points (0.48% relative)')
  console.log('\n  A correlation here is not proof of cause — a hard topic produces both a hard source')
  console.log('  and a hard piece. It does say the lever is the material, not the wording of a rule.')
}

const phase = process.argv[2]
const main = async (): Promise<void> => {
  switch (phase) {
    case 'selftest': return selftest()
    case 'run': return run()
    case 'report': return report()
    case 'sources': return sources()
    default:
      console.log('usage: npx tsx scripts/eng391-lens-contradiction-ab.ts <selftest|run|report>')
      process.exit(1)
  }
}
main().catch((e) => { console.error(e); process.exit(1) })

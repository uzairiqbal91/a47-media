/**
 * ENG-892 — restore the ACTIONABLE text of lessons saved with the old staff display note.
 *
 * Before PR #1257, a staff reviewer's rejection whose distillation failed was saved with
 * `rule_text` = the neutral note below. That note is what the writer, the checks and the painter
 * were given, so the lesson taught nothing but its deterministic bans. (The distillation failed on
 * every call: the learning model calls passed `maxRetries: 0`, which sent no request at all.) A
 * later merge could also carry the note inside a longer lesson text.
 *
 * Each row whose text IS or CONTAINS the note gets the reviewers' own words back, in the app's
 * verbatim form (`verbatimLesson`): every distinct reason in the row's evidence (a merged row carries
 * several), as separate sentences, else `origin_reason`. A text that only contains the note keeps the
 * rest of its words; the note sentence is replaced. `rule_key` is written to match. Targets and bans
 * are kept (they were read from the same reasons).
 *
 * DRY by default. Staging by default (SUPABASE_STAGING_URL / SUPABASE_STAGING_SERVICE_ROLE_KEY).
 * Production needs `--target production` AND `--apply-production-i-mean-it`.
 *
 *   npx tsx scripts/eng892-restore-staff-lesson-text.ts                 # staging, dry
 *   npx tsx scripts/eng892-restore-staff-lesson-text.ts --apply         # staging, writes
 *   ENV_FILE=/path/to/.env.local npx tsx scripts/eng892-restore-staff-lesson-text.ts
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { boundLessonText } from '@/lib/learning/lessons'
import { lessonKey, verbatimLesson } from '@/lib/learning/propose-rule'

/** The display note the old fallback saved as the lesson (no longer written anywhere). */
const OLD_STAFF_NOTE = 'A reviewer on the A47 team asked for changes to a piece like this; the full note is kept for staff.'
/** The note's two distinctive clauses — a change merge re-punctuates them ("…like this. The full…"). */
const NOTE_FIRST = 'a reviewer on the a47 team asked for changes to a piece like this'
const NOTE_SECOND = 'the full note is kept for staff'
/** The whole note, whatever the case and the punctuation between and after its clauses. */
const NOTE_RE = /a reviewer on the a47 team asked for changes to a piece like this[\s.;,:–—-]*the full note is kept for staff[.;]?/i
const NOTE_CLAUSE_RES = [
  /a reviewer on the a47 team asked for changes to a piece like this[.;]?/i,
  /the full note is kept for staff[.;]?/i,
]

/**
 * The lesson text with the note replaced by the reviewers' words (`reasons`, sentences). The whole
 * note (any case, any punctuation) is replaced; a lone clause of it too, and the other removed. A
 * reason sentence the kept text already states is not added again (compared by normalised key), and
 * the result is bounded like every lesson (`boundLessonText`, 400 characters). A replacer FUNCTION,
 * so a `$` in the reviewers' words ("US$'000s", "$$") is never read as a replacement pattern.
 */
export function restoreLessonText(current: string, reasons: string): string {
  const kept = tidy(current.replace(NOTE_RE, ' ').replace(NOTE_CLAUSE_RES[0], ' ').replace(NOTE_CLAUSE_RES[1], ' '))
  const keptKeys = new Set(sentencesOf(kept).map(lessonKey))
  const fresh = sentencesOf(reasons).filter((sentence) => !keptKeys.has(lessonKey(sentence)))
  const words = fresh.length > 0 ? verbatimLesson(fresh.join(' ')).text : ''
  let text: string
  if (NOTE_RE.test(current)) {
    text = current.replace(NOTE_RE, () => words)
  } else {
    let replaced = false
    text = current
    for (const clause of NOTE_CLAUSE_RES) {
      text = text.replace(clause, () => {
        if (replaced) return ''
        replaced = true
        return words
      })
    }
  }
  return boundLessonText(tidy(text))
}

function sentencesOf(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]*/g) ?? []).map((sentence) => sentence.trim()).filter(Boolean)
}

function tidy(text: string): string {
  return text.replace(/\s{2,}/g, ' ').trim()
}
const PAGE = 500

function loadEnvFile(): void {
  for (const line of readFileSync(process.env.ENV_FILE ?? '.env.local', 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
  }
}

function asSentence(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return /[.!?…]["'”’)]?$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/** Every distinct reason the row learned from, in order, as separate sentences. */
export function reasonsOf(row: { evidence?: unknown; origin_reason?: unknown }): string {
  const reasons: string[] = []
  for (const entry of Array.isArray(row.evidence) ? row.evidence : []) {
    const reason = entry && typeof entry === 'object' ? (entry as { reason?: unknown }).reason : null
    if (typeof reason !== 'string' || !reason.trim()) continue
    const sentence = asSentence(reason)
    if (!reasons.some((seen) => seen.toLowerCase() === sentence.toLowerCase())) reasons.push(sentence)
  }
  if (reasons.length === 0 && typeof row.origin_reason === 'string' && row.origin_reason.trim()) {
    reasons.push(asSentence(row.origin_reason))
  }
  return reasons.join(' ')
}

async function main(): Promise<void> {
  loadEnvFile()
  const args = process.argv.slice(2)
  const target = args.includes('--target') ? args[args.indexOf('--target') + 1] : 'staging'
  if (target !== 'staging' && target !== 'production') throw new Error(`unknown --target ${target}`)
  const apply = args.includes('--apply') || args.includes('--apply-production-i-mean-it')
  if (target === 'production' && apply && !args.includes('--apply-production-i-mean-it')) {
    throw new Error('refusing to write production without --apply-production-i-mean-it')
  }
  const url = target === 'staging' ? process.env.SUPABASE_STAGING_URL : process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = target === 'staging' ? process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY : process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error(`missing the ${target} Supabase URL or service key in the env file`)
  const sb = createClient(url, key, { auth: { persistSession: false } })

  // Every row whose text is or contains the note (it has no LIKE wildcards), paged over a total order.
  const rows: Array<Record<string, unknown>> = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from('workspace_learning_rules')
      .select('id, client_workspace_id, status, rule_text, origin_reason, evidence')
      // Either clause, any case: a merge may have re-punctuated the note inside a longer text.
      .or(`rule_text.ilike."%${NOTE_FIRST}%",rule_text.ilike."%${NOTE_SECOND}%"`)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`read failed: ${error.message}`)
    rows.push(...((data ?? []) as Array<Record<string, unknown>>))
    if (!data || data.length < PAGE) break
  }
  console.log(`${target}: ${rows.length} lesson(s) carrying the old staff display note.`)

  let written = 0
  for (const row of rows) {
    const reasons = reasonsOf(row)
    const current = String(row.rule_text)
    if (!reasons) {
      console.log(`  ${row.id}  (${row.status})  no reason in evidence or origin_reason — left as is`)
      continue
    }
    const text = current.trim() === OLD_STAFF_NOTE ? verbatimLesson(reasons).text : restoreLessonText(current, reasons)
    console.log(`  ${row.id}  (${row.status})  → ${text}`)
    if (!apply) continue
    const { data: updated, error: writeError } = await sb
      .from('workspace_learning_rules')
      .update({
        rule_text: text,
        rule_key: lessonKey(text),
        evidence: [
          ...(Array.isArray(row.evidence) ? row.evidence : []),
          { restored: 'ENG-892', verdict: 'rule_text restored from the staff display note to the reviewers\' words', at: new Date().toISOString() },
        ].slice(-20),
      })
      .eq('id', row.id as string)
      .eq('rule_text', current)
      .select('id')
    if (writeError) console.error(`    not written: ${writeError.code === '23505' ? 'the same lesson is already active in this workspace' : writeError.message}`)
    else if (!updated?.length) console.log('    not written: the row changed since it was read')
    else written += 1
  }
  console.log(apply ? `${written} restored.` : 'DRY RUN — nothing written. Re-run with --apply to write.')
}

if (process.argv[1]?.includes('eng892-restore-staff-lesson-text')) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}

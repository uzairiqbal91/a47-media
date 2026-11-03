#!/usr/bin/env node
/**
 * Static guard: no Supabase `.rpc()` call inside a `try { … } catch`.
 *
 * WHY: supabase-js `.rpc()` does NOT throw on a Postgres `RAISE EXCEPTION` — it
 * resolves with `{ data, error }`. A try/catch around it is dead code for the
 * error path, so an insufficient-credits (or any) RPC failure is silently
 * swallowed and the code proceeds as if it succeeded — e.g. a free paid render.
 * Use `const { error } = await sc.rpc(...)` and check `error` explicitly.
 *
 * This exact antipattern was documented in
 *   docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md
 * yet recurred in net-new code (PR #272). Prose didn't prevent it; this gate does.
 *
 * Escape hatch: if a try/catch around `.rpc()` is genuinely intentional (e.g. you
 * also need to catch a network-level throw AND you destructure `error` inside),
 * put `rpc-trycatch-ok` in a comment on the `try` line or anywhere in the block.
 *
 * Heuristic, no deps: brace-matches each `try {` block (string/comment aware) and
 * flags it when the block body contains `.rpc(` and is followed by `catch`.
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const ROOT = join(process.cwd(), 'src')
const ALLOW = 'rpc-trycatch-ok'
const BASELINE = join(dirname(fileURLToPath(import.meta.url)), 'rpc-trycatch-baseline.json')
const UPDATE = process.argv.includes('--update-baseline')

/**
 * Stable key for a known offender: relative path + a hash of the normalized
 * try-block body. Line-number independent, so the baseline survives edits
 * elsewhere in the file. If the offending block's body changes, its key
 * changes and it stops being baselined — which is what we want (a touched
 * offender must be fixed or re-annotated, not silently grandfathered).
 */
function offenderKey(relPath, body) {
  const norm = body.replace(/\s+/g, ' ').trim()
  return `${relPath}#${createHash('sha1').update(norm).digest('hex').slice(0, 12)}`
}

/** Recursively collect .ts/.tsx files under dir, skipping tests + declaration files. */
function collect(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.next') continue
      out.push(...collect(p))
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) {
      out.push(p)
    }
  }
  return out
}

/**
 * Find `try { … }` blocks. Returns [{ start, bodyStart, bodyEnd, followedByCatch }].
 * String/comment aware so braces inside strings or comments don't miscount.
 */
function findTryBlocks(src) {
  const blocks = []
  const re = /\btry\s*\{/g
  let m
  while ((m = re.exec(src)) !== null) {
    const bodyStart = m.index + m[0].length // just after the `{`
    let depth = 1
    let i = bodyStart
    let mode = 'code' // code | line-comment | block-comment | sq | dq | tpl
    while (i < src.length && depth > 0) {
      const c = src[i]
      const c2 = src[i + 1]
      switch (mode) {
        case 'code':
          if (c === '/' && c2 === '/') { mode = 'line-comment'; i += 2; continue }
          if (c === '/' && c2 === '*') { mode = 'block-comment'; i += 2; continue }
          if (c === "'") { mode = 'sq'; i++; continue }
          if (c === '"') { mode = 'dq'; i++; continue }
          if (c === '`') { mode = 'tpl'; i++; continue }
          if (c === '{') depth++
          else if (c === '}') depth--
          break
        case 'line-comment':
          if (c === '\n') mode = 'code'
          break
        case 'block-comment':
          if (c === '*' && c2 === '/') { mode = 'code'; i += 2; continue }
          break
        case 'sq':
          if (c === '\\') { i += 2; continue }
          if (c === "'") mode = 'code'
          break
        case 'dq':
          if (c === '\\') { i += 2; continue }
          if (c === '"') mode = 'code'
          break
        case 'tpl':
          if (c === '\\') { i += 2; continue }
          if (c === '`') mode = 'code'
          break
      }
      i++
    }
    const bodyEnd = i - 1 // index of the matching `}`
    const after = src.slice(i).match(/^\s*(\w+)/)
    const followedByCatch = !!after && (after[1] === 'catch' || after[1] === 'finally')
    blocks.push({ start: m.index, bodyStart, bodyEnd, followedByCatch })
  }
  return blocks
}

/**
 * The block's own body: every nested `try { … }` body is cut out, because each nested try is
 * judged on its own. Without this, an `.rpc()` inside an inner (already checked or annotated) try
 * also flags every enclosing try, and the only way out is a handler-wide `rpc-trycatch-ok` that
 * would exempt any `.rpc()` added to that handler later. A nested try's `catch` clause stays in:
 * an `.rpc()` there really is wrapped by this try.
 */
function ownBody(src, block, blocks) {
  let out = ''
  let at = block.bodyStart
  for (const inner of blocks) {
    if (inner.start < at || inner.bodyEnd >= block.bodyEnd) continue
    out += src.slice(at, inner.start)
    at = inner.bodyEnd + 1
  }
  return out + src.slice(at, block.bodyEnd)
}

function lineOf(src, index) {
  return src.slice(0, index).split('\n').length
}

const files = collect(ROOT)
const offenders = []

for (const file of files) {
  const src = readFileSync(file, 'utf8')
  if (!src.includes('.rpc(')) continue
  const rel = file.replace(process.cwd() + '/', '')
  const blocks = findTryBlocks(src)
  for (const b of blocks) {
    if (!b.followedByCatch) continue
    const body = ownBody(src, b, blocks)
    if (!/\.rpc\s*\(/.test(body)) continue
    // Escape hatch: allow-comment on the try line or anywhere in the block's own body.
    const tryLineEnd = src.indexOf('\n', b.start)
    const tryLine = src.slice(b.start, tryLineEnd === -1 ? undefined : tryLineEnd)
    if (tryLine.includes(ALLOW) || body.includes(ALLOW)) continue
    offenders.push({ rel, line: lineOf(src, b.start), key: offenderKey(rel, body) })
  }
}

// --update-baseline: snapshot every current offender as known, then exit.
if (UPDATE) {
  const keys = Array.from(new Set(offenders.map(o => o.key))).sort()
  writeFileSync(BASELINE, JSON.stringify({
    note: 'Pre-existing try/catch-around-.rpc() sites grandfathered when the guard was introduced. These still need triage (some are the dangerous deduct/refund antipattern, some are benign best-effort refunds). Do NOT add new entries by hand — fix the code or add an inline `rpc-trycatch-ok` comment instead. Regenerate only after an intentional, reviewed cleanup.',
    keys,
  }, null, 2) + '\n')
  console.log(`Wrote baseline with ${keys.length} known site(s) → ${BASELINE.replace(process.cwd() + '/', '')}`)
  process.exit(0)
}

const baselineKeys = existsSync(BASELINE) ? new Set(JSON.parse(readFileSync(BASELINE, 'utf8')).keys) : new Set()
const isCI = !!process.env.GITHUB_ACTIONS
const fresh = offenders.filter(o => !baselineKeys.has(o.key))
const grandfathered = offenders.length - fresh.length

if (fresh.length > 0) {
  const msg = `Supabase .rpc() wrapped in try/catch — the catch is dead code (.rpc() resolves { error }, it does not throw). Destructure { error } and check it. See docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md`
  for (const o of fresh) {
    if (isCI) console.log(`::error file=${o.rel},line=${o.line}::${msg}`)
    console.error(`✗ ${o.rel}:${o.line} — ${msg}`)
  }
  console.error(`\n${fresh.length} NEW try/catch-around-.rpc() site(s) not in the baseline. Destructure { error } and check it; if genuinely intentional, add a "${ALLOW}" comment in the try block. Do not edit the baseline to silence this.`)
  process.exit(1)
}

console.log(`✓ rpc-trycatch guard: no NEW Supabase .rpc()-in-try/catch (${grandfathered} known site(s) baselined for triage, ${files.length} files scanned).`)

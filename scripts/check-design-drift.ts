/**
 * Design drift ratchet: counts one-off styling per folder under `src/` and fails when any count rises.
 *
 * ── What it counts (per folder, two levels deep: `components/studio`, `app/dashboard`, `lib/content`) ──
 *   hex          raw hex colours (`#973126`, `#fff`) in .ts/.tsx/.css
 *   rgb          raw `rgb(…)` / `rgba(…)` with numbers (not `rgb(var(--x))`)
 *   textPx       arbitrary font sizes: `text-[13px]`, `text-[0.8rem]`
 *   rounded      arbitrary radii: `rounded-[14px]`, `rounded-t-[10px]`
 *   shadow       arbitrary shadows: `shadow-[0_0_0_1px_…]`
 *   portals      files that render a Radix portal `*Content` (Dialog, Sheet, Popover, DropdownMenu,
 *                Select, Tooltip, …) whose className carries no theme class (`theme-creator`,
 *                `theme-a47`, `theme-product`, `theme-site`). Those portals mount on <body> and fall
 *                back to the wrong token block (ENG-1444).
 *   palette      Tailwind palette colours instead of tokens: `bg-red-500`, `text-amber-600/80`,
 *                `border-emerald-200` (added ENG-1459; D7 retires red-*, emerald-*, amber-*)
 *   radix        `@radix-ui/*` imports outside `components/ui` (the primitives are wrapped once there)
 *   rawButton    a raw `<button` outside `components/ui` (use `ui/button`)
 *
 * ── Why a ratchet ──
 * The design-system cleanup (04_Design/design-system/Design-System-Cleanup_Plan_v1_2026-10-14.md,
 * Phase 2) removes this drift one surface at a time. Until then the counts may only go down: a PR
 * that adds a raw hex to a folder fails here, a PR that removes one passes and should lower the
 * baseline with `--update`. Same per-folder-count shape as ENG-1392.
 *
 * Comments are stripped before counting, so "PR #1860" or a hex in a doc comment doesn't count.
 * Tests (`__tests__/`, `*.test.*`, `*.spec.*`) are skipped: they assert values, they don't render UI.
 *
 * Usage:
 *   npx --yes tsx scripts/check-design-drift.ts            # table + exit 1 if any count went up
 *   npx --yes tsx scripts/check-design-drift.ts --update   # lower the baseline to today's counts
 *   npx --yes tsx scripts/check-design-drift.ts --json     # counts as JSON, no check
 *   npx --yes tsx scripts/check-design-drift.ts --record-new  # record newly added metrics and lower what went down,
 *                                                           # without accepting any rise (rises keep failing)
 *   npm run check:design
 *
 * `--update` refuses while any count is above its baseline (pass `--force` to accept new drift on
 * purpose, e.g. a folder rename; say why in the PR).
 *
 * A metric the baseline doesn't have yet (a newly added count) is never a rise: `--update` records it.
 */

import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'

export const METRICS = ['hex', 'rgb', 'textPx', 'rounded', 'shadow', 'portals', 'palette', 'radix', 'rawButton'] as const
export type Metric = (typeof METRICS)[number]
export type Counts = Record<Metric, number>
export type FolderCounts = Record<string, Counts>

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const BASELINE_PATH = join(ROOT, 'scripts', 'design-drift-baseline.json')

/**
 * Not UI, or the token source itself. Paths are relative to `src/` and match as prefixes.
 * `tailwind.config.ts` sits outside `src/`, so it is never scanned.
 * Mission Control studio (`components/studio`) is deliberately NOT here: Fish put it in scope (D10, 20 Oct).
 */
export const ALLOWLIST_PATHS = [
  'lib/content/', // render templates
  'lib/clip-reel/', // video render templates
  'lib/ads/ad-caption-look.ts', // burned-in ad caption colours (ENG-2007), a video render template
  'lib/email/', // email templates
  'app/globals.css', // the legacy editorial tokens
  'styles/tokens.css', // generated from tokens/a47.tokens.json (ENG-1459)
]

/**
 * Art-directed pages whose COLOURS are their own palette on purpose: hex, rgb and palette classes are not counted
 * there; every other metric (raw buttons, Radix imports, unthemed portals, radii, type) still is.
 * The /mcp launch film page (ENG-2143; Andre, 21 Nov, ENG-2234).
 */
export const OWN_PALETTE_PATHS = ['components/mcp-landing/']
const COLOUR_METRICS: readonly Metric[] = ['hex', 'rgb', 'palette']

/**
 * Brand colours fixed by the platforms, not by us: YouTube, Facebook, Instagram, WordPress, LinkedIn,
 * and the four colours of Google's "G" on the sign-in buttons (ENG-1716).
 */
export const ALLOWLIST_HEX = new Set([
  '#FF0000', '#1877F2', '#E4405F', '#21759B',
  '#0A66C2',
  '#4285F4', '#34A853', '#FBBC05', '#EA4335',
])

const EXTENSIONS = ['.ts', '.tsx', '.css']
const THEME_CLASS = /\btheme-(?:creator|a47|product|site)\b/

/** Radix primitives that portal their content to <body>. Tabs, Accordion, Collapsible don't. */
const PORTAL_CONTENT =
  /<((?:AlertDialog|Dialog|Sheet|Drawer|Popover|DropdownMenu|DropdownMenuSub|ContextMenu|ContextMenuSub|Menubar|MenubarSub|Select|Tooltip|HoverCard)Content|(?:AlertDialog|Dialog|Sheet|Drawer|Popover|DropdownMenu|ContextMenu|Menubar|Select|Tooltip|HoverCard)Primitive\.(?:Sub)?Content)\b/g

export function emptyCounts(): Counts {
  return { hex: 0, rgb: 0, textPx: 0, rounded: 0, shadow: 0, portals: 0, palette: 0, radix: 0, rawButton: 0 }
}

const PALETTE_NAMES = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const PALETTE_PROPS = 'bg|text|border(?:-[trblxy])?|ring|ring-offset|outline|divide|from|via|to|fill|stroke|decoration|placeholder|accent|caret|shadow'
const PALETTE = new RegExp(`(?<![\\w-])(?:${PALETTE_PROPS})-(?:${PALETTE_NAMES})-(?:50|[1-9]00|950)(?![\\w-])`, 'g')

/** `components/ui/…` holds the primitives: Radix imports and raw buttons are expected there. */
export const isUiPrimitive = (relPath: string) => relPath.startsWith('components/ui/')

/**
 * Removes block comments (and, outside CSS, line comments), keeping strings and `https://` inside
 * them intact. A heuristic, not a parser: an apostrophe in JSX text can hide a later comment from
 * it. That only makes a count slightly high, the same way on every run, so the ratchet still holds.
 */
export function stripComments(source: string, css = false): string {
  let out = ''
  let i = 0
  let quote: string | null = null
  while (i < source.length) {
    const c = source[i]
    const next = source[i + 1]
    if (quote) {
      out += c
      if (c === '\\') {
        out += next ?? ''
        i += 2
        continue
      }
      if (c === quote) quote = null
      i++
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c
      out += c
      i++
      continue
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const block = end === -1 ? source.slice(i) : source.slice(i, end + 2)
      out += block.replace(/[^\n]/g, ' ')
      i += block.length
      continue
    }
    if (!css && c === '/' && next === '/') {
      const end = source.indexOf('\n', i)
      i = end === -1 ? source.length : end
      continue
    }
    out += c
    i++
  }
  return out
}

/** The text of a JSX opening tag starting at `start` (`<Foo …>`), braces and strings respected. */
function openingTag(source: string, start: number): string {
  let depth = 0
  let quote: string | null = null
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return source.slice(start, i + 1)
  }
  return source.slice(start)
}

export function countSource(source: string, isCss: boolean, relPath = ''): Counts {
  const code = stripComments(source, isCss)
  const counts = emptyCounts()

  for (const match of code.matchAll(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g)) {
    if (!ALLOWLIST_HEX.has(match[0].toUpperCase())) counts.hex++
  }
  counts.rgb = (code.match(/\brgba?\(\s*[\d.]/g) ?? []).length
  counts.textPx = (code.match(/\btext-\[\d*\.?\d+(?:px|rem|em)\]/g) ?? []).length
  counts.rounded = (code.match(/\brounded(?:-[a-z]{1,2})?-\[[^\]\s]+\]/g) ?? []).length
  counts.shadow = (code.match(/\bshadow-\[[^\]\s]+\]/g) ?? []).length
  counts.palette = (code.match(PALETTE) ?? []).length
  if (!isCss && !isUiPrimitive(relPath)) {
    counts.radix = (code.match(/\bfrom\s+['"]@radix-ui\//g) ?? []).length
    counts.rawButton = (code.match(/<button(?=[\s>/])/g) ?? []).length
  }

  if (!isCss) {
    for (const match of code.matchAll(PORTAL_CONTENT)) {
      if (!THEME_CLASS.test(openingTag(code, match.index ?? 0))) {
        counts.portals = 1 // files, not elements: one unthemed portal is enough to flag the file
        break
      }
    }
  }
  return counts
}

/** One scanned file's counts: an own-palette page's colours are not counted (`OWN_PALETTE_PATHS`). */
export function countFile(source: string, relPath: string): Counts {
  const counts = countSource(source, relPath.endsWith('.css'), relPath)
  if (OWN_PALETTE_PATHS.some((prefix) => relPath.startsWith(prefix))) for (const m of COLOUR_METRICS) counts[m] = 0
  return counts
}

/** `components/studio/Foo.tsx` → `components/studio`; `middleware.ts` → `(src)`. */
export function folderOf(relPath: string): string {
  const parts = relPath.split('/')
  if (parts.length === 1) return '(src)'
  if (parts.length === 2) return parts[0]
  return `${parts[0]}/${parts[1]}`
}

export function isScanned(relPath: string): boolean {
  if (!EXTENSIONS.some((ext) => relPath.endsWith(ext))) return false
  if (relPath.endsWith('.d.ts')) return false
  if (/(^|\/)__tests__\//.test(relPath) || /\.(test|spec)\.[tj]sx?$/.test(relPath)) return false
  return !ALLOWLIST_PATHS.some((prefix) => relPath === prefix || relPath.startsWith(prefix))
}

/** Tracked files when in a git checkout (ignores git-excluded `/nd-preview` routes), else a walk. */
function listFiles(): string[] {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--', 'src'], { cwd: ROOT, encoding: 'utf8' })
    return out.split('\0').filter(Boolean).map((p) => p.slice('src/'.length))
  } catch {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name)
        if (statSync(full).isDirectory()) walk(full)
        else files.push(relative(SRC, full).split(sep).join('/'))
      }
    }
    walk(SRC)
    return files
  }
}

export function scan(): FolderCounts {
  const folders: FolderCounts = {}
  for (const rel of listFiles()) {
    if (!isScanned(rel)) continue
    const full = join(SRC, rel)
    if (!existsSync(full)) continue
    const counts = countFile(readFileSync(full, 'utf8'), rel)
    if (METRICS.every((m) => counts[m] === 0)) continue
    const folder = (folders[folderOf(rel)] ??= emptyCounts())
    for (const m of METRICS) folder[m] += counts[m]
  }
  return Object.fromEntries(Object.entries(folders).sort(([a], [b]) => a.localeCompare(b)))
}

export function totals(folders: FolderCounts): Counts {
  const sum = emptyCounts()
  for (const counts of Object.values(folders)) for (const m of METRICS) sum[m] += counts[m]
  return sum
}

export interface Rise {
  folder: string
  metric: Metric
  baseline: number
  current: number
}

/**
 * Every folder × metric that is above its baseline. A folder missing from the baseline counts as 0.
 * Only `tracked` metrics can rise: a count the baseline has never recorded is reported, not failed.
 */
export function rises(current: FolderCounts, baseline: FolderCounts, tracked: readonly Metric[] = METRICS): Rise[] {
  const out: Rise[] = []
  for (const [folder, counts] of Object.entries(current)) {
    for (const metric of tracked) {
      const base = baseline[folder]?.[metric] ?? 0
      if (counts[metric] > base) out.push({ folder, metric, baseline: base, current: counts[metric] })
    }
  }
  return out
}

interface Baseline {
  generatedAt: string
  commit: string
  note: string
  totals: Counts
  folders: FolderCounts
}

function headCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

function printTable(current: FolderCounts, baseline: FolderCounts | null) {
  const header = ['folder', ...METRICS, 'total']
  const rows: string[][] = []
  const names = new Set([...Object.keys(current), ...Object.keys(baseline ?? {})])
  const cell = (now: number, base: number | undefined) =>
    base === undefined || base === now ? String(now) : `${now} (${now > base ? '+' : ''}${now - base})`
  for (const folder of [...names].sort((a, b) => a.localeCompare(b))) {
    const now = current[folder] ?? emptyCounts()
    const base = baseline?.[folder]
    const sumNow = METRICS.reduce((s, m) => s + now[m], 0)
    const sumBase = base ? METRICS.reduce((s, m) => s + base[m], 0) : baseline ? 0 : undefined
    rows.push([folder, ...METRICS.map((m) => cell(now[m], baseline ? (base?.[m] ?? 0) : undefined)), cell(sumNow, sumBase)])
  }
  const t = totals(current)
  const tb = baseline ? totals(baseline) : null
  rows.push(['TOTAL', ...METRICS.map((m) => cell(t[m], tb?.[m])), cell(METRICS.reduce((s, m) => s + t[m], 0), tb ? METRICS.reduce((s, m) => s + tb[m], 0) : undefined)])
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)))
  const line = (r: string[]) => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ')
  console.log(line(header))
  console.log(widths.map((w) => '-'.repeat(w)).join('  '))
  rows.forEach((r, i) => {
    if (i === rows.length - 1) console.log(widths.map((w) => '-'.repeat(w)).join('  '))
    console.log(line(r))
  })
}

function main() {
  const args = new Set(process.argv.slice(2))
  const current = scan()

  if (args.has('--json')) {
    console.log(JSON.stringify({ totals: totals(current), folders: current }, null, 2))
    return
  }

  const baseline: Baseline | null = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : null
  const tracked = baseline ? METRICS.filter((m) => m in (baseline.totals ?? {})) : []
  const untracked = METRICS.filter((m) => !tracked.includes(m))
  if (baseline) for (const folder of Object.values(baseline.folders)) for (const m of untracked) folder[m] ??= 0
  const up = baseline ? rises(current, baseline.folders, tracked) : []
  if (baseline && untracked.length && !args.has('--update'))
    console.log(`(not in the baseline yet, so not checked: ${untracked.join(', ')}. Record them with --update.)\n`)

  if (args.has('--record-new') && baseline) {
    const folders: FolderCounts = {}
    for (const name of new Set([...Object.keys(current), ...Object.keys(baseline.folders)])) {
      const now = current[name] ?? emptyCounts()
      const base = baseline.folders[name]
      const merged = emptyCounts()
      for (const m of METRICS) merged[m] = tracked.includes(m) && base ? Math.max(Math.min(base[m] ?? 0, now[m]), up.some((r) => r.folder === name && r.metric === m) ? base[m] ?? 0 : 0) : now[m]
      if (METRICS.some((m) => merged[m] > 0)) folders[name] = merged
    }
    const next: Baseline = { ...baseline, generatedAt: new Date().toISOString().slice(0, 10), commit: headCommit(), totals: totals(folders), folders }
    writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 2) + '\n')
    printTable(current, folders)
    console.log(`\n✓ Recorded ${untracked.length ? untracked.join(', ') : 'no new metrics'}; lowered what went down; ${up.length} rise(s) left failing.`)
    return
  }

  if (args.has('--update') || !baseline) {
    if (up.length && !args.has('--force')) {
      printTable(current, baseline?.folders ?? null)
      console.error(`\n✗ Not updating: ${up.length} count(s) are above the baseline. Fix them, or pass --force and say why in the PR.`)
      process.exit(1)
    }
    const next: Baseline = {
      generatedAt: new Date().toISOString().slice(0, 10),
      commit: headCommit(),
      note: 'Design drift ratchet baseline. Counts may only go down. Regenerate with `npm run check:design -- --update`.',
      totals: totals(current),
      folders: current,
    }
    writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 2) + '\n')
    printTable(current, baseline?.folders ?? null)
    console.log(`\n✓ Baseline written: ${relative(ROOT, BASELINE_PATH)}`)
    return
  }

  printTable(current, baseline.folders)
  if (up.length) {
    console.error(`\n✗ Design drift went up (baseline ${baseline.generatedAt}, ${baseline.commit}):`)
    for (const r of up) console.error(`  ${r.folder}  ${r.metric}: ${r.baseline} → ${r.current}`)
    console.error('\nUse a token or a type-*/radius/shadow class instead of a one-off value. See the cleanup plan, Phase 2.')
    process.exit(1)
  }
  const went = METRICS.reduce((s, m) => s + totals(baseline.folders)[m] - totals(current)[m], 0)
  console.log(went > 0 ? `\n✓ No folder went up, ${went} fewer than the baseline. Lower it with --update.` : '\n✓ No folder went up.')
}

const invokedDirectly = process.argv[1] && /check-design-drift\.[tj]s$/.test(process.argv[1])
if (invokedDirectly) main()

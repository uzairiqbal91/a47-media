/**
 * Design inventory: one generated sheet of every screen, component, variant, token and Figma file,
 * with where each is used, its theme scope and a status column for Fish to fill in.
 * Phase 1 of 04_Design/design-system/Design-System-Cleanup_Plan_v1_2026-10-14.md.
 *
 * ── Sources ──
 *   screens      src/app/** /page.tsx (tracked files), plus the Figma Screen map cards
 *                (scripts/design-inventory/figma/screen-map-84-2.xml, mapped to routes by screen-routes.json)
 *   components   src/components/** modules: exported components, files importing them, and which routes
 *                reach them through the import graph (page + its layouts, then every import, recursively)
 *   variants     `cva()` variant axes in code, and the variant axes of every component set on
 *                Figma page 01 · Components (components-15-3.xml)
 *   tokens       every `--name:` definition in the CSS files under src/ (globals.css first), each one's
 *                `var(--name)` uses across src/ and tailwind.config.ts, matched to the A47 / Theme table on
 *                Figma page 00 · Tokens (tokens-15-2.json)
 *   Figma files  files.json (the plan's library / consumer / archive call)
 *
 * The Figma fixtures are captures from the Figma MCP (get_metadata), dated inside each file. The script
 * needs no network and no Figma access, so it runs on a clean checkout. Refresh a fixture by re-running
 * get_metadata on the page it names and saving the output.
 *
 * ── Theme scope (D10, 20 Oct) ──
 *   Product        creator app: /dashboard, /auth, /onboarding, /oauth
 *   Product (MC)   Mission Control staff pages, the client view /w/… and the MC studio
 *   Site           landing, About us, Pricing, Contact, legal, 404, the MC demo page
 *   Legacy         old newsroom / B2B pages (the hidden (marketing) group, /dashboard/clients/…),
 *                  render and email templates. Out of scope: don't touch.
 * A component's scope is the union of the scopes of the routes that reach it. One that no route reaches
 * is marked `unreached` (dead, or only used from an API route or a template).
 *
 * ── Status and owner ──
 * Every row starts as `TBC` unless a source says otherwise: a page that only redirects is `Deprecated`,
 * a Figma set named "retired" is `Deprecated`, a token the Figma theme table lists is `Approved (Figma)`,
 * a token the table marks retired is `Deprecated`, and Legacy scope is `Legacy`. The rest take the status
 * of the first family in scripts/design-inventory/statuses.json that matches them. Fish confirms by
 * family; until the file carries a `confirmed` date each one reads `<status> (proposed)`.
 *
 * Usage:
 *   npx --yes tsx scripts/design-inventory.ts                       # writes docs/design-system/Design-Inventory_v2_<date>.{md,json}
 *   npx --yes tsx scripts/design-inventory.ts --out ~/A47/04_Design/design-system
 *   npx --yes tsx scripts/design-inventory.ts --json                # rows as JSON on stdout, writes nothing
 *   npm run design:inventory
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { stripComments } from './check-design-drift'

// ───────────────────────────── types ─────────────────────────────

export type RowType = 'screen' | 'component' | 'variant' | 'token' | 'Figma file'
export type Scope = 'Product' | 'Product (MC)' | 'Site' | 'Legacy'

export interface Row {
  item: string
  type: RowType
  path: string
  figma: string
  scope: string
  used: string
  status: string
  owner: string
  replaces: string
  /** Machine-readable extras that don't fit the nine columns. */
  meta?: Record<string, unknown>
}

export interface DuplicateGroup {
  suffix: string
  count: number
  folders: Record<string, number>
  examples: string[]
}

export interface StatusFamily {
  id: string
  label: string
  status: string
  replaces?: string
  match: { type?: RowType; item?: string; path?: string; scope?: string; paths?: string[] }
  reason: string
}

export interface StatusFamilies {
  confirmed: string | null
  families: StatusFamily[]
}

export interface FamilyCount {
  id: string
  label: string
  status: string
  rows: number
  reason: string
}

export interface Inventory {
  generatedAt: string
  commit: string
  figmaCapturedAt: string
  totals: Record<string, number>
  duplicates: DuplicateGroup[]
  families: FamilyCount[]
  statusesConfirmed: string | null
  rows: Row[]
}

// ───────────────────────────── constants ─────────────────────────────

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const FIGMA_DIR = join(ROOT, 'scripts', 'design-inventory', 'figma')
const ND_FILE_KEY = 'EqAXCLtFdZJ3NY6hgVVzaI'
const TBC = 'TBC'
/** Bump when the sheet's shape or meaning changes (v2: status families). */
const SHEET_VERSION = 'v2'

const PRIMARY_TOKEN_FILES = [
  'app/globals.css',
  'components/landing/landing.css',
  'components/site/site.css',
  'components/mission-control-demo/mission-control-demo.css',
]

/** Token families the plan calls Legacy (old newsroom / B2B marketing palettes in tailwind.config.ts). */
const LEGACY_TOKEN_PREFIXES = ['--marketing-', '--editorial-', '--a47-']

/** The duplicate families the plan §2 counted, plus the ones the suffix scan finds. */
const DUPLICATE_ADVICE: Record<string, string> = {
  Dialog: 'Fold into one `ui/dialog` with three layouts: confirm, form, fullscreen preview (`RecipeDialogFrame` / `PreviewDialog`). Plan Phase 3.',
  Modal: 'Same family as *Dialog: one `ui/dialog`, three layouts. Plan Phase 3.',
  Card: 'One `patterns/MediaCard` on the #1608 card rules (hover, touch, video) and one plain `ui/card`. Everything else becomes a layout, not a component. Plan Phase 3.',
  Button: 'One `ui/button`: fold `a47Button` / `a47IconButton` (creation/button-types.ts) into `buttonVariants`; the other *Button exports become uses of it. Plan Phase 3.',
}

// ───────────────────────────── helpers ─────────────────────────────

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
}

function headCommit(): string {
  try {
    return git(['rev-parse', '--short', 'HEAD']).trim()
  } catch {
    return 'unknown'
  }
}

/** Tracked files under src/ (so git-excluded /nd-preview routes stay out), relative to src/. */
function listSrcFiles(): string[] {
  try {
    return git(['ls-files', '-z', '--', 'src'])
      .split('\0')
      .filter(Boolean)
      .map((p) => p.slice('src/'.length))
  } catch {
    throw new Error('design-inventory needs a git checkout (git ls-files failed)')
  }
}

const isTest = (p: string) => /(^|\/)__tests__\//.test(p) || /\.(test|spec)\.[tj]sx?$/.test(p)
const isCode = (p: string) => /\.(ts|tsx|js|jsx|mjs)$/.test(p) && !p.endsWith('.d.ts')

function figmaLink(nodeId: string, fileKey = ND_FILE_KEY): string {
  return `https://www.figma.com/design/${fileKey}?node-id=${nodeId.replace(':', '-')}`
}

function mdLink(text: string, url: string): string {
  return `[${text}](${url})`
}

function cell(v: string): string {
  return v.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)]
}

function decodeXml(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

// ───────────────────────────── import graph ─────────────────────────────

interface Module {
  rel: string // relative to src/
  imports: string[] // resolved module rels
  source: string
}

const RESOLVE_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs']

function resolveImport(fromRel: string, spec: string, known: Set<string>): string | null {
  let base: string
  if (spec.startsWith('@/')) base = spec.slice(2)
  else if (spec.startsWith('.')) base = relative(SRC, resolve(join(SRC, dirname(fromRel)), spec)).split('\\').join('/')
  else return null
  if (base.startsWith('..')) return null
  const candidates = [base, ...RESOLVE_EXT.map((e) => base + e), ...RESOLVE_EXT.map((e) => `${base}/index${e}`)]
  for (const c of candidates) if (known.has(c)) return c
  return null
}

function readModules(files: string[]): Map<string, Module> {
  const code = files.filter((f) => isCode(f) && !isTest(f))
  const known = new Set(code)
  const modules = new Map<string, Module>()
  const specRe = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g
  for (const rel of code) {
    const source = readFileSync(join(SRC, rel), 'utf8')
    const imports: string[] = []
    for (const m of source.matchAll(specRe)) {
      const target = resolveImport(rel, m[1], known)
      if (target && target !== rel) imports.push(target)
    }
    modules.set(rel, { rel, imports: unique(imports), source })
  }
  return modules
}

function importers(modules: Map<string, Module>): Map<string, Set<string>> {
  const by = new Map<string, Set<string>>()
  for (const m of modules.values()) for (const t of m.imports) (by.get(t) ?? by.set(t, new Set()).get(t)!).add(m.rel)
  return by
}

function reach(modules: Map<string, Module>, roots: string[]): Set<string> {
  const seen = new Set<string>()
  const stack = roots.filter((r) => modules.has(r))
  while (stack.length) {
    const rel = stack.pop()!
    if (seen.has(rel)) continue
    seen.add(rel)
    for (const t of modules.get(rel)?.imports ?? []) if (!seen.has(t)) stack.push(t)
  }
  return seen
}

// ───────────────────────────── screens ─────────────────────────────

interface Route {
  route: string
  file: string // relative to src/
  group: string // first route group, e.g. "(site)"
  roots: string[] // page + layouts
  scope: Scope
  redirectTo: string | null
}

export function routeOf(pageRel: string): { route: string; group: string } | null {
  const segs = pageRel.replace(/^app\//, '').replace(/\/?page\.tsx$/, '').split('/').filter(Boolean)
  if (segs.some((s) => s.startsWith('@'))) return null // parallel route slots have no URL
  const group = segs.find((s) => /^\(.+\)$/.test(s)) ?? ''
  const route = '/' + segs.filter((s) => !/^\(.+\)$/.test(s)).join('/')
  return { route, group }
}

export function scopeOfRoute(route: string, group: string): Scope {
  if (group === '(marketing)') return 'Legacy'
  if (group === '(site)' || group === '(landing)' || route === '/_not-found') return 'Site'
  if (route.startsWith('/mission-control/demo')) return 'Site'
  if (route.startsWith('/mission-control') || route.startsWith('/w/')) return 'Product (MC)'
  if (route.startsWith('/dashboard/clients')) return 'Legacy'
  return 'Product'
}

function layoutsFor(pageRel: string, files: Set<string>): string[] {
  const out: string[] = []
  let dir = dirname(pageRel)
  while (dir && dir !== '.') {
    for (const name of ['layout.tsx', 'loading.tsx', 'template.tsx']) if (files.has(`${dir}/${name}`)) out.push(`${dir}/${name}`)
    dir = dirname(dir)
  }
  return out
}

/** A page whose body is `redirect('/x')` and nothing rendered. */
export function redirectOnly(source: string): string | null {
  const m = source.match(/redirect\(\s*['"`]([^'"`]+)['"`]/)
  if (!m) return null
  const jsx = /return\s*\(?\s*</.test(source) || /<[A-Z][A-Za-z]*/.test(source)
  return jsx ? null : m[1]
}

function readRoutes(files: string[], modules: Map<string, Module>): Route[] {
  const set = new Set(files)
  const routes: Route[] = []
  for (const rel of files) {
    if (!/^app\/.*page\.tsx$/.test(rel) || isTest(rel)) continue
    const r = routeOf(rel)
    if (!r) continue
    routes.push({
      route: r.route,
      file: rel,
      group: r.group,
      roots: [rel, ...layoutsFor(rel, set)],
      scope: scopeOfRoute(r.route, r.group),
      redirectTo: redirectOnly(modules.get(rel)?.source ?? ''),
    })
  }
  if (set.has('app/not-found.tsx')) {
    routes.push({ route: '/_not-found', file: 'app/not-found.tsx', group: '', roots: ['app/not-found.tsx', 'app/layout.tsx'], scope: 'Site', redirectTo: null })
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route))
}

interface FigmaCard {
  id: string
  name: string
  code: string
  lane: string
  phone: boolean
}

function readScreenMap(): FigmaCard[] {
  const xml = readFileSync(join(FIGMA_DIR, 'screen-map-84-2.xml'), 'utf8')
  const cards: FigmaCard[] = []
  let lane = ''
  for (const line of xml.split('\n')) {
    const laneM = line.match(/<frame id="[^"]+" name="(Lane · [^"]+|Phone 390)"/)
    if (laneM) lane = decodeXml(laneM[1]).replace(/^Lane · /, '')
    const m = line.match(/<instance id="([^"]+)" name="([^"]+)"/)
    if (!m) continue
    const name = decodeXml(m[2])
    const phone = lane === 'Phone 390'
    const code = name.split(' · ')[0].replace(/^M-/, '')
    cards.push({ id: m[1], name, code, lane, phone })
  }
  return cards
}

// ───────────────────────────── components ─────────────────────────────

const EXPORT_RE = /export\s+(?:default\s+)?(?:async\s+)?(?:function|const|class|let)\s+([A-Z][A-Za-z0-9]*)/g
const EXPORT_LIST_RE = /export\s*\{([^}]+)\}/g

export function exportedComponents(source: string): string[] {
  const names = new Set<string>()
  for (const m of source.matchAll(EXPORT_RE)) names.add(m[1])
  const componentLike = (n: string) => /[a-z]/.test(n) && !/_/.test(n)
  for (const m of source.matchAll(EXPORT_LIST_RE)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim() ?? ''
      if (/^[A-Z][A-Za-z0-9]*$/.test(name)) names.add(name)
    }
  }
  return [...names].filter(componentLike).sort()
}

/** `variants: { variant: { a: …, b: … }, size: { … } }` inside each `cva(` call → axis → options. */
export function cvaAxes(raw: string): { name: string; axes: Record<string, string[]> }[] {
  const out: { name: string; axes: Record<string, string[]> }[] = []
  const source = stripComments(raw)
  for (const m of source.matchAll(/cva\(/g)) {
    const name = source.slice(0, m.index).match(/(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*$/)?.[1] ?? 'cva'
    const start = source.indexOf('variants', m.index ?? 0)
    if (start === -1) continue
    const open = source.indexOf('{', start)
    let depth = 0
    let close = open
    for (; close < source.length; close++) {
      if (source[close] === '{') depth++
      else if (source[close] === '}' && --depth === 0) break
    }
    const block = source.slice(open + 1, close)
    const axes: Record<string, string[]> = {}
    const key = (b: string) => b.trim().replace(/:$/, '').trim().replace(/^['"]|['"]$/g, '')
    let axis = ''
    let buf = ''
    depth = 0
    for (let j = 0; j < block.length; j++) {
      const c = block[j]
      if (c === '`' || c === "'" || c === '"') {
        let k = j + 1
        while (k < block.length && block[k] !== c) k += block[k] === '\\' ? 2 : 1
        j = k
        continue
      }
      if (c === '{') {
        if (depth === 0) axis = key(buf)
        depth++
        buf = ''
      } else if (c === '}') {
        depth--
        buf = ''
      } else if (c === ':' && depth === 1) {
        const option = key(buf)
        if (/^[A-Za-z0-9_-]+$/.test(option)) axes[axis] = unique([...(axes[axis] ?? []), option])
        buf = ''
      } else if (c === ',' || c === '\n') buf = ''
      else buf += c
    }
    if (Object.keys(axes).length) out.push({ name, axes })
  }
  return out
}

function folderOf(rel: string): string {
  const parts = rel.split('/')
  return parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0]
}

function suffixOf(name: string): string {
  const words = name.match(/[A-Z][a-z0-9]*|[A-Z]+(?![a-z])/g) ?? []
  return words.length > 1 ? words[words.length - 1] : ''
}

// ───────────────────────────── Figma components ─────────────────────────────

interface FigmaSet {
  id: string
  name: string
  variants: string[] // symbol names with "="
  parts: string[] // symbol names without "="
  axes: Record<string, string[]>
}

function readFigmaComponents(): FigmaSet[] {
  const xml = readFileSync(join(FIGMA_DIR, 'components-15-3.xml'), 'utf8')
  const lines = xml.split('\n')
  const sets: FigmaSet[] = []
  let current: FigmaSet | null = null
  for (const line of lines) {
    const indent = line.match(/^(\s*)/)![1].length
    const section = line.match(/^\s{4}<frame id="([^"]+)" name="([^"]+)"/)
    if (section && indent === 4) {
      current = { id: section[1], name: decodeXml(section[2]), variants: [], parts: [], axes: {} }
      sets.push(current)
      continue
    }
    const sym = line.match(/<symbol id="([^"]+)" name="([^"]+)"/)
    if (!sym || !current) continue
    const name = decodeXml(sym[2])
    if (name.includes('=')) {
      current.variants.push(name)
      for (const pair of name.split(',')) {
        const [k, v] = pair.split('=').map((s) => s.trim())
        if (k && v) current.axes[k] = unique([...(current.axes[k] ?? []), v])
      }
    } else current.parts.push(name)
  }
  return sets.filter((s) => s.variants.length || s.parts.length)
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// ───────────────────────────── tokens ─────────────────────────────

interface TokenDef {
  name: string
  file: string
  line: number
  selector: string
}

function readTokenDefs(files: string[]): TokenDef[] {
  const defs: TokenDef[] = []
  const css = files.filter((f) => f.endsWith('.css'))
  const ordered = [...PRIMARY_TOKEN_FILES.filter((f) => css.includes(f)), ...css.filter((f) => !PRIMARY_TOKEN_FILES.includes(f)).sort()]
  for (const file of ordered) {
    const lines = readFileSync(join(SRC, file), 'utf8').split('\n')
    const stack: string[] = []
    lines.forEach((raw, i) => {
      const line = raw.replace(/\/\*.*?\*\//g, '')
      const def = line.match(/^\s*(--[A-Za-z0-9_-]+)\s*:/)
      if (def) defs.push({ name: def[1], file, line: i + 1, selector: stack[stack.length - 1] ?? '' })
      const opens = (line.match(/\{/g) ?? []).length
      const closes = (line.match(/\}/g) ?? []).length
      if (opens > closes) stack.push(line.replace(/\{.*$/, '').trim())
      for (let k = 0; k < closes - opens; k++) stack.pop()
      if (opens === closes && opens > 0 && /\{[^}]*\}/.test(line)) {
        /* one-line rule: nothing to push */
      }
    })
  }
  return defs
}

interface FigmaTokenRow {
  nodeId: string
  group: string
  name: string
  code: string
  value: string
  use: string
}

function readFigmaTokens(): { rows: FigmaTokenRow[]; aliases: Record<string, string>; capturedAt: string } {
  const data = JSON.parse(readFileSync(join(FIGMA_DIR, 'tokens-15-2.json'), 'utf8'))
  return { rows: data.rows, aliases: data.aliases ?? {}, capturedAt: data.capturedAt }
}

// ───────────────────────────── build ─────────────────────────────

/**
 * Gives every `TBC` row the status of the first family that matches it, and counts each family.
 * A row a source already decided (redirect, Legacy, Figma theme table) is left alone.
 */
export function applyStatusFamilies(rows: Row[], file: StatusFamilies): FamilyCount[] {
  const tests = file.families.map((f) => {
    const m = f.match
    const re = (s?: string) => (s ? new RegExp(s) : null)
    const item = re(m.item), path = re(m.path), scope = re(m.scope)
    const paths = m.paths ? new Set(m.paths) : null
    return (r: Row) =>
      (!m.type || r.type === m.type) &&
      (!item || item.test(r.item)) &&
      (!path || path.test(r.path)) &&
      (!scope || scope.test(r.scope)) &&
      (!paths || paths.has(r.path))
  })
  const counts = new Map(file.families.map((f) => [f.id, 0]))
  for (const r of rows) {
    if (r.status !== TBC) continue
    const i = tests.findIndex((t) => t(r))
    if (i === -1) continue
    const f = file.families[i]
    r.status = file.confirmed ? f.status : `${f.status} (proposed)`
    if (f.replaces && !r.replaces) r.replaces = f.replaces
    r.meta = { ...r.meta, family: f.id }
    counts.set(f.id, (counts.get(f.id) ?? 0) + 1)
  }
  return file.families.map((f) => ({ id: f.id, label: f.label, status: f.status, rows: counts.get(f.id) ?? 0, reason: f.reason }))
}

export function build(): Inventory {
  const files = listSrcFiles()
  const modules = readModules(files)
  const importedBy = importers(modules)
  const routes = readRoutes(files, modules)
  const cards = readScreenMap()
  const screenRoutes: Record<string, string | null> = JSON.parse(readFileSync(join(FIGMA_DIR, 'screen-routes.json'), 'utf8')).byCode
  const figmaSets = readFigmaComponents()
  const figmaTokens = readFigmaTokens()
  const pending: Record<string, string> = JSON.parse(readFileSync(join(FIGMA_DIR, 'tokens-15-2.json'), 'utf8')).pendingInCode ?? {}
  const figmaFiles: { name: string; key: string; role: string; pages: string }[] = JSON.parse(readFileSync(join(FIGMA_DIR, 'files.json'), 'utf8')).files
  const tailwind = existsSync(join(ROOT, 'tailwind.config.ts')) ? readFileSync(join(ROOT, 'tailwind.config.ts'), 'utf8') : ''
  const allSource = [...modules.values()].map((m) => m.source).join('\n') + '\n' + files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(SRC, f), 'utf8')).join('\n')

  const rows: Row[] = []

  // reachability: route → modules, module → routes
  const routesOfModule = new Map<string, Route[]>()
  for (const r of routes) {
    for (const rel of reach(modules, r.roots)) (routesOfModule.get(rel) ?? routesOfModule.set(rel, []).get(rel)!).push(r)
  }

  // ── screens ──
  const cardsByRoute = new Map<string, FigmaCard[]>()
  for (const c of cards) {
    const route = screenRoutes[c.code]
    if (route) (cardsByRoute.get(route) ?? cardsByRoute.set(route, []).get(route)!).push(c)
  }
  for (const r of routes) {
    const linked = cardsByRoute.get(r.route) ?? []
    const literal = r.route.includes('[') || r.route === '/' ? null : (allSource.match(new RegExp(`['"\`]${r.route.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?:[?#'"\`])`, 'g')) ?? []).length
    const figma = linked.length
      ? linked
          .filter((c) => !c.phone)
          .map((c) => mdLink(c.code, figmaLink(c.id)))
          .join(' · ') + (linked.some((c) => c.phone) ? ` · phone: ${linked.filter((c) => c.phone).map((c) => mdLink(c.code, figmaLink(c.id))).join(' · ')}` : '')
      : '—'
    let status = TBC
    if (r.scope === 'Legacy') status = 'Legacy'
    if (r.redirectTo) status = `Deprecated (redirects to ${r.redirectTo})`
    rows.push({
      item: r.route,
      type: 'screen',
      path: `src/${r.file}`,
      figma,
      scope: r.scope,
      used: literal === null ? (r.route === '/' ? '—' : 'dynamic route') : `${literal} link${literal === 1 ? '' : 's'} in code`,
      status,
      owner: TBC,
      replaces: r.redirectTo ? `→ ${r.redirectTo}` : '',
      meta: { group: r.group, figmaCards: linked.map((c) => c.id), redirectTo: r.redirectTo },
    })
  }
  const codeRoutes = new Set(routes.map((r) => r.route))
  for (const c of cards.filter((c) => !c.phone)) {
    const route = screenRoutes[c.code]
    if (route && codeRoutes.has(route)) continue
    rows.push({
      item: `${c.name} (Figma only)`,
      type: 'screen',
      path: route ? `${route} (no page on staging)` : '— (a state or section, not a route)',
      figma: mdLink(c.code, figmaLink(c.id)),
      scope: c.lane === 'Signed out' ? 'Site' : 'Product',
      used: '—',
      status: TBC,
      owner: TBC,
      replaces: '',
      meta: { lane: c.lane, figmaCards: [c.id] },
    })
  }

  // ── components ──
  const componentModules = [...modules.values()].filter((m) => m.rel.startsWith('components/')).sort((a, b) => a.rel.localeCompare(b.rel))
  const figmaByName = new Map<string, FigmaSet>()
  for (const s of figmaSets) {
    figmaByName.set(norm(s.name), s)
    for (const p of s.parts) if (!figmaByName.has(norm(p))) figmaByName.set(norm(p), s)
  }
  const exportsByModule = new Map<string, string[]>()
  for (const m of componentModules) {
    const names = exportedComponents(m.source)
    exportsByModule.set(m.rel, names)
    const users = [...(importedBy.get(m.rel) ?? [])]
    const reached = routesOfModule.get(m.rel) ?? []
    const scopes = unique(reached.map((r) => r.scope))
    const live = scopes.filter((s) => s !== 'Legacy')
    const scope = scopes.length === 0 ? 'unreached' : live.length ? live.sort().join(' · ') : 'Legacy'
    const base = m.rel.split('/').pop()!.replace(/\.(tsx?|jsx?|mjs)$/, '')
    const fig = figmaByName.get(norm(base)) ?? names.map((n) => figmaByName.get(norm(n))).find(Boolean)
    const dupNames = names.filter((n) => DUPLICATE_ADVICE[suffixOf(n)])
    const routeList = unique(reached.map((r) => r.route))
    rows.push({
      item: names.length ? names.join(', ') : base,
      type: 'component',
      path: `src/${m.rel}`,
      figma: fig ? mdLink(fig.name, figmaLink(fig.id)) : '—',
      scope,
      used: `${users.length} import${users.length === 1 ? '' : 's'} · ${routeList.length} route${routeList.length === 1 ? '' : 's'}${routeList.length ? ` (${routeList.slice(0, 3).join(', ')}${routeList.length > 3 ? ', …' : ''})` : ''}`,
      status: scope === 'Legacy' ? 'Legacy' : TBC,
      owner: TBC,
      replaces: dupNames.length ? `${unique(dupNames.map(suffixOf)).join('/')} family → ${DUPLICATE_ADVICE[suffixOf(dupNames[0])].split('.')[0]}` : '',
      meta: { exports: names, importers: users.sort(), routes: routeList, folder: folderOf(m.rel), hasCva: /\bcva\(/.test(m.source) },
    })
  }

  // ── variants: code ──
  for (const m of componentModules) {
    if (!/\bcva\(/.test(m.source)) continue
    const names = exportsByModule.get(m.rel) ?? []
    const users = importedBy.get(m.rel)?.size ?? 0
    const base = m.rel.split('/').pop()!.replace(/\.(tsx?|jsx?)$/, '')
    const fig = figmaByName.get(norm(base))
    for (const { name: cvaName, axes } of cvaAxes(m.source)) {
      for (const [axis, options] of Object.entries(axes)) {
        rows.push({
          item: `${cvaName} · ${axis} = ${options.join(' | ')}`,
          type: 'variant',
          path: `src/${m.rel}`,
          figma: fig ? mdLink(fig.name, figmaLink(fig.id)) : '—',
          scope: rows.find((r) => r.type === 'component' && r.path === `src/${m.rel}`)?.scope ?? TBC,
          used: `${users} imports`,
          status: TBC,
          owner: TBC,
          replaces: m.rel === 'components/creation/button-types.ts' ? '→ `buttonVariants` in ui/button (Phase 3)' : '',
          meta: { axis, options, source: 'cva', cva: cvaName, exports: names },
        })
      }
    }
  }
  // ── variants: Figma ──
  for (const s of figmaSets) {
    const retired = /retired/i.test(s.name)
    const codeMatch = componentModules.find((m) => norm(m.rel.split('/').pop()!.replace(/\.(tsx?|jsx?)$/, '')) === norm(s.name.replace(/·.*$/, '')))
    const axisText = Object.entries(s.axes).map(([k, v]) => `${k} = ${v.join(' | ')}`)
    rows.push({
      item: `Figma ${s.name.replace(/\s*·\s*retired.*$/i, '')} · ${axisText.length ? axisText.join(' · ') : `${s.parts.length} part${s.parts.length === 1 ? '' : 's'}: ${s.parts.slice(0, 6).join(', ')}${s.parts.length > 6 ? ', …' : ''}`}`,
      type: 'variant',
      path: codeMatch ? `src/${codeMatch.rel}` : '— (no code file with this name)',
      figma: mdLink(s.name, figmaLink(s.id)),
      scope: 'Product',
      used: `${s.variants.length} variant${s.variants.length === 1 ? '' : 's'} · ${s.parts.length} part${s.parts.length === 1 ? '' : 's'}`,
      status: retired ? 'Deprecated' : TBC,
      owner: TBC,
      replaces: retired ? s.name.replace(/^.*retired[^(]*\(?(use )?/i, '→ ').replace(/\)$/, '') : '',
      meta: { nodeId: s.id, axes: s.axes, parts: s.parts, variants: s.variants },
    })
  }

  // ── tokens ──
  const defs = readTokenDefs(files)
  const byName = new Map<string, TokenDef[]>()
  for (const d of defs) (byName.get(d.name) ?? byName.set(d.name, []).get(d.name)!).push(d)
  const figmaByVar = new Map<string, FigmaTokenRow>()
  for (const t of figmaTokens.rows) {
    const m = t.code.match(/var\((--[A-Za-z0-9_-]+)\)/)
    if (m) figmaByVar.set(figmaTokens.aliases[m[1]] ?? m[1], t)
  }
  const tailwindVars = new Set([...tailwind.matchAll(/var\((--[A-Za-z0-9_-]+)\)/g)].map((m) => m[1]))
  const useCount = (name: string) => {
    const re = new RegExp(`var\\(${name.replace(/-/g, '\\-')}(?![A-Za-z0-9_-])`, 'g')
    return (allSource.match(re) ?? []).length
  }
  const seenTokens = new Set<string>()
  for (const d of defs) {
    if (seenTokens.has(d.name)) continue
    seenTokens.add(d.name)
    const all = byName.get(d.name)!
    const fig = figmaByVar.get(d.name)
    const uses = useCount(d.name)
    const legacyName = LEGACY_TOKEN_PREFIXES.some((p) => d.name.startsWith(p))
    const onlyEditorial = all.every((x) => /theme-editorial/.test(x.selector))
    let scope: string
    if (legacyName || onlyEditorial || d.file.startsWith('app/dashboard/clients')) scope = 'Legacy'
    else if (d.file.startsWith('lib/')) scope = 'TBC (not named in D10)'
    else if (/^components\/(landing|site|about|pricing|mission-control-demo)\//.test(d.file)) scope = 'Site'
    else if (d.file.startsWith('components/workspace')) scope = 'Product (MC)'
    else scope = 'Product'
    let status = TBC
    if (scope === 'Legacy') status = 'Legacy'
    else if (fig && /retired/i.test(fig.use)) status = 'Deprecated'
    else if (fig) status = 'Approved (Figma A47 / Theme)'
    const alias = fig?.value.match(/→\s*(.+)$/)?.[1]
    const selectors = unique(all.map((x) => x.selector || '(top level)'))
    rows.push({
      item: d.name,
      type: 'token',
      path: `src/${d.file}:${d.line}${all.length > 1 ? ` (+${all.length - 1} more)` : ''}`,
      figma: fig ? mdLink(fig.name, figmaLink(fig.nodeId)) : '—',
      scope,
      used: `${uses} use${uses === 1 ? '' : 's'}${tailwindVars.has(d.name) ? ' · tailwind' : ''}`,
      status,
      owner: fig ? 'Fish (values, plan §1)' : TBC,
      replaces: alias ? `alias of ${alias}` : '',
      meta: { definitions: all.map((x) => ({ file: x.file, line: x.line, selector: x.selector })), selectors, tailwind: tailwindVars.has(d.name), figmaValue: fig?.value, figmaUse: fig?.use },
    })
  }
  for (const v of [...tailwindVars].sort()) {
    if (seenTokens.has(v) || v.startsWith('--radix-')) continue
    rows.push({
      item: v,
      type: 'token',
      path: 'tailwind.config.ts (referenced, defined in no CSS file under src/)',
      figma: figmaByVar.get(v) ? mdLink(figmaByVar.get(v)!.name, figmaLink(figmaByVar.get(v)!.nodeId)) : '—',
      scope: LEGACY_TOKEN_PREFIXES.some((p) => v.startsWith(p)) ? 'Legacy' : 'Product',
      used: `${useCount(v)} uses · tailwind`,
      status: LEGACY_TOKEN_PREFIXES.some((p) => v.startsWith(p)) ? 'Legacy' : TBC,
      owner: TBC,
      replaces: '',
      meta: { definitions: [], tailwind: true, note: 'Set by next/font or by nothing' },
    })
  }
  for (const t of figmaTokens.rows) {
    const m = t.code.match(/var\((--[A-Za-z0-9_-]+)\)/)
    const name = m ? (figmaTokens.aliases[m[1]] ?? m[1]) : null
    if (name && seenTokens.has(name)) continue
    rows.push({
      item: `${t.name} (Figma only)`,
      type: 'token',
      path: name ? `${name} is in no CSS file under src/` : '— (no code syntax on the Figma table)',
      figma: mdLink(t.name, figmaLink(t.nodeId)),
      scope: 'Product',
      used: '—',
      status: name && pending[name] ? `Approved (Figma A47 / Theme), not on staging yet` : TBC,
      owner: 'Fish (values, plan §1)',
      replaces: name && pending[name] ? `lands with ${pending[name]}` : '',
      meta: { figmaValue: t.value, figmaUse: t.use, pending: name ? pending[name] : undefined },
    })
  }

  // ── Figma files ──
  for (const f of figmaFiles) {
    rows.push({
      item: f.name,
      type: 'Figma file',
      path: f.pages,
      figma: mdLink(f.key, `https://www.figma.com/design/${f.key}`),
      scope: f.role === 'archive' ? 'Legacy' : f.name.includes('Landing') || f.name.includes('Mission Control') ? 'Site' : 'Product',
      used: f.role === 'library' ? 'the library (plan Phase 1)' : f.role === 'consumer' ? 'consumer of the library' : 'to Archive',
      status: f.role === 'archive' ? 'Deprecated' : TBC,
      owner: TBC,
      replaces: '',
      meta: { role: f.role },
    })
  }

  // ── duplicates ──
  const bySuffix = new Map<string, { names: Set<string>; folders: Record<string, number> }>()
  for (const [rel, names] of exportsByModule) {
    if (rel.startsWith('components/ui/')) continue // the target shelf, not the drift (DialogContent, CardHeader…)
    for (const n of names) {
      const s = suffixOf(n)
      if (!s) continue
      const g = bySuffix.get(s) ?? bySuffix.set(s, { names: new Set(), folders: {} }).get(s)!
      if (!g.names.has(n)) {
        g.names.add(n)
        g.folders[folderOf(rel)] = (g.folders[folderOf(rel)] ?? 0) + 1
      }
    }
  }
  const duplicates: DuplicateGroup[] = [...bySuffix.entries()]
    .map(([suffix, g]) => ({ suffix, count: g.names.size, folders: g.folders, examples: [...g.names].sort().slice(0, 8) }))
    .filter((g) => g.count >= 4)
    .sort((a, b) => b.count - a.count)

  const statusFile = JSON.parse(readFileSync(join(ROOT, 'scripts', 'design-inventory', 'statuses.json'), 'utf8')) as StatusFamilies
  const families = applyStatusFamilies(rows, statusFile)

  const totals: Record<string, number> = {}
  for (const r of rows) totals[r.type] = (totals[r.type] ?? 0) + 1
  totals.rows = rows.length
  totals.TBC = rows.filter((r) => r.status === TBC).length

  return { generatedAt: new Date().toISOString().slice(0, 10), commit: headCommit(), figmaCapturedAt: figmaTokens.capturedAt, totals, duplicates, families, statusesConfirmed: statusFile.confirmed, rows }
}

// ───────────────────────────── markdown ─────────────────────────────

const HEAD = ['Item', 'Type', 'Route or file path', 'Figma', 'Theme scope', "Where it's used", 'Status', 'Owner', 'Replaces / replaced by']

function table(rows: Row[], omitType = true): string {
  const head = omitType ? HEAD.filter((h) => h !== 'Type') : HEAD
  const line = (r: Row) => {
    const cells = [r.item, r.type, r.path, r.figma, r.scope, r.used, r.status, r.owner, r.replaces]
    if (omitType) cells.splice(1, 1)
    return `| ${cells.map((c) => cell(c.startsWith('src/') || c.startsWith('--') ? `\`${c}\`` : c)).join(' | ')} |`
  }
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(line)].join('\n')
}

function statusLine(inv: Inventory): string {
  const proposed = inv.rows.filter((r) => r.status.endsWith('(proposed)')).length
  if (inv.totals.TBC === 0 && proposed === 0) return `**Every row has a status** (families confirmed ${inv.statusesConfirmed}).`
  const parts = []
  if (proposed) parts.push(`**${proposed} rows carry a proposed status** for Fish to confirm by family`)
  if (inv.totals.TBC) parts.push(`**${inv.totals.TBC} rows match no family and stay TBC**`)
  return parts.join('; ') + '.'
}

function familySection(inv: Inventory): string[] {
  const head = inv.statusesConfirmed ? `confirmed by Fish ${inv.statusesConfirmed}` : 'proposed, waiting on Fish'
  const out = ['## Status families', '', `Rows no source decides take the status of the first family they match (\`scripts/design-inventory/statuses.json\`, ${head}). Change a family there and rerun; a single row that needs a different status gets a family of its own above the broad one.`, '']
  out.push('| Family | Status | Rows | Why |')
  out.push('|---|---|---|---|')
  for (const f of inv.families) out.push(`| ${cell(f.label)} | ${f.status} | ${f.rows} | ${cell(f.reason)} |`)
  out.push('')
  return out
}

function coverNote(inv: Inventory): string {
  const comp = inv.rows.filter((r) => r.type === 'component')
  const modals = inv.duplicates.find((d) => d.suffix === 'Modal')
  const merged: DuplicateGroup[] = inv.duplicates
    .filter((d) => d.suffix !== 'Modal')
    .map((d) => {
      if (d.suffix !== 'Dialog' || !modals) return d
      const folders = { ...d.folders }
      for (const [f, n] of Object.entries(modals.folders)) folders[f] = (folders[f] ?? 0) + n
      return { ...d, suffix: 'Dialog + Modal', count: d.count + modals.count, folders }
    })
  const top = [...merged].sort((a, b) => b.count - a.count).slice(0, 5)
  const unreached = comp.filter((r) => r.scope === 'unreached').length
  const legacy = comp.filter((r) => r.scope === 'Legacy').length
  const lines: string[] = []
  lines.push(`# Design inventory · ${SHEET_VERSION} · ${inv.generatedAt}`)
  lines.push('')
  lines.push(`Generated by \`scripts/design-inventory.ts\` on \`staging\` \`${inv.commit}\` (Figma captures ${inv.figmaCapturedAt}). Phase 1 of the design-system cleanup plan. Nothing here is typed by hand: rerun the script after a merge and the numbers move.`)
  lines.push('')
  lines.push(`**What it is:** ${inv.totals.screen} screens · ${inv.totals.component} component files · ${inv.totals.variant} variant axes · ${inv.totals.token} tokens · ${inv.totals['Figma file']} Figma files. ${statusLine(inv)} ${legacy} component files are only reached by Legacy routes and ${unreached} are reached by no route at all (dead, or used only from an API route or a template).`)
  lines.push('')
  lines.push(...familySection(inv))
  lines.push('## Six calls for Fish')
  lines.push('')
  lines.push('The five biggest duplicate families, each with the pick I recommend first, then the one decision still owed from the component-library research.')
  lines.push('')
  top.forEach((g, i) => {
    const folders = Object.entries(g.folders)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([f, n]) => `${f} ${n}`)
      .join(', ')
    const key = g.suffix.startsWith('Dialog') ? 'Dialog' : g.suffix
    const advice = DUPLICATE_ADVICE[key] ?? `Keep one in \`ui/\` or \`patterns/\`, make the rest uses of it, and retire the names in Phase 3 or with the surface in Phase 6.`
    lines.push(`${i + 1}. **${g.count} \`*${g.suffix}\` exports** (${folders}). Fold them into one? **Recommended: yes.** ${advice}`)
  })
  lines.push(`${top.length + 1}. **Component-library shape** (the 20 Oct research, \`React-Design-System_Research_v1_2026-10-20.md\`). Keep Radix via shadcn with \`ui/\` for bricks and a new \`components/patterns/\` for A47 pieces, or switch the headless layer? **Recommended: keep Radix via shadcn, add \`patterns/\`, no switch.** The drift is in tokens and duplicates, not the headless layer; a later move to Base UI can go one component at a time behind the same \`ui/\` files.`)
  lines.push('')
  lines.push('## How to read the sheet')
  lines.push('')
  lines.push('- **Theme scope** follows D10: Product (creator app) · Product (MC) (Mission Control staff pages, client view, studio) · Site (landing and site pages, MC demo) · Legacy (old newsroom and B2B, out of scope). A component takes the scope of every route that reaches it through imports; `unreached` means no page or layout imports it.')
  lines.push("- **Where it's used:** screens count literal links to the route in code; components count importing files and the routes that reach them; tokens count `var(--name)` uses (`· tailwind` when `tailwind.config.ts` reads it too).")
  lines.push('- **Status** comes from a source where one exists: redirect-only pages are Deprecated, retired Figma sets are Deprecated, tokens on the Figma A47 / Theme table are Approved, Legacy scope is Legacy. Every other row takes its family\'s status from `scripts/design-inventory/statuses.json` (table above); `(proposed)` means Fish has not confirmed the families yet. The JSON twin has the same rows, each with `meta.family`.')
  lines.push('- **Replaces / replaced by** is filled where a source names it: a redirect target, a Figma alias, the plan’s Phase 3 fold for the Dialog / Card / Button families.')
  return lines.join('\n')
}

export function renderMarkdown(inv: Inventory): string {
  const out: string[] = [coverNote(inv), '']
  out.push('## Totals')
  out.push('')
  const STATUSES = ['Approved', 'Experimental', 'Deprecated', 'Legacy', TBC]
  const byStatus = (rs: Row[]) => STATUSES.map((st) => rs.filter((r) => r.status.split(' ')[0] === st).length).join(' | ')
  out.push(`| Type | Rows | ${STATUSES.join(' | ')} |`)
  out.push(`|---|---|${STATUSES.map(() => '---').join('|')}|`)
  for (const t of ['screen', 'component', 'variant', 'token', 'Figma file'] as RowType[]) {
    const rs = inv.rows.filter((r) => r.type === t)
    out.push(`| ${t} | ${rs.length} | ${byStatus(rs)} |`)
  }
  out.push(`| **all** | **${inv.totals.rows}** | ${byStatus(inv.rows)} |`)
  out.push('')
  const scopes = unique(inv.rows.map((r) => r.scope)).sort()
  out.push('| Theme scope | Screens | Components | Tokens |')
  out.push('|---|---|---|---|')
  for (const s of scopes) {
    const n = (t: RowType) => inv.rows.filter((r) => r.type === t && r.scope === s).length
    out.push(`| ${s} | ${n('screen')} | ${n('component')} | ${n('token')} |`)
  }
  out.push('')
  out.push('## Duplicate families (exported names by suffix, 4 or more)')
  out.push('')
  out.push('| Suffix | Exports | Folders | Examples |')
  out.push('|---|---|---|---|')
  for (const d of inv.duplicates) {
    const folders = Object.entries(d.folders)
      .sort((a, b) => b[1] - a[1])
      .map(([f, n]) => `${f} ${n}`)
      .join(', ')
    out.push(`| *${d.suffix} | ${d.count} | ${cell(folders)} | ${cell(d.examples.join(', '))} |`)
  }
  out.push('')

  out.push('## Screens')
  out.push('')
  out.push(table(inv.rows.filter((r) => r.type === 'screen')))
  out.push('')

  out.push('## Components')
  out.push('')
  const comps = inv.rows.filter((r) => r.type === 'component')
  const folders = unique(comps.map((r) => String(r.meta?.folder))).sort()
  for (const f of folders) {
    const rs = comps.filter((r) => r.meta?.folder === f)
    const scope = unique(rs.map((r) => r.scope)).sort().join(' · ')
    out.push(`### \`${f}\` · ${rs.length} file${rs.length === 1 ? '' : 's'} · ${scope}`)
    out.push('')
    out.push(table(rs))
    out.push('')
  }

  out.push('## Variants')
  out.push('')
  out.push('Code axes come from `cva()` calls; Figma axes from the component sets on 01 · Components. Put side by side so a Figma axis with no code twin (or the reverse) is visible.')
  out.push('')
  out.push(table(inv.rows.filter((r) => r.type === 'variant')))
  out.push('')

  out.push('## Tokens')
  out.push('')
  const tokens = inv.rows.filter((r) => r.type === 'token')
  const tokenFiles = unique(tokens.map((r) => r.path.replace(/^src\//, '').replace(/:.*$/, '').replace(/ \(.*$/, '')))
  for (const f of tokenFiles) {
    const rs = tokens.filter((r) => r.path.replace(/^src\//, '').replace(/:.*$/, '').replace(/ \(.*$/, '') === f)
    out.push(`### \`${f}\` · ${rs.length}`)
    out.push('')
    out.push(table(rs))
    out.push('')
  }

  out.push('## Figma files')
  out.push('')
  out.push(table(inv.rows.filter((r) => r.type === 'Figma file')))
  out.push('')
  return out.join('\n')
}

// ───────────────────────────── main ─────────────────────────────

function main() {
  const args = process.argv.slice(2)
  const inv = build()
  if (args.includes('--json')) {
    console.log(JSON.stringify(inv, null, 2))
    return
  }
  const outIdx = args.indexOf('--out')
  const outDir = outIdx !== -1 && args[outIdx + 1] ? resolve(args[outIdx + 1].replace(/^~/, process.env.HOME ?? '~')) : join(ROOT, 'docs', 'design-system')
  mkdirSync(outDir, { recursive: true })
  const base = join(outDir, `Design-Inventory_${SHEET_VERSION}_${inv.generatedAt}`)
  writeFileSync(`${base}.md`, renderMarkdown(inv))
  writeFileSync(`${base}.json`, JSON.stringify(inv, null, 2) + '\n')
  const t = inv.totals
  console.log(`✓ ${t.rows} rows (${t.screen} screens · ${t.component} components · ${t.variant} variants · ${t.token} tokens · ${t['Figma file']} Figma files), ${t.TBC} TBC`)
  console.log(`  ${relative(process.cwd(), base)}.md`)
  console.log(`  ${relative(process.cwd(), base)}.json`)
}

const invokedDirectly = process.argv[1] && /design-inventory\.[tj]s$/.test(process.argv[1])
if (invokedDirectly) main()

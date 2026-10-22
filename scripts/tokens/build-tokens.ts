/**
 * Builds every token output from the one record, `tokens/a47.tokens.json` (ENG-1459, design system Phase 2).
 *
 *   src/styles/tokens.css        CSS variables: base colours on :root, the semantic set on
 *                                `.theme-product`, `.theme-site` and `.theme-creator` (an alias kept so open
 *                                branches keep working), motion on :root, and the `.type-*` text styles
 *   tokens/TOKENS.md             the token table (name, value, CSS variable, Figma variable)
 *   tokens/build/figma-sync.js   plugin code that writes the tokens into A47 New Direction › A47 / Theme and
 *                                A47 / Space, reads them back and reports every difference (run with the Figma
 *                                MCP `use_figma` tool; see tokens/README.md)
 *
 * Colours are written as HSL channels (`210 14.3% 97.3%`) so Tailwind 3.4's `hsl(var(--x) / 0.9)` keeps
 * working. Each triplet is checked to convert back to the exact hex.
 *
 * Usage:
 *   npm run tokens:build            write the outputs
 *   npm run tokens:check            exit 1 if any output differs from what the JSON generates (a hand edit)
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const ROOT = process.cwd()
export const SOURCE_PATH = join(ROOT, 'tokens', 'a47.tokens.json')
export const OUTPUTS = {
  css: join(ROOT, 'src', 'styles', 'tokens.css'),
  docs: join(ROOT, 'tokens', 'TOKENS.md'),
  figma: join(ROOT, 'tokens', 'build', 'figma-sync.js'),
} as const

type Json = Record<string, unknown>

export interface Token {
  path: string // dot path, e.g. semantic.surface.stage
  type: string
  value: unknown // resolved
  ref?: string // the path a `{…}` value pointed at
  description?: string
  css?: string
  alpha?: number
  figma?: string
  figmaAlias?: string
  textTransform?: string
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────

function isToken(node: unknown): node is Json {
  return !!node && typeof node === 'object' && '$value' in (node as Json)
}

/** Flattens the DTCG tree, inheriting `$type` from groups. References stay unresolved here. */
export function flatten(tree: Json): Token[] {
  const out: Token[] = []
  const walk = (node: Json, path: string[], inherited?: string) => {
    const type = (node.$type as string | undefined) ?? inherited
    if (isToken(node)) {
      const ext = ((node.$extensions as Json | undefined)?.a47 ?? {}) as Json
      out.push({
        path: path.join('.'),
        type: type ?? 'other',
        value: node.$value,
        description: node.$description as string | undefined,
        css: ext.css as string | undefined,
        alpha: ext.alpha as number | undefined,
        figma: ext.figma as string | undefined,
        figmaAlias: ext.figmaAlias as string | undefined,
        textTransform: ext.textTransform as string | undefined,
      })
      return
    }
    for (const [key, child] of Object.entries(node)) {
      if (key.startsWith('$') || !child || typeof child !== 'object') continue
      walk(child as Json, [...path, key], type)
    }
  }
  walk(tree, [])
  return out
}

const REF = /^\{([^}]+)\}$/

/** Resolves `{base.color.rust}` references, including references inside composite values. */
export function resolve(tokens: Token[]): Token[] {
  const byPath = new Map(tokens.map((t) => [t.path, t]))
  const deref = (value: unknown, seen: string[]): unknown => {
    if (typeof value === 'string') {
      const m = value.match(REF)
      if (!m) return value
      const target = byPath.get(m[1])
      if (!target) throw new Error(`Unknown token reference ${value} (from ${seen[0]})`)
      if (seen.includes(m[1])) throw new Error(`Circular token reference: ${[...seen, m[1]].join(' → ')}`)
      return deref(target.value, [...seen, m[1]])
    }
    if (Array.isArray(value)) return value.map((v) => deref(v, seen))
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deref(v, seen)]))
    return value
  }
  return tokens.map((t) => {
    const m = typeof t.value === 'string' ? t.value.match(REF) : null
    return { ...t, ref: m ? m[1] : undefined, value: deref(t.value, [t.path]) }
  })
}

export function loadTokens(source = readFileSync(SOURCE_PATH, 'utf8')): Token[] {
  return resolve(flatten(JSON.parse(source)))
}

// ── Colour maths ─────────────────────────────────────────────────────────────────────────────────────

export function hexToRgb(hex: string): [number, number, number, number] {
  const h = hex.replace('#', '')
  if (!/^([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(h)) throw new Error(`Not a #RRGGBB(AA) colour: ${hex}`)
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
  return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  s /= 100
  l /= 100
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]
}

const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)))

/** `#F7F8F9` → `210 14.3% 97.3%`: the fewest decimals that still convert back to the exact hex. */
export function hexToHslChannels(hex: string): string {
  const [r, g, b] = hexToRgb(hex)
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  let h = 0, s = 0
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (max === rn) h = 60 * (((gn - bn) / d) % 6)
    else if (max === gn) h = 60 * ((bn - rn) / d + 2)
    else h = 60 * ((rn - gn) / d + 4)
  }
  if (h < 0) h += 360
  for (let digits = 1; digits <= 4; digits++) {
    const H = Number(h.toFixed(digits)), S = Number((s * 100).toFixed(digits)), L = Number((l * 100).toFixed(digits))
    const [r2, g2, b2] = hslToRgb(H, S, L)
    if (r2 === r && g2 === g && b2 === b) return `${trim(H, digits)} ${trim(S, digits)}% ${trim(L, digits)}%`
  }
  throw new Error(`No HSL triplet round-trips to ${hex}`)
}

// ── CSS ──────────────────────────────────────────────────────────────────────────────────────────────

const HEADER = (what: string) =>
  `GENERATED from tokens/a47.tokens.json by scripts/tokens/build-tokens.ts — ${what}\n   Do not edit: change the JSON and run \`npm run tokens:build\`. \`npm run tokens:check\` fails on a hand edit.`

const kebab = (path: string) => path.split('.').slice(-1)[0]

function rem(px: string): string {
  const n = parseFloat(px)
  return px.endsWith('px') && n < 999 ? `${trim(n / 16, 4)}rem` : px
}

function shadowCss(v: { color: string; offsetX: string; offsetY: string; blur: string; spread: string }): string {
  const [r, g, b, a] = hexToRgb(v.color)
  const zero = (x: string) => (parseFloat(x) === 0 ? '0' : x)
  return `${zero(v.offsetX)} ${zero(v.offsetY)} ${zero(v.blur)} ${zero(v.spread)} rgb(${r} ${g} ${b} / ${trim(a, 2)})`
}

function fontStack(v: unknown): string {
  return Array.isArray(v) ? v.join(', ') : String(v)
}

/** The CSS variable a semantic token reads from, when its value is another semantic token. */
function aliasVar(t: Token, byPath: Map<string, Token>): string | undefined {
  if (!t.ref?.startsWith('semantic.')) return undefined
  const target = byPath.get(t.ref)
  return target?.css ? `var(${target.css})` : undefined
}

export function buildCss(tokens: Token[]): string {
  const byPath = new Map(tokens.map((t) => [t.path, t]))
  const base = tokens.filter((t) => t.path.startsWith('base.'))
  const semantic = tokens.filter((t) => t.path.startsWith('semantic.'))
  const type = tokens.filter((t) => t.path.startsWith('type.'))
  const lines: string[] = [`/* ${HEADER('every colour, radius, type style, shadow and motion value.')} */`, '']

  // :root — base primitives (hex for the site stylesheets, `-rgb` channels for alpha), space, shadow, motion.
  lines.push(':root {')
  lines.push('  /* Base colours. Site stylesheets read these (`var(--color-rust)`, `rgb(var(--color-rust-rgb) / .08)`). */')
  for (const t of base.filter((t) => t.type === 'color')) {
    const [r, g, b] = hexToRgb(String(t.value))
    lines.push(`  --color-${kebab(t.path)}: ${String(t.value).toUpperCase()};`)
    lines.push(`  --color-${kebab(t.path)}-rgb: ${r} ${g} ${b};`)
  }
  lines.push('', '  /* Space (Figma A47 / Space). */')
  for (const t of base.filter((t) => t.path.startsWith('base.space.'))) lines.push(`  --space-${kebab(t.path)}: ${t.value};`)
  lines.push('', '  /* Shadow. */')
  for (const t of base.filter((t) => t.type === 'shadow')) lines.push(`  ${t.css}: ${shadowCss(t.value as never)};`)
  lines.push('', '  /* Motion (D8): fast = colour, fades and the reduced-motion cap; base = most UI; slow = layout moves.')
  lines.push('     Reduced motion: no transforms, fades at most --motion-fast. Tailwind: duration-fast/base/slow, ease-motion-out/in-out. */')
  for (const t of base.filter((t) => t.type === 'duration')) lines.push(`  ${t.css}: ${t.value};`)
  for (const t of base.filter((t) => t.type === 'cubicBezier')) lines.push(`  ${t.css}: cubic-bezier(${(t.value as number[]).join(', ')});`)
  lines.push('}', '')

  // Semantic — one look (D1) on one base (D2).
  lines.push('/* One look (D1) on one base (D2). `.theme-creator` is an alias of `.theme-product` (both keep working until')
  lines.push('   Phase 7 removes the old names). `.theme-a47` on <html> no longer changes any value. */')
  lines.push('.theme-product,')
  lines.push('.theme-site,')
  lines.push('.theme-creator {')
  let group = ''
  for (const t of semantic) {
    if (!t.css) continue
    const g = t.path.split('.')[1]
    if (g !== group) {
      lines.push(`${group ? '\n' : ''}  /* ${g} */`)
      group = g
    }
    const figma = t.figma ? `  /* ${t.figma} */` : ''
    if (t.type === 'color') {
      const alias = aliasVar(t, byPath)
      const note = [String(t.value).toUpperCase(), t.figma].filter(Boolean).join(' · ')
      lines.push(alias ? `  ${t.css}: ${alias};${figma}` : `  ${t.css}: ${hexToHslChannels(String(t.value))};  /* ${note} */`)
      if (t.alpha !== undefined) lines.push(`  ${t.css}-alpha: ${t.alpha};`)
    } else if (t.type === 'dimension') {
      lines.push(`  ${t.css}: ${rem(String(t.value))};${figma}`)
    } else if (t.type === 'fontFamily') {
      lines.push(`  ${t.css}: ${fontStack(t.value)};${figma}`)
    } else {
      lines.push(`  ${t.css}: ${t.value};${figma}`)
    }
  }
  lines.push('}', '')

  // Type — not scoped to a theme any more; the theme-scoped selector keeps 0,2,0 so it still beats
  // `.theme-creator h1…h6 { font-family; letter-spacing }` (0,1,1) in globals.css.
  lines.push('/* Text styles (D6). Usable anywhere; inside a theme the selector is 0,2,0 so it beats `.theme-creator h1…h6`. */')
  for (const t of type) {
    const v = t.value as { fontFamily: unknown; fontWeight: number; fontSize: string; lineHeight: string; letterSpacing: string }
    const name = `type-${kebab(t.path)}`
    const isHeading = fontStack(v.fontFamily).includes('fraunces')
    const family = isHeading ? 'font-family: var(--font-heading); font-feature-settings: var(--font-heading-features);' : `font-family: ${fontStack(v.fontFamily)};`
    const transform = t.textTransform ? ` text-transform: ${t.textTransform};` : ''
    lines.push(
      `.${name}, :is(.theme-product, .theme-site, .theme-creator) .${name} { ${family} font-weight: ${v.fontWeight}; font-size: ${v.fontSize}; line-height: ${v.lineHeight}; letter-spacing: ${v.letterSpacing};${transform} }`,
    )
  }
  return lines.join('\n') + '\n'
}

// ── Docs ─────────────────────────────────────────────────────────────────────────────────────────────

function displayValue(t: Token): string {
  if (t.type === 'color') return `\`${String(t.value).toUpperCase()}\`${t.alpha !== undefined ? ` @ ${Math.round(t.alpha * 100)}%` : ''}`
  if (t.type === 'cubicBezier') return `\`cubic-bezier(${(t.value as number[]).join(', ')})\``
  if (t.type === 'shadow') return `\`${shadowCss(t.value as never)}\``
  if (t.type === 'fontFamily') return `\`${fontStack(t.value)}\``
  if (t.type === 'typography') {
    const v = t.value as { fontWeight: number; fontSize: string; lineHeight: string; letterSpacing: string; fontFamily: unknown }
    const px = (r: string) => `${parseFloat(r) * 16}`
    return `${fontStack(v.fontFamily).includes('fraunces') ? 'Fraunces' : 'Inter'} ${v.fontWeight} · ${px(v.fontSize)}/${px(v.lineHeight)}${v.letterSpacing !== '0' ? ` · ${v.letterSpacing}` : ''}${t.textTransform ? ' · uppercase' : ''}`
  }
  return `\`${String(t.value)}\``
}

export function buildDocs(tokens: Token[]): string {
  const row = (cells: string[]) => `| ${cells.join(' | ')} |`
  const out: string[] = [
    '# A47 tokens',
    '',
    `<!-- ${HEADER('the token table.')} -->`,
    '',
    'One record: `tokens/a47.tokens.json`. Values follow design system D1–D10 (Fish, 20 Oct 2026). Fish approves every value; Haris reviews the PR.',
    '',
    '## Base colours',
    '',
    row(['Token', 'Value', 'CSS', 'Use']),
    row(['---', '---', '---', '---']),
  ]
  for (const t of tokens.filter((t) => t.path.startsWith('base.color.'))) out.push(row([`\`${kebab(t.path)}\``, displayValue(t), `\`--color-${kebab(t.path)}\``, t.description ?? '']))
  out.push('', '## Semantic (`.theme-product`, `.theme-site`, `.theme-creator`)', '', row(['Token', 'Value', 'CSS', 'Figma']), row(['---', '---', '---', '---']))
  for (const t of tokens.filter((t) => t.path.startsWith('semantic.') && t.css)) {
    const value = t.ref?.startsWith('semantic.') ? `→ \`${t.ref.replace('semantic.', '')}\`` : displayValue(t)
    out.push(row([`\`${t.path.replace('semantic.', '')}\``, value, `\`${t.css}\``, t.figma ? `\`${t.figma}\`` : '']))
  }
  out.push('', '## Motion, shadow, space', '', row(['Token', 'Value', 'CSS']), row(['---', '---', '---']))
  for (const t of tokens.filter((t) => t.css && t.path.startsWith('base.'))) out.push(row([`\`${t.path.replace('base.', '')}\``, displayValue(t), `\`${t.css}\``]))
  for (const t of tokens.filter((t) => t.path.startsWith('base.space.'))) out.push(row([`\`${t.path.replace('base.', '')}\``, displayValue(t), `\`--space-${kebab(t.path)}\``]))
  out.push('', '## Text styles', '', row(['Class', 'Style', 'Note']), row(['---', '---', '---']))
  for (const t of tokens.filter((t) => t.path.startsWith('type.'))) out.push(row([`\`.type-${kebab(t.path)}\``, displayValue(t), t.description ?? '']))
  return out.join('\n') + '\n'
}

// ── Figma ────────────────────────────────────────────────────────────────────────────────────────────

export interface FigmaVar {
  collection: string
  name: string
  type: 'COLOR' | 'FLOAT' | 'STRING'
  value: string | number | { r: number; g: number; b: number; a: number }
  alias?: string
  web?: string
}

function figmaFont(v: unknown): string {
  const first = Array.isArray(v) ? String(v[0]) : String(v)
  const m = first.match(/--font-([a-z]+)/)
  return m ? m[1][0].toUpperCase() + m[1].slice(1) : first.replace(/"/g, '')
}

export function figmaVariables(tokens: Token[]): FigmaVar[] {
  const byPath = new Map(tokens.map((t) => [t.path, t]))
  const out: FigmaVar[] = []
  for (const t of tokens) {
    if (t.path.startsWith('base.space.')) {
      out.push({ collection: 'A47 / Space', name: `space/${kebab(t.path)}`, type: 'FLOAT', value: parseFloat(String(t.value)), web: String(t.value) })
      continue
    }
    if (!t.figma) continue
    const theme = 'A47 / Theme'
    const aliasTarget = t.figmaAlias ?? (t.ref?.startsWith('semantic.') ? byPath.get(t.ref)?.figma : undefined)
    const web = t.css ? (t.type === 'color' ? `hsl(var(${t.css}))` : `var(${t.css})`) : undefined
    if (t.type === 'color') {
      const [r, g, b] = hexToRgb(String(t.value))
      const ch = (n: number) => Number((n / 255).toFixed(4))
      out.push({ collection: theme, name: t.figma, type: 'COLOR', value: { r: ch(r), g: ch(g), b: ch(b), a: t.alpha ?? 1 }, alias: aliasTarget, web })
    } else if (t.type === 'dimension') {
      out.push({ collection: theme, name: t.figma, type: 'FLOAT', value: parseFloat(String(t.value)), web })
    } else if (t.type === 'duration') {
      out.push({ collection: theme, name: t.figma, type: 'FLOAT', value: parseFloat(String(t.value)), web })
    } else if (t.type === 'number') {
      out.push({ collection: theme, name: t.figma, type: 'FLOAT', value: Number(t.value), web })
    } else if (t.type === 'cubicBezier') {
      out.push({ collection: theme, name: t.figma, type: 'STRING', value: `cubic-bezier(${(t.value as number[]).join(', ')})`, web })
    } else if (t.type === 'fontFamily') {
      out.push({ collection: theme, name: t.figma, type: 'STRING', value: figmaFont(t.value), web: t.css ? `var(${t.css})` : undefined })
    }
  }
  return out
}

/** Plugin code for the Figma MCP `use_figma` tool. Pass `DRY_RUN = true` to only report. */
export function buildFigmaSync(tokens: Token[]): string {
  const vars = figmaVariables(tokens)
  return `/* ${HEADER('Figma sync for A47 New Direction (EqAXCLtFdZJ3NY6hgVVzaI).')}
   Run this whole file with the Figma MCP use_figma tool. It writes each token into its collection's first mode, sets
   the WEB code syntax, then reads every variable back and returns the differences (empty = in sync).
   Set DRY_RUN to true to only report. Variables in Figma that the JSON doesn't name are listed, never deleted. */
const DRY_RUN = false;
const TOKENS = [
${vars.map((v) => ' ' + JSON.stringify(v)).join(',\n')}
];

const scopesFor = (t) => t.type === 'COLOR' ? ['ALL_FILLS', 'STROKE_COLOR', 'EFFECT_COLOR'] : t.name.startsWith('opacity/') ? ['OPACITY'] : t.name.startsWith('radius/') ? ['CORNER_RADIUS'] : t.type === 'FLOAT' ? ['GAP', 'WIDTH_HEIGHT'] : ['FONT_FAMILY', 'TEXT_CONTENT'];
const close = (a, b) => Math.abs(a - b) < 0.002;
const same = (t, v) => {
  if (t.alias) return v && v.type === 'VARIABLE_ALIAS' ? v.id : false;
  if (t.type === 'COLOR') return v && 'r' in v && close(v.r, t.value.r) && close(v.g, t.value.g) && close(v.b, t.value.b) && close('a' in v ? v.a : 1, t.value.a);
  if (typeof t.value === 'number') return typeof v === 'number' && Math.abs(v - t.value) < 1e-4; // Figma stores float32
  return v === t.value;
};
const show = (v) => (v && typeof v === 'object' ? ('r' in v ? '#' + [v.r, v.g, v.b].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase() + (v.a !== undefined && v.a < 1 ? ' @' + Math.round(v.a * 100) + '%' : '') : v.type === 'VARIABLE_ALIAS' ? 'alias ' + v.id : JSON.stringify(v)) : JSON.stringify(v));

const collections = await figma.variables.getLocalVariableCollectionsAsync();
const report = { written: [], created: [], codeSyntax: [], mismatches: [], extraInFigma: [] };
const all = {};
for (const c of collections) for (const id of c.variableIds) { const v = await figma.variables.getVariableByIdAsync(id); all[c.name + '::' + v.name] = { v, c }; }

for (const t of TOKENS) {
  const c = collections.find((x) => x.name === t.collection);
  if (!c) { report.mismatches.push(t.collection + ' collection missing'); continue; }
  const mode = c.modes[0].modeId;
  let entry = all[t.collection + '::' + t.name];
  if (!entry) {
    if (DRY_RUN) { report.created.push(t.name + ' (would create)'); continue; }
    const v = figma.variables.createVariable(t.name, c, t.type);
    v.scopes = scopesFor(t);
    entry = all[t.collection + '::' + t.name] = { v, c };
    report.created.push(t.name);
  }
  const v = entry.v;
  const current = v.valuesByMode[mode];
  let want = t.value;
  if (t.alias) {
    const target = all[t.collection + '::' + t.alias];
    if (!target) { report.mismatches.push(t.name + ': alias target ' + t.alias + ' missing'); continue; }
    want = { type: 'VARIABLE_ALIAS', id: target.v.id };
  }
  const ok = t.alias ? current && current.type === 'VARIABLE_ALIAS' && current.id === want.id : same(t, current);
  if (!ok) {
    report.written.push(t.name + ': ' + show(current) + ' → ' + show(want));
    if (!DRY_RUN) v.setValueForMode(mode, want);
  }
  if (t.web && (v.codeSyntax || {}).WEB !== t.web) {
    report.codeSyntax.push(t.name + ': ' + ((v.codeSyntax || {}).WEB || '—') + ' → ' + t.web);
    if (!DRY_RUN) v.setVariableCodeSyntax('WEB', t.web);
  }
}

// Read back.
const names = new Set(TOKENS.map((t) => t.collection + '::' + t.name));
for (const t of TOKENS) {
  const entry = all[t.collection + '::' + t.name];
  if (!entry) continue;
  const v = await figma.variables.getVariableByIdAsync(entry.v.id);
  const c = collections.find((x) => x.name === t.collection);
  const now = v.valuesByMode[c.modes[0].modeId];
  const ok = t.alias ? now && now.type === 'VARIABLE_ALIAS' && now.id === all[t.collection + '::' + t.alias].v.id : same(t, now);
  if (!ok && !DRY_RUN) report.mismatches.push(t.name + ': Figma ' + show(now) + ' ≠ JSON ' + show(t.value));
}
for (const key of Object.keys(all)) if (!names.has(key) && TOKENS.some((t) => key.startsWith(t.collection + '::'))) report.extraInFigma.push(key.split('::')[1]);
return { dryRun: DRY_RUN, tokens: TOKENS.length, ...report, inSync: DRY_RUN ? report.written.length + report.created.length + report.codeSyntax.length === 0 : report.mismatches.length === 0 };
`
}

// ── Main ─────────────────────────────────────────────────────────────────────────────────────────────

export function buildAll(source?: string): Record<keyof typeof OUTPUTS, string> {
  const tokens = loadTokens(source)
  return { css: buildCss(tokens), docs: buildDocs(tokens), figma: buildFigmaSync(tokens) }
}

function main() {
  const check = process.argv.includes('--check')
  const built = buildAll()
  const stale: string[] = []
  for (const key of Object.keys(OUTPUTS) as (keyof typeof OUTPUTS)[]) {
    const path = OUTPUTS[key]
    if (check) {
      let onDisk = ''
      try {
        onDisk = readFileSync(path, 'utf8')
      } catch {}
      if (onDisk !== built[key]) stale.push(path.replace(ROOT + '/', ''))
    } else {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, built[key])
      console.log(`✓ ${path.replace(ROOT + '/', '')}`)
    }
  }
  if (check) {
    if (stale.length) {
      console.error(`✗ Out of date or edited by hand: ${stale.join(', ')}\n  Change tokens/a47.tokens.json and run \`npm run tokens:build\`.`)
      process.exit(1)
    }
    console.log('✓ Token outputs match tokens/a47.tokens.json.')
  }
}

if (process.argv[1] && /build-tokens\.[tj]s$/.test(process.argv[1])) main()

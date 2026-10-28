/**
 * The token tables for the staff catalogue (ENG-1715), read from the one token source
 * `tokens/a47.tokens.json` at build time. Nothing here is a copy of a value: change the JSON and run
 * `npm run tokens:build`, and the catalogue follows on the next deploy.
 *
 * Same reading rules as `scripts/tokens/build-tokens.ts` (DTCG groups inherit `$type`, `{a.b.c}`
 * values point at another token), kept as a small pure module so it can run in the browser bundle.
 */
import source from '../../../../tokens/a47.tokens.json'

type Json = Record<string, unknown>

export interface CatalogueToken {
  /** Dot path in the JSON, e.g. `semantic.surface.stage`. */
  path: string
  /** Last part of the path, e.g. `stage`. */
  name: string
  /** The group it sits in, e.g. `semantic.surface`. */
  group: string
  type: string
  /** Resolved value (references followed). */
  value: unknown
  /** The token a `{…}` value pointed at, e.g. `base.color.charcoal`. */
  ref?: string
  description?: string
  css?: string
  alpha?: number
  figma?: string
  textTransform?: string
}

const REF = /^\{([^}]+)\}$/

function isToken(node: unknown): node is Json {
  return !!node && typeof node === 'object' && '$value' in (node as Json)
}

export function readTokens(tree: Json = source as unknown as Json): CatalogueToken[] {
  const flat: CatalogueToken[] = []
  const walk = (node: Json, path: string[], inherited?: string) => {
    const type = (node.$type as string | undefined) ?? inherited
    if (isToken(node)) {
      const ext = ((node.$extensions as Json | undefined)?.a47 ?? {}) as Json
      flat.push({
        path: path.join('.'),
        name: path[path.length - 1],
        group: path.slice(0, -1).join('.'),
        type: type ?? 'other',
        value: node.$value,
        description: node.$description as string | undefined,
        css: ext.css as string | undefined,
        alpha: ext.alpha as number | undefined,
        figma: ext.figma as string | undefined,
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

  const byPath = new Map(flat.map((t) => [t.path, t]))
  const deref = (value: unknown, seen: string[]): unknown => {
    if (typeof value === 'string') {
      const m = value.match(REF)
      if (!m) return value
      const target = byPath.get(m[1])
      if (!target || seen.includes(m[1])) return value
      return deref(target.value, [...seen, m[1]])
    }
    if (Array.isArray(value)) return value.map((v) => deref(v, seen))
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deref(v, seen)]))
    return value
  }
  return flat.map((t) => {
    const m = typeof t.value === 'string' ? t.value.match(REF) : null
    return { ...t, ref: m ? m[1] : undefined, value: deref(t.value, [t.path]) }
  })
}

export interface ColourGroup {
  /** `base.color` or `semantic.surface` … */
  id: string
  title: string
  tokens: Array<CatalogueToken & { cssVar: string; hex: string; swatch: string }>
}

const GROUP_TITLES: Record<string, string> = {
  'base.color': 'Base colours',
  'base.color.site': 'Site colours',
  'semantic.surface': 'Surface',
  'semantic.text': 'Text',
  'semantic.border': 'Border',
  'semantic.action': 'Action',
  'semantic.accent': 'Accent',
  'semantic.focus': 'Focus',
  'semantic.status': 'Status',
  'semantic.chart': 'Chart',
  'semantic.port': 'Power Studio ports',
  'semantic.sidebar': 'Sidebar',
}

/**
 * Colour tokens, grouped as the JSON groups them. `swatch` is the CSS that paints the live variable:
 * base colours are hex variables (`--color-rust`, including nested groups such as `base.color.site`),
 * semantic ones HSL channels (`--primary`) with an optional companion alpha. The variable name is the
 * last path segment, the same rule as `scripts/tokens/build-tokens.ts`. Painting the variable, not the
 * JSON value, shows what the page really gets.
 */
export function colourGroups(tokens: CatalogueToken[] = readTokens()): ColourGroup[] {
  const groups = new Map<string, ColourGroup>()
  for (const t of tokens) {
    if (t.type !== 'color' || typeof t.value !== 'string') continue
    const isBase = t.path.startsWith('base.color.')
    const cssVar = isBase ? `--color-${t.name}` : t.css
    if (!cssVar) continue
    const swatch = isBase
      ? `var(${cssVar})`
      : t.alpha != null
        ? `hsl(var(${cssVar}) / ${t.alpha})`
        : `hsl(var(${cssVar}))`
    const group = groups.get(t.group) ?? { id: t.group, title: GROUP_TITLES[t.group] ?? t.group, tokens: [] }
    group.tokens.push({ ...t, cssVar, hex: t.value, swatch })
    groups.set(t.group, group)
  }
  return [...groups.values()]
}

export interface TypeStyle {
  name: string
  className: string
  fontFamily: 'Fraunces' | 'Inter'
  fontWeight: number
  fontSize: string
  lineHeight: string
  letterSpacing: string
  uppercase: boolean
  description?: string
}

const remToPx = (v: string) => (v.endsWith('rem') ? `${Math.round(parseFloat(v) * 16 * 100) / 100}` : v.replace('px', ''))

/** The `type-*` scale, in JSON order. */
export function typeStyles(tokens: CatalogueToken[] = readTokens()): TypeStyle[] {
  return tokens
    .filter((t) => t.type === 'typography')
    .map((t) => {
      const v = t.value as { fontFamily: unknown; fontWeight: number; fontSize: string; lineHeight: string; letterSpacing: string }
      const family = Array.isArray(v.fontFamily) ? String(v.fontFamily[0]) : String(v.fontFamily)
      return {
        name: t.name,
        className: `type-${t.name}`,
        fontFamily: family.includes('fraunces') ? 'Fraunces' : 'Inter',
        fontWeight: v.fontWeight,
        fontSize: `${remToPx(v.fontSize)}`,
        lineHeight: `${remToPx(v.lineHeight)}`,
        letterSpacing: v.letterSpacing,
        uppercase: t.textTransform === 'uppercase',
        description: t.description,
      }
    })
}

/** Radii (`semantic.radius.*`) with their Tailwind names. */
export function radii(tokens: CatalogueToken[] = readTokens()) {
  const tailwind: Record<string, string> = { card: 'rounded-card', control: 'rounded-control', pill: 'rounded-pill' }
  return tokens
    .filter((t) => t.group === 'semantic.radius')
    .map((t) => ({ ...t, value: String(t.value), tailwind: tailwind[t.name] ?? `rounded-${t.name}` }))
}

/** Motion durations and easings (`base.motion.*`). */
export function motion(tokens: CatalogueToken[] = readTokens()) {
  const durations = tokens
    .filter((t) => t.group === 'base.motion.duration')
    .map((t) => ({ ...t, value: String(t.value), tailwind: `duration-${t.name}` }))
  const easings = tokens
    .filter((t) => t.group === 'base.motion.ease')
    .map((t) => ({ ...t, value: `cubic-bezier(${(t.value as number[]).join(', ')})`, tailwind: `ease-motion-${t.name}` }))
  return { durations, easings }
}

/**
 * STRUCTURAL GUARD (U13 · ENG-257 / D6): the graphic brand-voice builder reads NO
 * `json_payload` fields.
 *
 * The defect this pins shut: `render-native-graphic.ts` hand-rolled a four-field brand voice
 * (`tone_style`/`brand_voice`/`target_audience`/`editorial_perspective`) straight off the
 * pinned `lens_versions.json_payload` — a private reconstruction of the lens that drifted from
 * what every text path reads through the shared assembly, and that sent NO voice for a lens
 * whose guidance lives in its approved document.
 *
 * The anchors are SCHEMA names — the four payload field keys, a `.json_payload` property
 * dereference, a `json_payload` DESTRUCTURING bind, and keyless `Object.entries/keys/values`
 * enumeration over a destructured alias — never local variable or function names, so renaming
 * the builder cannot evade the guard (proven below on a renamed replant). The SELECT string and
 * an imported row type may still SAY `json_payload` (they carry the row to the shared helper);
 * what is forbidden is reading fields off it here.
 *
 * Round 2 widening: `const { json_payload: p } = row` has no leading dot, so the deref anchor
 * alone missed it, and `Object.entries(p)` names no field key, so the four key anchors missed
 * that — together a complete evasion (proven below as a positive control). The destructure rule
 * now flags the bind itself AND records the alias, and enumeration over a recorded alias is a
 * second, separate hit.
 *
 * Known honest limits, stated: an alias created by plain assignment (`const p = row.json_payload`)
 * is caught by the deref anchor, but an alias-of-an-alias chain longer than one destructure is
 * not tracked; and a REQUIRED-key inline type annotation `{ json_payload: SomeType }` would
 * false-positive the destructure rule (the file uses the imported `LensVersionForAssembly`, so
 * this fails LOUD on a style this file does not use, never silently).
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SOURCE_PATH = resolve(process.cwd(), 'src/lib/content/render-native-graphic.ts')

/** The four `lens_versions.json_payload` keys the pre-U13 builder reconstructed from. */
const PAYLOAD_FIELD_KEYS = [
  'tone_style',
  'brand_voice',
  'target_audience',
  'editorial_perspective',
] as const

/**
 * `json_payload` bound in DESTRUCTURING position: `{ json_payload }`, `{ json_payload: p }`,
 * `{ json_payload = ... }`, or mid-pattern `, json_payload,`. The terminator class `[,}=]`
 * deliberately EXCLUDES `)`, so the `.select()` literal's `( lens_type, json_payload )` never
 * matches, and the required `:`-then-identifier alias shape never matches the OPTIONAL-key type
 * annotation `json_payload?:`.
 */
const DESTRUCTURE_BIND = /[{,]\s*json_payload\s*(?::\s*([A-Za-z_$][\w$]*))?\s*[,}=]/g

function graphicLensViolations(source: string): string[] {
  const violations: string[] = []
  for (const key of PAYLOAD_FIELD_KEYS) {
    if (source.includes(key)) violations.push(`references schema field key "${key}"`)
  }
  // A property ACCESS on json_payload (`.json_payload` / `?.json_payload`) is how a local
  // reconstruction starts. Mentions WITHOUT a leading dot — the .select() literal, a row type
  // annotation — carry the row without reading it and stay legal.
  if (/[.]\s*json_payload/.test(source)) violations.push('dereferences json_payload')
  // A DESTRUCTURING bind reads the payload with no leading dot — the round-2 evasion. Record
  // the alias each bind introduces (shorthand binds `json_payload` itself).
  const aliases = new Set<string>()
  DESTRUCTURE_BIND.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = DESTRUCTURE_BIND.exec(source)) !== null) {
    violations.push('binds json_payload by destructuring')
    aliases.add(m[1] ?? 'json_payload')
  }
  // Keyless enumeration over a destructured alias: `Object.entries(p)` names no field key, so
  // the four anchors above cannot see it — treat it as its own hit.
  for (const alias of aliases) {
    if (new RegExp(`Object\\s*\\.\\s*(?:entries|keys|values)\\s*\\(\\s*${alias}\\b`).test(source)) {
      violations.push(`enumerates destructured payload alias "${alias}" keylessly`)
    }
  }
  return violations
}

describe('render-native-graphic reads the lens ONLY through the shared brief', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8')

  it('carries no json_payload field reads and no payload dereference', () => {
    expect(graphicLensViolations(source)).toEqual([])
  })

  it('routes brand voice through buildLensVoiceBrief (the sanctioned channel)', () => {
    expect(source).toContain("from '@/lib/lens/lens-brief'")
    expect(source).toMatch(/buildLensVoiceBrief\(/)
  })

  it('still SELECTs lens_type — the assembly throws without it, and that throw is the fail-loud', () => {
    expect(source).toMatch(/lens_versions!runs_lens_version_id_fkey\s*\(\s*lens_type,\s*json_payload\s*\)/)
  })

  // ─── Negative fixtures: the predicate reds on the planted original, under any local names ───

  const PLANTED_ORIGINAL = `
function buildBrandVoice(lensPayload: Record<string, unknown> | null | undefined): string {
  if (!lensPayload) return ''
  const parts: string[] = []
  const p = lensPayload as Record<string, string>
  if (p.tone_style) parts.push(\`Tone style: \${p.tone_style}\`)
  if (p.brand_voice) parts.push(\`Brand voice: \${p.brand_voice}\`)
  if (p.target_audience) parts.push(\`Target audience: \${p.target_audience}\`)
  if (p.editorial_perspective) parts.push(\`Editorial perspective: \${p.editorial_perspective}\`)
  return parts.join('\\n')
}
const runLensPayload = (runData as { lens_versions?: { json_payload?: Record<string, unknown> } } | null)
  ?.lens_versions?.json_payload
`

  it('reds on the planted pre-U13 original', () => {
    const violations = graphicLensViolations(source + PLANTED_ORIGINAL)
    expect(violations.length).toBeGreaterThanOrEqual(PAYLOAD_FIELD_KEYS.length)
    expect(violations).toContain('dereferences json_payload')
  })

  it('reds on the original with every LOCAL name renamed — the anchors are schema names', () => {
    const renamed = PLANTED_ORIGINAL
      .replace(/buildBrandVoice/g, 'composeVoiceHint')
      .replace(/lensPayload/g, 'cfg')
      .replace(/runLensPayload/g, 'hint')
      .replace(/\bp\b/g, 'q')
    const violations = graphicLensViolations(source + renamed)
    expect(violations.length).toBeGreaterThanOrEqual(PAYLOAD_FIELD_KEYS.length)
    expect(violations).toContain('dereferences json_payload')
  })

  // ─── Round-2 positive controls: the destructure + keyless-enumeration evasion ───

  // No leading-dot deref, no field key anywhere: pre-round-2 this passed the guard clean.
  const EVASION_DESTRUCTURE_ENUM = `
const { json_payload: p } = runLensVersion ?? {}
const voiceParts = Object.entries(p)
  .map(([k, v]) => (typeof v === 'string' && v ? k + ': ' + v : ''))
  .filter(Boolean)
`

  it('reds on the aliased-destructure + Object.entries evasion — both hits, separately named', () => {
    const violations = graphicLensViolations(source + EVASION_DESTRUCTURE_ENUM)
    expect(violations).toContain('binds json_payload by destructuring')
    expect(violations).toContain('enumerates destructured payload alias "p" keylessly')
  })

  it('reds on the SHORTHAND destructure + Object.keys form too', () => {
    const evasion = `
const { json_payload } = runLensVersion ?? {}
const keys = Object.keys(json_payload)
`
    const violations = graphicLensViolations(source + evasion)
    expect(violations).toContain('binds json_payload by destructuring')
    expect(violations).toContain('enumerates destructured payload alias "json_payload" keylessly')
  })

  // ─── Round-2 negative fixtures: one per conjunct of the widened predicate ───

  it('stays green on the .select() literal — the `)` terminator is outside the destructure class', () => {
    const legal = `const q = 'client_workspace_id, metadata, lens_versions!fk ( lens_type, json_payload )'`
    expect(graphicLensViolations(legal)).toEqual([])
  })

  it('stays green on an OPTIONAL-key inline type annotation — `?:` is not a destructure', () => {
    const legal = `const row = runData as { lens_versions?: { json_payload?: Record<string, unknown> } } | null`
    // The deref rule must not fire either: there is no dot before json_payload here.
    expect(graphicLensViolations(legal)).toEqual([])
  })

  it('stays green on Object.entries over a NON-payload value — enumeration alone is not a hit', () => {
    const legal = `const entries = Object.entries(imageBranding)`
    expect(graphicLensViolations(legal)).toEqual([])
  })
})

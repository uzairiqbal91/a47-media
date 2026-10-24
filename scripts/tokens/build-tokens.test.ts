/**
 * ENG-1459: one token source. The generated files must match what tokens/a47.tokens.json produces (a hand edit
 * fails here), every colour triplet must convert back to its exact hex, and the D1–D10 values must hold.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OUTPUTS, buildAll, figmaVariables, hexToHslChannels, hexToRgb, loadTokens, resolve, flatten } from './build-tokens'

describe('token build', () => {
  it('generated files match the JSON (edit tokens/a47.tokens.json, then npm run tokens:build)', () => {
    const built = buildAll()
    for (const key of Object.keys(OUTPUTS) as (keyof typeof OUTPUTS)[]) {
      expect(readFileSync(OUTPUTS[key], 'utf8'), OUTPUTS[key]).toBe(built[key])
    }
  })

  it('writes HSL channels that convert back to the exact hex', () => {
    const toRgb = (channels: string) => {
      const [h, s, l] = channels.replace(/%/g, '').split(' ').map(Number)
      const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
      const f = (n: number) => {
        const k = (n + h / 30) % 12
        return Math.round((l / 100 - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))) * 255)
      }
      return [f(0), f(8), f(4)]
    }
    for (const t of loadTokens().filter((t) => t.type === 'color')) {
      const hex = String(t.value)
      expect(toRgb(hexToHslChannels(hex)), `${t.path} ${hex}`).toEqual(hexToRgb(hex).slice(0, 3))
    }
  })

  it('holds the decided values (D3 stage, D4 radius, D7 status pairs, D8 motion)', () => {
    const css = buildAll().css
    const value = (name: string) => css.match(new RegExp(`\\n  ${name}: ([^;]+);`))?.[1]
    expect(value('--stage-deep')).toBe(value('--stage'))
    expect(value('--stage')).toBe(hexToHslChannels('#242424'))
    expect(value('--radius')).toBe('0.5rem')
    expect(value('--radius-control')).toBe('0.5rem')
    expect(value('--destructive')).toBe(hexToHslChannels('#B42318'))
    expect(value('--stage-destructive')).toBe(hexToHslChannels('#F97066'))
    expect(value('--success')).toBe(hexToHslChannels('#067647'))
    expect(value('--warning')).toBe(hexToHslChannels('#B54708'))
    expect(value('--motion-base')).toBe('200ms')
    expect(value('--ease-out')).toBe('cubic-bezier(0.23, 1, 0.32, 1)')
    expect(css).toContain('.theme-product,\n.theme-site,\n.theme-creator {')
    expect(css).toMatch(/\.type-micro, :is\(\.theme-product, \.theme-site, \.theme-creator\) \.type-micro \{[^}]*font-size: 0\.6875rem; line-height: 0\.875rem;/)
  })

  it('resolves references and rejects unknown ones', () => {
    const tokens = resolve(flatten({ a: { $type: 'color', x: { $value: '#973126' }, y: { $value: '{a.x}' } } }))
    expect(tokens.find((t) => t.path === 'a.y')?.value).toBe('#973126')
    expect(() => resolve(flatten({ a: { $type: 'color', y: { $value: '{a.missing}' } } }))).toThrow(/Unknown token reference/)
  })

  it('maps every Figma variable to its CSS name, with aliases kept as aliases', () => {
    const vars = figmaVariables(loadTokens())
    const byName = new Map(vars.map((v) => [v.name, v]))
    expect(byName.get('surface/stage')?.web).toBe('hsl(var(--stage))')
    expect(byName.get('motion/duration/fast')?.web).toBe('var(--motion-fast)')
    expect(byName.get('surface/stage-deep')?.alias).toBe('surface/stage')
    expect(byName.get('sidebar/background')?.alias).toBe('surface/panel')
    expect(byName.get('font/heading')?.value).toBe('Fraunces')
    expect(byName.get('space/16')?.value).toBe(16)
  })
})

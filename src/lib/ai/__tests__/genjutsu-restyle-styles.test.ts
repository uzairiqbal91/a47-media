import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GENJUTSU_RESTYLE_STYLES,
  GENJUTSU_RESTYLE_STYLES_BUCKET,
  genjutsuRestyleStylePreviewUrl,
  isGenjutsuRestyleStyleId,
} from '@/lib/ai/genjutsu-restyle-styles'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('Genjutsu restyle styles', () => {
  it('ties each style name to one picture id', () => {
    expect(GENJUTSU_RESTYLE_STYLES).toHaveLength(20)
    const ids = GENJUTSU_RESTYLE_STYLES.map((style) => style.id)
    const names = GENJUTSU_RESTYLE_STYLES.map((style) => style.name)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(names).size).toBe(names.length)
    for (const style of GENJUTSU_RESTYLE_STYLES) {
      expect(style.id).toMatch(UUID)
      expect(style.name.trim()).toBe(style.name)
      expect(style.name.length).toBeGreaterThan(0)
      expect(isGenjutsuRestyleStyleId(style.id)).toBe(true)
      expect(genjutsuRestyleStylePreviewUrl('https://example.supabase.co', style.id)).toBe(
        `https://example.supabase.co/storage/v1/object/public/${GENJUTSU_RESTYLE_STYLES_BUCKET}/${style.id}.webp`,
      )
    }
    expect(isGenjutsuRestyleStyleId('our-own-style')).toBe(false)
  })

  it('keeps the preview bucket public to read and closed to browser writes', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/infrastructure/20261005_ensure_genjutsu_restyle_styles_bucket.sql'),
      'utf8',
    ).toLowerCase()
    expect(sql).toContain("'genjutsu-restyle-styles'")
    expect(sql).toContain('true')
    expect(sql).toContain('2097152')
    expect(sql).toContain("'image/webp'")
    expect(sql).toContain("'application/json'")
    expect(sql).toContain('on conflict (id) do update')
    expect(sql).toContain('for select')
    expect(sql).not.toContain('for insert')
    expect(sql).not.toContain('for update')
    expect(sql).not.toContain('for delete')
  })
})

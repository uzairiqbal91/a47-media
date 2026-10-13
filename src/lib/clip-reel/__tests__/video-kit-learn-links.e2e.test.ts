// @vitest-environment node
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const LINKS = process.env.VIDEO_KIT_LEARN_LINKS?.split(',').filter(Boolean) ?? []
const OUT = process.env.VIDEO_KIT_PREVIEW_OUT
describe.skipIf(LINKS.length < 2)('learning from real example links (Apify + vision)', () => {
  it('learns a carousel look from real posts', async () => {
    const { learnVideoKitFromLinks } = await import('../video-kit-learn-links')
    const { renderVideoKitPreview } = await import('../video-kit-preview')
    const row: Record<string, unknown> = { id: 's1', client_workspace_id: 'ws', format: 'carousel', status: 'learning', examples: LINKS.map((url) => ({ url })) }
    const svc = { from: () => { let patch: Record<string, unknown> | null = null; const c: Record<string, unknown> = { select: () => c, insert: () => c, update: (p: Record<string, unknown>) => { patch = p; return c }, eq: () => c, maybeSingle: async () => ({ data: row, error: null }), then: (r: (v: unknown) => unknown) => { if (patch) Object.assign(row, patch); return r({ error: null }) } }; return c } }
    const result = await learnVideoKitFromLinks(svc as never, 's1', 'u1')
    console.log(JSON.stringify({ result, error: row.error, examples: row.examples, notes: row.description }))
    expect(result).toBe('ready')
    if (OUT) {
      const brand = { colors: { accentHex: '#c8161d', groundHex: '#111111', inkHex: '#ffffff' } as never, fontSource: 'template_default' as const, logo: null, logoSource: 'none' as const }
      const kit = row.kit as Parameters<typeof renderVideoKitPreview>[0]
      writeFileSync(join(OUT, 'links-inside.jpg'), Buffer.from((await renderVideoKitPreview(kit, brand, 'Torchlight 10')).split(',')[1], 'base64'))
    }
  }, 240_000)
})

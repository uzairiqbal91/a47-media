import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn(async () => { throw new Error('stop after the insert') }) }))
vi.mock('./image-storage', () => ({ uploadImageThumbnail: vi.fn() }))

import { persistSeedreamAiImageEditResult } from './persist-seedream-ai-image-edit'

/** The newest `ai_image_generations_model_check` list in the migrations: what the database accepts. */
function allowedModels(): string[] {
  const dir = join(process.cwd(), 'supabase/migrations')
  const lists = readdirSync(dir).filter((file) => file.endsWith('.sql')).sort().flatMap((file) => {
    const sql = readFileSync(join(dir, file), 'utf8')
    const at = sql.lastIndexOf('ai_image_generations_model_check CHECK')
    if (at < 0) return []
    const body = sql.slice(at, sql.indexOf(')', sql.indexOf('IN (', at)))
    return [[...body.matchAll(/'([^']+)'/g)].map((match) => match[1])]
  })
  return lists.at(-1) ?? []
}

async function insertedModel(editorModel?: 'gpt-image-2.5-flare' | 'nano-banana-pro') {
  const inserts: Array<Record<string, unknown>> = []
  const query: Record<string, unknown> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data: null, error: null }))
  query.insert = vi.fn(async (row: Record<string, unknown>) => { inserts.push(row); return { error: null } })
  const client = { from: vi.fn(() => query) }
  await persistSeedreamAiImageEditResult({
    client: client as never,
    editId: 'edit-1',
    publisherId: 'user-1',
    source: { image_url: 'https://project.supabase.co/storage/v1/object/public/ai-generated-images/a.png' } as never,
    instruction: 'Make the sky orange.',
    resultUrl: 'https://project.supabase.co/sign/edit-fallbacks/edit-1.png',
    ...(editorModel ? { editorModel } : {}),
  }).catch(() => undefined)
  return inserts[0]?.model
}

describe('persistSeedreamAiImageEditResult — ENG-2027 editor model', () => {
  it('stores every editor under a model id the database accepts', async () => {
    const allowed = allowedModels()
    expect(allowed.length).toBeGreaterThan(3)
    for (const editor of [undefined, 'gpt-image-2.5-flare', 'nano-banana-pro'] as const) {
      expect(allowed).toContain(await insertedModel(editor))
    }
  })

  it('stores Nano Banana Pro under its vendor id', async () => {
    expect(await insertedModel('nano-banana-pro')).toBe('gemini-3-pro-image')
  })
})

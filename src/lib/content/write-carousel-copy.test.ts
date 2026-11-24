/**
 * @vitest-environment node
 *
 * ENG-2325 — a writer that rewrites a whole `carousel_copy` keeps the caption saved now.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { writeCarouselCopy } from './write-carousel-copy'

const ROOT = path.resolve(__dirname, '../../..')
const COPY = { caption: 'Read before the paint.', slides: [{ content: { headline: 'Painted' } }] }

/** The database before the migration: no function, plain reads and updates. */
function unmigrated(row: Record<string, unknown>) {
  const client = {
    rpc: vi.fn(async () => ({ data: null, error: { code: 'PGRST202', message: 'not found' } })),
    from: () => {
      let patch: Record<string, unknown> | null = null
      const query = {
        select: () => query,
        update: (next: Record<string, unknown>) => { patch = next; return query },
        eq: () => query,
        maybeSingle: async () => ({ data: { caption: (row.carousel_copy as { caption?: unknown }).caption ?? null }, error: null }),
        then: (resolve: (value: { error: null }) => unknown) => {
          if (patch) Object.assign(row, patch)
          return Promise.resolve({ error: null }).then(resolve)
        },
      }
      return query
    },
  }
  return client as unknown as SupabaseClient
}

describe('writeCarouselCopy', () => {
  it('hands the whole copy to the one atomic database write', async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }))
    const result = await writeCarouselCopy({ rpc } as unknown as SupabaseClient, {
      contentOutputId: 'co-1', workspaceId: 'ws-1', copy: COPY, generated_image_urls: ['https://s/1.png'],
    })
    expect(result).toEqual({ written: true, error: null })
    expect(rpc).toHaveBeenCalledWith('write_carousel_copy', {
      p_output_id: 'co-1', p_copy: COPY, p_workspace_id: 'ws-1', p_image_urls: ['https://s/1.png'], p_caption_from: null,
    })
  })

  it('a database error is returned, never retried another way', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: '57014', message: 'timeout' } }))
    expect(await writeCarouselCopy({ rpc } as unknown as SupabaseClient, { contentOutputId: 'co-1', copy: COPY }))
      .toMatchObject({ written: false, error: { message: 'timeout' } })
  })

  it('before the migration: the caption saved now is read again and kept', async () => {
    const row: Record<string, unknown> = { carousel_copy: { caption: 'Saved now.', slides: [] } }
    expect(await writeCarouselCopy(unmigrated(row), { contentOutputId: 'co-1', workspaceId: 'ws-1', copy: COPY })).toEqual({ written: true, error: null })
    expect(row.carousel_copy).toEqual({ ...COPY, caption: 'Saved now.' })
  })

  it('before the migration: a writer of the caption writes only over the one it started from', async () => {
    const row: Record<string, unknown> = { carousel_copy: { caption: 'Saved now.', slides: [] } }
    expect(await writeCarouselCopy(unmigrated(row), { contentOutputId: 'co-1', copy: COPY, captionFrom: 'Older.' })).toEqual({ written: false, error: null })
    expect(row.carousel_copy).toEqual({ caption: 'Saved now.', slides: [] })
    expect(await writeCarouselCopy(unmigrated(row), { contentOutputId: 'co-1', copy: COPY, captionFrom: 'Saved now.' })).toEqual({ written: true, error: null })
    expect(row.carousel_copy).toEqual(COPY)
  })
})

describe('every writer of carousel_copy', () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const file = path.join(dir, name)
      if (statSync(file).isDirectory()) return name === '__tests__' ? [] : sources(file)
      return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\./.test(name) ? [file] : []
    })
  }

  it('updates an existing row only through writeCarouselCopy', () => {
    const direct = sources(path.join(ROOT, 'src')).filter((file) =>
      /\.update\(\s*\{[^}]*\bcarousel_copy\b/.test(readFileSync(file, 'utf8')))
    expect(direct.map((file) => path.relative(ROOT, file))).toEqual(['src/lib/content/write-carousel-copy.ts'])
  })

  it('the paint that holds its copy for minutes uses it', () => {
    const render = readFileSync(path.join(ROOT, 'src/lib/content/render-html-carousel.ts'), 'utf8')
    expect(render).toMatch(/writeCarouselCopy\(serviceClient, \{\s*contentOutputId: context\.input\.contentOutputId,\s*copy: context\.carouselCopy,\s*generated_image_urls: urls\.filter\(Boolean\)/)
  })

  it('the migration is service-role only and pins its search path', () => {
    const sql = readFileSync(path.join(ROOT, 'supabase/migrations/20261124_01_carousel_caption_save.sql'), 'utf8')
    for (const signature of ['save_carousel_caption(uuid, uuid, text, text, boolean)', 'write_carousel_copy(uuid, jsonb, uuid, jsonb, text)']) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon, authenticated;`)
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`)
    }
    expect(sql.match(/SECURITY DEFINER\nSET search_path = pg_catalog, public, pg_temp/g)).toHaveLength(2)
    expect(sql.match(/auth\.role\(\) IS DISTINCT FROM 'service_role'/g)).toHaveLength(2)
  })
})

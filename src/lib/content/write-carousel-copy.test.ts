/**
 * @vitest-environment node
 *
 * ENG-2325 — a writer that rewrites a whole `carousel_copy` keeps the caption saved now.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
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

  /** Property names written by the argument of an `.update(...)`/`.upsert(...)`, following a variable (and spreads) in the file. */
  function writesCarouselCopy(file: string): boolean {
    const text = readFileSync(file, 'utf8')
    if (!text.includes('carousel_copy')) return false
    return codeWritesCarouselCopy(text, file)
  }

  function codeWritesCarouselCopy(text: string, file: string): boolean {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    /** Every value an identifier of this name is given, and every `name.carousel_copy = …` on it. */
    const values = new Map<string, ts.Expression[]>()
    const assigned = new Set<string>()
    const add = (name: string, value: ts.Expression) => values.set(name, [...(values.get(name) ?? []), value])
    const updates: ts.Expression[] = []
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) add(node.name.text, node.initializer)
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = node.left
        if (ts.isIdentifier(left)) add(left.text, node.right)
        if (ts.isPropertyAccessExpression(left) && left.name.text === 'carousel_copy' && ts.isIdentifier(left.expression)) assigned.add(left.expression.text)
        if (ts.isElementAccessExpression(left) && ts.isStringLiteralLike(left.argumentExpression) && left.argumentExpression.text === 'carousel_copy' && ts.isIdentifier(left.expression)) assigned.add(left.expression.text)
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ['update', 'upsert'].includes(node.expression.name.text) && node.arguments[0]) updates.push(node.arguments[0])
      ts.forEachChild(node, visit)
    }
    visit(source)
    const carries = (expression: ts.Expression, seen: Set<string>): boolean => {
      if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) return carries(expression.expression, seen)
      if (ts.isConditionalExpression(expression)) return carries(expression.whenTrue, seen) || carries(expression.whenFalse, seen)
      if (ts.isBinaryExpression(expression)) return carries(expression.left, seen) || carries(expression.right, seen)
      if (ts.isArrayLiteralExpression(expression)) return expression.elements.some((element) => carries(element, seen))
      if (ts.isIdentifier(expression)) {
        if (seen.has(expression.text)) return false
        seen.add(expression.text)
        return assigned.has(expression.text) || (values.get(expression.text) ?? []).some((value) => carries(value, seen))
      }
      if (!ts.isObjectLiteralExpression(expression)) return false
      return expression.properties.some((property) => {
        if (ts.isSpreadAssignment(property)) return carries(property.expression, seen)
        return property.name !== undefined && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) && property.name.text === 'carousel_copy'
      })
    }
    return updates.some((argument) => carries(argument, new Set()))
  }

  it('the scan sees a patch however it is held (self-check)', () => {
    const write = (code: string) => codeWritesCarouselCopy(code, 'a.ts')
    expect(write('client.from("t").update({ carousel_copy: next })')).toBe(true)
    expect(write('const patch = { a: 1, carousel_copy: next }; client.from("t").update(patch)')).toBe(true)
    expect(write('const patch: Row = { a: 1 }; if (x) patch.carousel_copy = next; client.from("t").update(patch)')).toBe(true)
    expect(write('const patch = {}; patch["carousel_copy"] = next; client.from("t").upsert(patch as never)')).toBe(true)
    expect(write('const extra = { carousel_copy }; client.from("t").update({ a: 1, ...(x ? extra : {}) })')).toBe(true)
    expect(write('let patch; patch = { carousel_copy: next }; client.from("t").update(patch)')).toBe(true)
    expect(write('const row = { carousel_copy: x }; client.from("t").update({ a: 1 }); client.from("t").insert(row)')).toBe(false)
  })

  it('updates an existing row only through writeCarouselCopy', () => {
    const direct = sources(path.join(ROOT, 'src')).filter(writesCarouselCopy)
    expect(direct.map((file) => path.relative(ROOT, file))).toEqual(['src/lib/content/write-carousel-copy.ts'])
  })

  it('the paint that holds its copy for minutes uses it', () => {
    const render = readFileSync(path.join(ROOT, 'src/lib/content/render-html-carousel.ts'), 'utf8')
    expect(render).toMatch(/writeCarouselCopy\(serviceClient, \{\s*contentOutputId: context\.input\.contentOutputId,\s*copy: context\.carouselCopy,\s*generated_image_urls: urls\.filter\(Boolean\)/)
  })

  it('the migration is service-role only and pins its search path', () => {
    const sql = readFileSync(path.join(ROOT, 'supabase/migrations/20261124_01_carousel_caption_save.sql'), 'utf8')
    for (const signature of ['save_carousel_caption(uuid, uuid, text, text, boolean, jsonb)', 'write_carousel_copy(uuid, jsonb, uuid, jsonb, text)']) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon, authenticated;`)
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`)
    }
    expect(sql.match(/SECURITY DEFINER\nSET search_path = pg_catalog, public, pg_temp/g)).toHaveLength(2)
    expect(sql.match(/auth\.role\(\) IS DISTINCT FROM 'service_role'/g)).toHaveLength(2)
  })
})

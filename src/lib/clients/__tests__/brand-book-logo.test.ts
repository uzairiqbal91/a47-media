import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { usableLogoAsset } from '../brand-book'

function client(row: unknown, signed: { data: unknown; error: unknown } = { data: { signedUrl: 'https://p.supabase.co/sign/x?token=t' }, error: null }) {
  const signedPaths: string[] = []
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'or', 'order', 'limit']) q[name] = () => q
  q.maybeSingle = async () => ({ data: row, error: null })
  return {
    client: {
      from: () => q,
      storage: { from: (bucket: string) => ({ createSignedUrl: async (path: string) => { signedPaths.push(`${bucket}/${path}`); return signed } }) },
    } as unknown as SupabaseClient,
    signedPaths,
  }
}

describe('the Brand screen shows our stored copy of the logo (ENG-2131)', () => {
  it('signs the uploaded logo for this page view, never a lasting link', async () => {
    const { client: c, signedPaths } = client({ id: 'a1', storage_path: 'ws-1/kit-1/abc.png' })
    await expect(usableLogoAsset(c, 'ws-1')).resolves.toEqual({ present: true, signedUrl: 'https://p.supabase.co/sign/x?token=t' })
    expect(signedPaths).toEqual(['brand-kit-assets/ws-1/kit-1/abc.png'])
  })

  it('no uploaded logo falls back (the website read\'s logo); a signing failure still says one exists', async () => {
    await expect(usableLogoAsset(client(null).client, 'ws-1')).resolves.toEqual({ present: false, signedUrl: null })
    const failing = client({ id: 'a1', storage_path: 'p' }, { data: null, error: { message: 'down' } })
    await expect(usableLogoAsset(failing.client, 'ws-1')).resolves.toEqual({ present: true, signedUrl: null })
  })
})

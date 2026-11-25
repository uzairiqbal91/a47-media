/**
 * ENG-2378 — a token is read from the private `oauth_tokens` bucket only, never from the public `videos` bucket
 * where tokens were once kept (anyone who can write there could otherwise plant one).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { downloadTokenData, OAUTH_TOKENS_BUCKET } from '../oauth-tokens-storage'

const FILE = 'user-1/x/token.json'

/** Storage holding `files` as `bucket/path`; records every bucket asked for. */
function storage(files: Record<string, string>, fail = false) {
  const asked: string[] = []
  const from = vi.fn((bucket: string) => ({
    download: async (name: string) => {
      asked.push(`${bucket}/${name}`)
      if (fail) return { data: null, error: { message: 'connection reset' } }
      const body = files[`${bucket}/${name}`]
      return body === undefined ? { data: null, error: { message: 'Object not found' } } : { data: new Blob([body]), error: null }
    },
  }))
  return { client: { storage: { from } } as never, asked }
}

describe('downloadTokenData', () => {
  it('reads the private bucket', async () => {
    const { client, asked } = storage({ [`oauth_tokens/${FILE}`]: '{"access_token":"mine"}' })
    expect(await downloadTokenData(client, 'user-1', 'x')).toEqual({ access_token: 'mine' })
    expect(asked).toEqual([`${OAUTH_TOKENS_BUCKET}/${FILE}`])
  })

  it('a token file in the public bucket is never used: the account is not connected', async () => {
    const { client, asked } = storage({ [`videos/${FILE}`]: '{"access_token":"planted"}' })
    await expect(downloadTokenData(client, 'user-1', 'x')).rejects.toThrow('Token download failed for x: Object not found')
    expect(asked).toEqual([`oauth_tokens/${FILE}`])
  })

  it('a failed read falls back to nothing', async () => {
    const { client, asked } = storage({ [`videos/${FILE}`]: '{"access_token":"planted"}' }, true)
    await expect(downloadTokenData(client, 'user-1', 'x')).rejects.toThrow('connection reset')
    expect(asked).toEqual([`oauth_tokens/${FILE}`])
  })
})

describe('every token file', () => {
  const SRC = path.resolve(__dirname, '../../..')
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name)
      if (statSync(full).isDirectory()) {
        if (name !== '__tests__') walk(full, out)
      } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
    }
    return out
  }

  it('is read, written and removed in the private bucket, and no code opens the `videos` bucket by name', () => {
    const files = walk(SRC).map((file) => ({ file: path.relative(SRC, file), src: readFileSync(file, 'utf8') }))
    expect(files.filter(({ src }) => /storage\s*\.from\(\s*['"`]videos['"`]/.test(src)).map(({ file }) => file)).toEqual([])
    for (const { file, src } of files.filter(({ src: text }) => text.includes('/token.json`'))) {
      // Every storage call in these files names the private bucket, the X media they post aside.
      const uses = [...src.matchAll(/\.from\(([^)]*)\)\s*\.(?:upload|remove|download)\(\s*`[^`]*\/token\.json`|\.from\(([^)]*)\)\s*\.remove\(\[`[^`]*\/token\.json`/g)]
      expect(uses.length, file).toBeGreaterThan(0)
      for (const use of uses) expect(use[1] ?? use[2], file).toBe('OAUTH_TOKENS_BUCKET')
    }
  })
})

import { describe, it, expect } from 'vitest'
import { createChunks, stringToBase64URL } from '@supabase/ssr'
import { unusableAuthCookieNames } from '../session-cookie'

const session = JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_at: 2_000_000_000 })
const encoded = 'base64-' + Buffer.from(session).toString('base64url')
const c = (name: string, value: string) => ({ name, value })

describe('unusableAuthCookieNames (ENG-1355)', () => {
  it('accepts a whole or chunked session, plain or base64-encoded', () => {
    expect(unusableAuthCookieNames([c('sb-x-auth-token', encoded)])).toEqual([])
    expect(unusableAuthCookieNames([c('sb-x-auth-token', session)])).toEqual([])
    expect(
      unusableAuthCookieNames([c('sb-x-auth-token.0', encoded.slice(0, 30)), c('sb-x-auth-token.1', encoded.slice(30))])
    ).toEqual([])
  })

  it('accepts a big session exactly as @supabase/ssr chunks and encodes it', () => {
    const big = JSON.stringify({ access_token: 'a'.repeat(4000), refresh_token: 'rt', expires_at: 1, user: { name: 'Zoë 👋' } })
    const chunks = createChunks('sb-x-auth-token', 'base64-' + stringToBase64URL(big))
    expect(chunks.length).toBeGreaterThan(1)
    expect(unusableAuthCookieNames(chunks)).toEqual([])
  })

  it('flags a lone later chunk, a bare string, a JSON non-session and bad base64', () => {
    expect(unusableAuthCookieNames([c('sb-x-auth-token.1', 'x')])).toEqual(['sb-x-auth-token.1'])
    expect(unusableAuthCookieNames([c('sb-x-auth-token', 'bare-token')])).toEqual(['sb-x-auth-token'])
    expect(unusableAuthCookieNames([c('sb-x-auth-token', '"a string"')])).toEqual(['sb-x-auth-token'])
    expect(unusableAuthCookieNames([c('sb-x-auth-token', '{"access_token":"at"}')])).toEqual(['sb-x-auth-token'])
    expect(unusableAuthCookieNames([c('sb-x-auth-token', 'base64-%%%')])).toEqual(['sb-x-auth-token'])
  })

  it('flags only the chunks a usable session ignores', () => {
    expect(unusableAuthCookieNames([c('sb-x-auth-token.0', encoded), c('sb-x-auth-token.2', 'after-a-gap')])).toEqual([
      'sb-x-auth-token.2',
    ])
  })

  it('never touches other cookies, including the code verifier and other projects', () => {
    expect(
      unusableAuthCookieNames([c('sb-x-auth-token-code-verifier', 'v'), c('theme', 'dark'), c('sb-y-auth-token', encoded)])
    ).toEqual([])
  })

  it('a damaged whole cookie beside good chunks: only the whole cookie goes', () => {
    expect(
      unusableAuthCookieNames([
        c('sb-x-auth-token', 'garbage'),
        c('sb-x-auth-token.0', encoded.slice(0, 30)),
        c('sb-x-auth-token.1', encoded.slice(30)),
      ])
    ).toEqual(['sb-x-auth-token'])
  })
})

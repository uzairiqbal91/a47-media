/**
 * ENG-404 U2 — `website_url` shape validation (R16).
 *
 * The `changed:false` case is the one that protects live data: a Basics save that only edited the
 * language menu must not wipe a stored website just because the body omitted the field.
 */
import { describe, it, expect } from 'vitest'
import { normalizeWebsiteUrl } from '@/lib/clients/website-url'

describe('normalizeWebsiteUrl', () => {
  it('leaves the column alone when the caller does not mention the website', () => {
    expect(normalizeWebsiteUrl(undefined)).toEqual({ ok: true, changed: false })
  })

  it('clears the column on an explicit null or empty string', () => {
    expect(normalizeWebsiteUrl(null)).toEqual({ ok: true, changed: true, url: null })
    expect(normalizeWebsiteUrl('   ')).toEqual({ ok: true, changed: true, url: null })
  })

  it('assumes https for a bare host, the way an operator types it', () => {
    expect(normalizeWebsiteUrl('clientwebsite.com')).toEqual({
      ok: true,
      changed: true,
      url: 'https://clientwebsite.com/',
    })
  })

  it('keeps an explicit http:// rather than upgrading it', () => {
    expect(normalizeWebsiteUrl('http://legacy.example')).toEqual({
      ok: true,
      changed: true,
      url: 'http://legacy.example/',
    })
  })

  it('keeps a path and query the operator typed', () => {
    const r = normalizeWebsiteUrl('https://example.com/about?x=1')
    expect(r).toEqual({ ok: true, changed: true, url: 'https://example.com/about?x=1' })
  })

  it.each([
    ['javascript:alert(1)', /http:\/\/ or https:\/\//],
    ['data:text/html,<script>', /http:\/\/ or https:\/\//],
    ['file:///etc/passwd', /http:\/\/ or https:\/\//],
  ])('rejects the non-fetchable scheme %s', (input, message) => {
    const r = normalizeWebsiteUrl(input)
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(message)
  })

  it('rejects a hostless value', () => {
    const r = normalizeWebsiteUrl('notahost')
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/not a valid website address/)
  })

  it('rejects embedded credentials — they ride into logs and stored run rows', () => {
    const r = normalizeWebsiteUrl('https://user:pw@example.com')
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/username or password/)
  })

  it('rejects a non-string, non-null value', () => {
    const r = normalizeWebsiteUrl(42)
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/URL string or null/)
  })
})

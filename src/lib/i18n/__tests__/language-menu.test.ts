/**
 * ENG-404 U2 — the menu/main rules (R1, R2, R4).
 *
 * The case that matters most is the last one: a workspace with no language set must come back
 * fully unset, not `['en']`. Collapsing it to English would start emitting a WRITE-IN directive to
 * workspaces that have never had one, changing live output for clients nobody touched.
 */
import { describe, it, expect } from 'vitest'
import {
  normalizeLanguageMenu,
  storedMenuOrNull,
  isKnownContentLanguage,
  ALWAYS_ALLOWED_LANGUAGE,
} from '@/lib/i18n/language-menu'

describe('normalizeLanguageMenu', () => {
  it('keeps English in the menu even when the caller omits it (R2)', () => {
    const r = normalizeLanguageMenu({ menu: ['ms'], main: 'ms' })
    expect(r).toEqual({ ok: true, menu: ['en', 'ms'], main: 'ms', changed: true })
  })

  it('orders the menu by the offered-language order, so a re-save is not an edit', () => {
    const a = normalizeLanguageMenu({ menu: ['ar', 'en', 'ms'], main: 'ms' })
    const b = normalizeLanguageMenu({ menu: ['ms', 'ar', 'en'], main: 'ms' })
    expect(a.ok && b.ok && a.menu).toEqual(b.ok ? b.menu : null)
    // en, ms, ar is the CONTENT_LANGUAGES order.
    expect(a.ok && a.menu).toEqual(['en', 'ms', 'ar'])
  })

  it('rejects a main language outside the menu rather than rewriting it (R4)', () => {
    const r = normalizeLanguageMenu({ menu: ['en', 'ms'], main: 'ar' })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/must be one of the selected languages/)
  })

  it('rejects an unknown language in the menu', () => {
    const r = normalizeLanguageMenu({ menu: ['en', 'kl'], main: 'en' })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/Unknown language "kl"/)
  })

  it('rejects an unknown main language', () => {
    const r = normalizeLanguageMenu({ menu: ['en'], main: 'kl' })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/Unknown main language "kl"/)
  })

  it('derives the menu from the main language when the caller sends none (old body shape)', () => {
    expect(normalizeLanguageMenu({ main: 'ms' })).toEqual({
      ok: true,
      menu: ['en', 'ms'],
      main: 'ms',
      changed: true,
    })
  })

  it('rejects a menu with no main language — automated pieces would have nothing to write in', () => {
    const r = normalizeLanguageMenu({ menu: ['en', 'ms'], main: null })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/main language is required/)
  })

  it('leaves an untouched workspace fully unset — NOT ["en"] (R4)', () => {
    // An EXPLICIT clear. `changed: true` — the caller said so, and the columns are written NULL.
    expect(normalizeLanguageMenu({ menu: null, main: null })).toEqual({
      ok: true,
      menu: null,
      main: null,
      changed: true,
    })
    expect(normalizeLanguageMenu({ menu: [], main: '' })).toEqual({
      ok: true,
      menu: null,
      main: null,
      changed: true,
    })
  })

  it('an ABSENT pair is not a cleared pair — the columns are left alone', () => {
    // The distinction `normalizeWebsiteUrl` already draws, and its absence here meant a Basics save
    // that posted only `{regulated, jurisdiction}` silently NULLed the client's whole language
    // configuration — dropping the WRITE-IN directive from every future prompt with no error.
    expect(normalizeLanguageMenu({})).toEqual({
      ok: true,
      menu: null,
      main: null,
      changed: false,
    })
  })

  it('an English-only client stores {en} exactly once', () => {
    expect(normalizeLanguageMenu({ menu: ['en'], main: 'en' })).toEqual({
      ok: true,
      menu: ['en'],
      main: 'en',
      changed: true,
    })
  })
})

describe('storedMenuOrNull', () => {
  it('returns null for a workspace with no stored menu (not ["en"])', () => {
    expect(storedMenuOrNull(null)).toBeNull()
    expect(storedMenuOrNull([])).toBeNull()
  })

  it('re-adds English to a stored menu that somehow lost it', () => {
    expect(storedMenuOrNull(['ms'])).toEqual(['en', 'ms'])
  })

  it('drops a stored code that is no longer offered, and nulls out if nothing survives', () => {
    expect(storedMenuOrNull(['ms', 'kl'])).toEqual(['en', 'ms'])
    expect(storedMenuOrNull(['kl'])).toBeNull()
  })
})

describe('isKnownContentLanguage', () => {
  it('accepts the offered codes and rejects everything else', () => {
    expect(isKnownContentLanguage(ALWAYS_ALLOWED_LANGUAGE)).toBe(true)
    expect(isKnownContentLanguage('ms')).toBe(true)
    expect(isKnownContentLanguage('en-GB')).toBe(false)
    expect(isKnownContentLanguage('')).toBe(false)
    expect(isKnownContentLanguage(null)).toBe(false)
  })
})

/**
 * ENG-404 U3 — one language per piece, resolved server-side (R3, R4, R28; KTD2).
 *
 * Covers AE1 (pipeline origin, Malay main → Malay) and AE2 (chat origin, no argument → English),
 * plus the case that has to stay frozen: a workspace whose language was never set emits NO prompt
 * directive at all.
 */
import { describe, it, expect } from 'vitest'
import {
  resolveGenerationLanguage,
  workspaceLanguageDirective,
  allowedLanguages,
} from '@/lib/i18n/resolve-generation-language'

const MALAY_CLIENT = { content_language: 'ms', content_languages: ['en', 'ms'] }
const ENGLISH_CLIENT = { content_language: 'en', content_languages: ['en'] }
const UNSET_CLIENT = { content_language: null, content_languages: null }

describe('resolveGenerationLanguage', () => {
  it('AE1 — pipeline origin on a Malay-main client resolves to Malay', () => {
    expect(resolveGenerationLanguage({ origin: 'pipeline', workspace: MALAY_CLIENT })).toEqual({
      ok: true,
      language: 'ms',
    })
  })

  it('AE2 — chat origin with no argument resolves to English, even on a Malay-main client', () => {
    expect(resolveGenerationLanguage({ origin: 'chat', workspace: MALAY_CLIENT })).toEqual({
      ok: true,
      language: 'en',
    })
  })

  it('chat origin honours an explicit language that is in the menu', () => {
    const ws = { content_language: 'ms', content_languages: ['en', 'ms', 'ar'] }
    expect(resolveGenerationLanguage({ origin: 'chat', workspace: ws, requested: 'ar' })).toEqual({
      ok: true,
      language: 'ar',
    })
  })

  it('refuses a language outside the client menu, and says how to add it', () => {
    const r = resolveGenerationLanguage({ origin: 'chat', workspace: MALAY_CLIENT, requested: 'ar' })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/not in this client's language menu/)
    expect(r.ok === false && r.error).toMatch(/Basics settings/)
  })

  it('refuses a code this system does not write in at all', () => {
    const r = resolveGenerationLanguage({ origin: 'chat', workspace: MALAY_CLIENT, requested: 'kl' })
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.error).toMatch(/not a language this system writes in/)
  })

  it('a chat-origin request for English always succeeds, including on an unset workspace', () => {
    expect(
      resolveGenerationLanguage({ origin: 'chat', workspace: UNSET_CLIENT, requested: 'en' }),
    ).toEqual({ ok: true, language: 'en' })
  })

  it('an unset workspace still records a concrete language on both origins', () => {
    // The recorded value and the prompt directive are separate concerns: today an unset workspace's
    // pieces already record 'en'. Only the directive stays absent.
    expect(resolveGenerationLanguage({ origin: 'pipeline', workspace: UNSET_CLIENT })).toEqual({
      ok: true,
      language: 'en',
    })
    expect(resolveGenerationLanguage({ origin: 'chat', workspace: UNSET_CLIENT })).toEqual({
      ok: true,
      language: 'en',
    })
  })

  it('honours a stored main language that is missing from its own menu, rather than rewriting it', () => {
    const broken = { content_language: 'ms', content_languages: ['en'] }
    expect(resolveGenerationLanguage({ origin: 'pipeline', workspace: broken })).toEqual({
      ok: true,
      language: 'ms',
    })
  })
})

describe('allowedLanguages', () => {
  it('is English-only for a workspace with nothing set', () => {
    expect(allowedLanguages(UNSET_CLIENT)).toEqual(['en'])
  })

  it('falls back to {main, en} for a row saved before the menu column existed', () => {
    expect(allowedLanguages({ content_language: 'ar', content_languages: null })).toEqual([
      'en',
      'ar',
    ])
  })
})

describe('workspaceLanguageDirective', () => {
  it('emits NOTHING for a workspace whose language was never set (behaviour frozen)', () => {
    expect(workspaceLanguageDirective(UNSET_CLIENT)).toBeNull()
    expect(workspaceLanguageDirective({ content_language: '   ' })).toBeNull()
  })

  it('a single-language client gets a plain WRITE IN directive', () => {
    const d = workspaceLanguageDirective(ENGLISH_CLIENT)
    expect(d).toContain('WRITE IN ENGLISH')
    expect(d).toContain('only configured language')
  })

  it('a multi-language client is told to announce the language before generating', () => {
    const d = workspaceLanguageDirective(MALAY_CLIENT) ?? ''
    expect(d).toContain('ONE LANGUAGE PER PIECE')
    expect(d).toContain('Malay (ms)')
    expect(d).toContain('English (en)')
    expect(d).toMatch(/STATE the language you are about to write in/)
    // The pipeline/chat split must be stated, or the agent will apply the main language to its own
    // pieces and quietly contradict KD2.
    expect(d).toMatch(/automated pipeline produces are written in Malay/)
    expect(d).toMatch(/YOU generate are written in English/)
  })

  it('names the `language` argument, so the agent does not try to steer by prose', () => {
    const d = workspaceLanguageDirective(MALAY_CLIENT) ?? ''
    expect(d).toContain('`language` argument')
    expect(d).toMatch(/Never switch language by writing the instruction into the prompt text/)
  })
})

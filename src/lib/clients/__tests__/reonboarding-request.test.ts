/**
 * ENG-562 — the request rule that the screen and the server both have to agree on.
 *
 * Every case here is a production defect or its inverse. The note-when-voice rule shipped wrong:
 * the dialog asked for a note only when the VOICE was ticked, the server demanded one for every
 * quick change, and a brand-kit-only run was therefore allowed by the screen and refused by the
 * API with "Describe what is changing" — for a sentence it would never have used. Found by
 * running it on production against THR.
 */
import { describe, it, expect } from 'vitest'

import { reonboardingRequestSchema } from '@/lib/clients/reonboarding-request'
import { DIRECTION_NOTE_MAX_CHARS } from '@/lib/clients/reonboarding-parts'

const ok = (body: unknown) => reonboardingRequestSchema.safeParse(body).success

describe('the note is required exactly when it can do something', () => {
  it('requires it for a quick VOICE rebuild — the voice is what the note steers', () => {
    expect(ok({ parts: ['voice'], mode: 'quick' })).toBe(false)
    expect(ok({ parts: ['voice'], mode: 'quick', directionNote: 'going upmarket' })).toBe(true)
  })

  it('does NOT require it for the brand kit, which is re-read from the client’s own website', () => {
    expect(ok({ parts: ['look'], mode: 'quick' })).toBe(true)
  })

  it('does NOT require it for rules, which are rebuilt from the live voice guide', () => {
    expect(ok({ parts: ['rules'], mode: 'quick' })).toBe(true)
  })

  it('does NOT require it when the interview was re-run — the transcript is the input', () => {
    expect(ok({ parts: ['voice'], mode: 'interview' })).toBe(true)
  })

  it('still requires it when voice rides along with parts that do not need it', () => {
    expect(ok({ parts: ['look', 'voice'], mode: 'quick' })).toBe(false)
  })
})

describe('the rest of the shape', () => {
  it('refuses a change that rebuilds nothing', () => {
    expect(ok({ parts: [], mode: 'quick', directionNote: 'x' })).toBe(false)
  })

  it('refuses a part that is not one of the three', () => {
    expect(ok({ parts: ['sound'], mode: 'quick' })).toBe(false)
    // The daily routine has its own door (ENG-560) and is deliberately not reachable here.
    expect(ok({ parts: ['routine'], mode: 'quick' })).toBe(false)
  })

  it('collapses a duplicated part rather than acting on it twice', () => {
    const parsed = reonboardingRequestSchema.parse({
      parts: ['look', 'look'],
      mode: 'quick',
    })
    expect(parsed.parts).toEqual(['look'])
  })

  it('refuses a note past the cap the dialog counts down to', () => {
    const tooLong = 'x'.repeat(DIRECTION_NOTE_MAX_CHARS + 1)
    expect(ok({ parts: ['voice'], mode: 'quick', directionNote: tooLong })).toBe(false)
    expect(ok({ parts: ['voice'], mode: 'quick', directionNote: 'x'.repeat(DIRECTION_NOTE_MAX_CHARS) })).toBe(true)
  })
})

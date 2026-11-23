import { describe, expect, it } from 'vitest'
// ENG-2307 — imported with the file, not inside a test: agent-tools is a large module graph, and a cold load on a
// busy machine took the test past its 20 s.
import { createTurnRecencyState } from '@/lib/agent/agent-tools'
import { operatorAsksForBackground } from '@/lib/agent/background-guard'

import { stripHeadlessOperatorBlock } from '../client-visible-instruction'
import {
  EVERGREEN_BEAT_NOTE,
  EVERGREEN_BEAT_WINDOW_DAYS,
  evergreenBeatWindowDays,
  isEvergreenBeat,
  marksEvergreenBeat,
  withEvergreenBeatNote,
} from '../evergreen-beat'

describe('ENG-1359 — the Evergreen beat switch', () => {
  it('is on only when the automation stored evergreen_beat: true', () => {
    expect(isEvergreenBeat({ instruction: 'x', evergreen_beat: true })).toBe(true)
    expect(isEvergreenBeat({ instruction: 'x' })).toBe(false)
    expect(isEvergreenBeat({ instruction: 'x', evergreen_beat: 'true' })).toBe(false)
    expect(isEvergreenBeat(null)).toBe(false)
  })

  it('the note rides after the brief, is read back from the message, and stays in the writers\' brief', () => {
    const message = withEvergreenBeatNote('One prompt pattern a day.')
    expect(message.startsWith('One prompt pattern a day.')).toBe(true)
    expect(marksEvergreenBeat(message)).toBe(true)
    expect(marksEvergreenBeat('One prompt pattern a day.')).toBe(false)
    // Not an "[Automated run —" block, so the operator brief (and the writers) keep it.
    expect(stripHeadlessOperatorBlock(`${message}\n\n[Automated run — no human is watching.]`)).toContain(EVERGREEN_BEAT_NOTE)
    expect(EVERGREEN_BEAT_NOTE).toMatch(/never present it as\s+current news/)
  })

  it('the client\'s chat bubble shows only their brief, and the note does not switch on the background guard', async () => {
    const { clientVisibleUserContent } = await import('../client-visible-instruction')
    const message = `${withEvergreenBeatNote('One prompt pattern a day.')}\n\n[Automated run — no human is watching.]`
    expect(clientVisibleUserContent(message)).toEqual({ content: 'One prompt pattern a day.', fromAutomation: true })
    expect(operatorAsksForBackground(message)).toBe(false)
  })

  it('the note is never read as the operator\'s own time words', async () => {
    const state = createTurnRecencyState(withEvergreenBeatNote('One prompt pattern a day.'), 'UTC', new Date('2026-10-16T00:00:00Z'))
    expect(state).toMatchObject({ timeWordsPresent: false, requestedDays: null, olderCoverageAsked: false, evergreenBeat: true })
  })

  it('a year only for an unattended evergreen run with no time words and no pinned links', () => {
    const base = { unattended: true, evergreenBeat: true, timeWordsPresent: false, pinsLinks: false, resolvedDays: 7 }
    expect(evergreenBeatWindowDays(base)).toBe(EVERGREEN_BEAT_WINDOW_DAYS)
    expect(evergreenBeatWindowDays({ ...base, unattended: false })).toBe(7)
    expect(evergreenBeatWindowDays({ ...base, evergreenBeat: false })).toBe(7)
    expect(evergreenBeatWindowDays({ ...base, evergreenBeat: undefined })).toBe(7)
    expect(evergreenBeatWindowDays({ ...base, timeWordsPresent: true, resolvedDays: 1 })).toBe(1)
    expect(evergreenBeatWindowDays({ ...base, pinsLinks: true })).toBe(7)
    expect(evergreenBeatWindowDays({ ...base, resolvedDays: null })).toBeNull()
  })
})

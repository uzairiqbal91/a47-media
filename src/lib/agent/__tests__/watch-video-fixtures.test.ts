/**
 * ENG-565 — the sentinel split against REAL Gemini 3.8 Flash replies.
 *
 * The fixtures under ./fixtures were recorded by the live smoke (RECORD_FIXTURES=1) on 2026-09-07:
 * one from the YouTube leg, one from the bytes leg on a clip with burned-in text. The re-pin from
 * 2.5 to 3.8 changes the model but not the contract; if a future model stops emitting the two
 * headings verbatim, this is the test that says so before an operator sees an empty transcript.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { splitAnalysis } from '@/lib/agent/watch-video'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8')

describe('splitAnalysis on recorded gemini-3.8-flash output', () => {
  it('YouTube leg — "Me at the zoo": speech becomes the transcript, the five sub-headings the breakdown', () => {
    const { transcript, breakdown } = splitAnalysis(fixture('watch-video-3.8-flash-youtube-me-at-the-zoo.txt'))
    expect(transcript.length).toBeGreaterThan(40)
    expect(transcript).not.toMatch(/^#/) // the heading was stripped
    expect(transcript).toMatch(/elephants/i)
    expect(breakdown.startsWith('## BREAKDOWN')).toBe(true)
    for (const heading of ['Hook', 'Pacing', 'On-screen text', 'Composition', 'Overall']) {
      expect(breakdown).toContain(`**${heading}:**`)
    }
  })

  it('bytes leg — a clip with no speech: the transcript says so, and the burned-in text is READ', () => {
    const { transcript, breakdown } = splitAnalysis(fixture('watch-video-3.8-flash-bytes-probe-clip.txt'))
    expect(transcript).toMatch(/no spoken words/i)
    // The ingestion proof: the title burned into the frames reached the model.
    expect(breakdown).toMatch(/A47 PROBE/)
    expect(breakdown).toContain('**On-screen text:**')
  })
})

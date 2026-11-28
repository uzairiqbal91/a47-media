import { describe, expect, it, vi } from 'vitest'
import {
  formatRecentConceptsNote,
  isVariety,
  loadRecentRunConcepts,
  VARIETY_NOTE,
  withVarietyNote,
} from '@/lib/automation/variety'
import { buildStoryPrompt } from '@/lib/automation/run-story'

vi.mock('@/lib/ads/reel-line-writer', () => ({
  recentReelHooks: vi.fn(async () => ['Hook from another Reel.']),
}))

describe('variety (ENG-2396)', () => {
  it('reads the variety flag only when true', () => {
    expect(isVariety(null)).toBe(false)
    expect(isVariety({})).toBe(false)
    expect(isVariety({ variety: false })).toBe(false)
    expect(isVariety({ variety: true })).toBe(true)
  })

  it('appends the variety note and lists recent concepts', () => {
    const withNone = withVarietyNote('Daily adventures')
    expect(withNone).toContain('Daily adventures')
    expect(withNone).toContain(VARIETY_NOTE)

    const note = formatRecentConceptsNote([
      { kind: 'hook', text: 'Reed finds the missing note' },
      { kind: 'caption', text: 'Mara opens the hidden door' },
    ])
    expect(note).toContain(VARIETY_NOTE)
    expect(note).toContain('1. Reed finds the missing note')
    expect(note).toContain('2. Mara opens the hidden door')
  })

  it('loads recent hooks/prompts from the brand and dedupes them', async () => {
    const client = {
      from: (table: string) => {
        if (table === 'agent_tasks') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [{ result_summary: 'Wrote a roundup about AI chips', input: {} }],
                    error: null,
                  }),
                }),
              }),
            }),
          }
        }
        if (table === 'ai_video_generations') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      {
                        prompt: 'Reed finds the missing note in the library',
                        options: {
                          storyEpisode: {
                            title: 'Episode 3',
                            summary: 'Reed finds the missing note in the library',
                            beats: ['Reed looks.', 'Mara points.', 'They cheer.'],
                          },
                          adCaptions: { beats: [{ role: 'hook', text: 'Reed finds the missing note' }] },
                        },
                      },
                      {
                        prompt: 'Reed finds the missing note in the library',
                        options: null,
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          }
        }
        throw new Error(`unexpected table ${table}`)
      },
    }

    const concepts = await loadRecentRunConcepts(client as never, {
      workspaceId: 'ws-1',
      automationId: 'auto-1',
    })
    const texts = concepts.map((c) => c.text)
    expect(texts).toContain('Wrote a roundup about AI chips')
    expect(texts).toContain('Reed finds the missing note in the library')
    expect(texts).toContain('Episode 3')
    expect(texts).toContain('Reed finds the missing note')
    expect(texts).toContain('Hook from another Reel.')
    expect(texts.filter((t) => t.toLowerCase() === 'reed finds the missing note in the library')).toHaveLength(1)
  })

  it('puts a concrete episode into the story prompt (variety avoids via invent, not Seedance)', () => {
    const prompt = buildStoryPrompt({
      instruction: 'Daily adventures of Reed and Mara',
      brandName: 'Wick & Key',
      episode: {
        title: 'Reed finds the missing note',
        summary: 'Reed finds a note Mara left.',
        beats: ['Reed searches.', 'Finds the note.', 'Reads it aloud.'],
        characters: ['Reed', 'Mara'],
        lines: [],
      },
    })
    expect(prompt).toContain('character story')
    expect(prompt).toContain('Act out this exact episode')
    expect(prompt).toContain('No product pitch')
    expect(prompt).toContain('Episode title: Reed finds the missing note')
    expect(prompt.toLowerCase()).not.toContain('invent one fresh episode')
  })
})

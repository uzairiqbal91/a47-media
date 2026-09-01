/**
 * ENG-447 U4 — the field readers, and the video shape nothing was reading (R13, R18; KTD9).
 *
 * The storyboard and spoken-script readers are exercised from `seam.test.ts`, where they are part
 * of the seam's story. This file exists for the video reader, whose whole point is that a shape can
 * be complete, persisted and reader-facing while no code anywhere looks at it — which is not a
 * property a seam test can show, because the seam was never entered.
 */
import { describe, expect, it } from 'vitest'

import { readVideoStructureFields, writeVideoStructureField } from './seam-fields'


describe('ENG-447 U4 (R13, R18, KTD9) — the pipeline video shape', () => {
  /**
   * The gap AE7 names: over the 30 days to 2026-08-29, five completed video runs wrote no filter
   * record at all. Two different shapes hid behind that one number, and only one of them is here —
   * a pipeline video storyboard, whose reader- and listener-facing text lives under
   * `video_structure.acts[].beats[]` where no field reader had ever looked. (The other shape, a
   * media-pointer payload with no text at all, is the agent media bridge's; it never reaches a
   * seam, so its record is written where the run is created.)
   */
  const STORYBOARD = {
    video_structure: {
      acts: [
        {
          act_name: 'Act I',
          timing: '0:00-0:20',
          beats: [
            {
              beat_number: '1',
              timing: '0:00',
              shot_type: 'wide',
              visual_description: 'Aerial over the financial district — slow push in.',
              narration: 'The regulator moved first — a rare step for a market this size.',
              on_screen_text: '🚀 BANK NEGARA MOVES',
              audio_notes: 'Low drone bed — building.',
            },
            {
              beat_number: '2',
              timing: '0:10',
              shot_type: 'close-up',
              visual_description: 'Trading screen.',
              narration: 'Analysts say the utilized framework had run its course.',
            },
          ],
        },
        {
          act_name: 'Act II',
          timing: '0:20-0:40',
          beats: [
            {
              beat_number: '3',
              timing: '0:20',
              shot_type: 'medium',
              visual_description: 'Press conference.',
              narration: 'Rates rose. Markets fell. Nobody blinked.',
              on_screen_text: 'THE NUMBERS',
            },
            { beat_number: '4', timing: '0:30', shot_type: 'wide', visual_description: 'Empty hall.', narration: '   ' },
          ],
        },
      ],
      retention_hooks: ['Open on the aerial'],
      b_roll_opportunities: ['Trading floor'],
    },
  }

  it('AE7: reads three narration fields and two on-screen-text fields, tagged by surface', () => {
    const fields = readVideoStructureFields(STORYBOARD)
    const spoken = fields.filter((f) => f.surface === 'spoken')
    const written = fields.filter((f) => f.surface === 'written')
    expect(spoken).toHaveLength(3)
    expect(written).toHaveLength(2)
    expect(spoken.map((f) => f.value)).toEqual([
      'The regulator moved first — a rare step for a market this size.',
      'Analysts say the utilized framework had run its course.',
      'Rates rose. Markets fell. Nobody blinked.',
    ])
    expect(written.map((f) => f.value)).toEqual(['🚀 BANK NEGARA MOVES', 'THE NUMBERS'])
  })

  it('a beat with empty narration produces no field and no error', () => {
    // Beat 4's narration is whitespace. The storyboard reader's discipline: a path that is absent
    // or blank yields nothing, rather than an empty field the filter then has to special-case.
    expect(readVideoStructureFields(STORYBOARD).some((f) => f.value.trim() === '')).toBe(false)
  })

  it('production direction is never read — the allowlist is reader- and listener-facing copy only', () => {
    // R23's discipline, applied to a second artifact shape. `visual_description`, `audio_notes`,
    // `shot_type` and `timing` are instructions to a renderer, not text anyone hears or reads, and
    // a prose rewriter let loose on "slow push in" produces a shot nobody asked for.
    const values = readVideoStructureFields(STORYBOARD).map((f) => f.value)
    expect(values.some((v) => v.includes('Aerial over'))).toBe(false)
    expect(values.some((v) => v.includes('Low drone bed'))).toBe(false)
    expect(values.some((v) => v.includes('wide'))).toBe(false)
  })

  it('write-back reaches the exact beat, leaves its siblings byte-identical, and creates nothing', () => {
    const fields = readVideoStructureFields(STORYBOARD)
    const target = fields.find((f) => f.surface === 'written')!
    const next = writeVideoStructureField(STORYBOARD, target.path, 'BANK NEGARA MOVES') as typeof STORYBOARD
    expect(next.video_structure.acts[0]!.beats[0]!.on_screen_text).toBe('BANK NEGARA MOVES')
    expect(next.video_structure.acts[0]!.beats[0]!.narration).toBe(STORYBOARD.video_structure.acts[0]!.beats[0]!.narration)
    expect(next.video_structure.acts[1]).toEqual(STORYBOARD.video_structure.acts[1])
    // Non-mutating.
    expect(STORYBOARD.video_structure.acts[0]!.beats[0]!.on_screen_text).toBe('🚀 BANK NEGARA MOVES')
    // A path whose parent is missing is a no-op, never a create.
    const untouched = writeVideoStructureField(STORYBOARD, ['video_structure', 'acts', '9', 'beats', '0', 'narration'], 'x')
    expect(untouched).toEqual(STORYBOARD)
  })

  it('returns nothing for a payload with no video structure', () => {
    expect(readVideoStructureFields(null)).toEqual([])
    expect(readVideoStructureFields({})).toEqual([])
    expect(readVideoStructureFields({ video_structure: { acts: 'not-an-array' } })).toEqual([])
    expect(readVideoStructureFields({ video_structure: { acts: [{ beats: null }] } })).toEqual([])
  })
})

/**
 * ENG-343 U2 — the operator's craft direction has to survive every seam.
 *
 * `runs.metadata` is client-writable under the `runs_update_own` RLS policy, so `readFormatIntent`
 * is not decoding trusted data: it is the boundary between a workspace member's JSON and a writer
 * prompt. It already clamps `description` and every numeric target for that reason; `instructions`
 * is the newest string to cross it and gets the same treatment.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  INTENT_BOUNDS,
  operatorDirectionBlock,
  readFormatIntent,
} from '@/lib/content/format-intent'

const BASE = { modality: 'text', description: 'A short commentary piece' }

describe('readFormatIntent — instructions', () => {
  it('carries the operator direction through', () => {
    const intent = readFormatIntent({
      format_intent: { ...BASE, instructions: 'Conversational tone, open on a hook.' },
    })

    expect(intent?.instructions).toBe('Conversational tone, open on a hook.')
  })

  it('clamps an oversized stored value instead of passing it into a prompt', () => {
    // The write seam clamps too. This one exists because the write seam is not the only writer:
    // the row is reachable from the browser with the member's own credentials.
    const oversized = 'x'.repeat(INTENT_BOUNDS.instructionsMaxChars + 500)
    const intent = readFormatIntent({ format_intent: { ...BASE, instructions: oversized } })

    expect(intent?.instructions).toHaveLength(INTENT_BOUNDS.instructionsMaxChars)
    expect(intent?.instructions).not.toBe(oversized)
  })

  it('drops a non-string value rather than stringifying it', () => {
    for (const value of [{ nested: true }, ['a'], 42, true, null]) {
      const intent = readFormatIntent({ format_intent: { ...BASE, instructions: value } })
      expect(intent?.instructions, JSON.stringify(value)).toBeUndefined()
    }
  })

  it('drops a whitespace-only value, so no empty section is rendered', () => {
    expect(readFormatIntent({ format_intent: { ...BASE, instructions: '   \n  ' } })?.instructions)
      .toBeUndefined()
  })

  it('reads a legacy intent that predates the field, unchanged', () => {
    // Every run recorded before this change has no `instructions` key. They must decode exactly as
    // they did, or the field would have broken the pipeline for every existing run.
    const intent = readFormatIntent({
      format_intent: { modality: 'text', description: 'A short article', textKind: 'article', words: 800 },
    })

    expect(intent).toEqual({ modality: 'text', description: 'A short article', textKind: 'article', words: 800 })
    expect(intent).not.toHaveProperty('instructions')
  })

  it('keeps direction on non-text modalities too', () => {
    // A carousel or an audio piece gets craft direction the same way an article does; the tool has
    // one `instructions` field, not one per modality.
    const intent = readFormatIntent({
      format_intent: { modality: 'carousel', description: 'A five-slide explainer', instructions: 'Punchy, no jargon.' },
    })

    expect(intent?.instructions).toBe('Punchy, no jargon.')
  })
})

describe('operatorDirectionBlock', () => {
  it('renders a labelled block when direction exists, and nothing when it does not', () => {
    const withDirection = operatorDirectionBlock({
      modality: 'text', description: 'd', instructions: 'Follow the money.',
    })

    expect(withDirection).toContain('OPERATOR DIRECTION')
    expect(withDirection).toContain('Follow the money.')
    expect(operatorDirectionBlock({ modality: 'text', description: 'd' })).toBe('')
    expect(operatorDirectionBlock(undefined)).toBe('')
  })
})

describe('every prompt seam that reads the description also reads the direction', () => {
  it('leaves no generation arm where the operator direction is silently dropped', () => {
    // The whole incident is a value that existed at one seam and not the next. `pipeline.ts` renders
    // the intent into four prompts — storyboard, carousel copy, audio/video, free-form text — and a
    // fifth added later without direction would reproduce the bug in a new arm, silently.
    //
    // So this counts the live interpolation sites rather than trusting that a helper is called
    // somewhere: a read site is not a live caller.
    const source = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const descriptionSites = source.match(/\$\{(?:storyboard)?[Ii]ntent[?]?\.description\}/g) ?? []
    const directionSites = source.match(/operatorDirectionBlock\(intent\)|storyboardIntent\?\.instructions/g) ?? []

    expect(descriptionSites).toHaveLength(4)
    expect(directionSites).toHaveLength(4)
  })
})

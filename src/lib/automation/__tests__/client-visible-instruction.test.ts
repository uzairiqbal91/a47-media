import { describe, expect, it } from 'vitest'

import { EXECUTION_DIRECTIVE } from '@/lib/editorial/sweep/execution-directive'
import { HEADLESS_DIRECTIVE } from '@/lib/automation/agent-runner'
import {
  STARTED_BY_AUTOMATION_LABEL,
  clientVisibleUserContent,
  stripHeadlessOperatorBlock,
} from '@/lib/automation/client-visible-instruction'

const BRIEF = 'Create a carousel about the day\'s biggest news, explained.'

describe('stripHeadlessOperatorBlock', () => {
  it('keeps a human-typed message byte-for-byte, including trailing whitespace', () => {
    const typed = 'Write a LinkedIn post about pegs.\n\n'
    expect(stripHeadlessOperatorBlock(typed)).toBe(typed)
    expect(stripHeadlessOperatorBlock('hello [not an automated run]')).toBe(
      'hello [not an automated run]',
    )
  })

  it('strips the live HEADLESS_DIRECTIVE and leaves the client brief', () => {
    expect(stripHeadlessOperatorBlock(`${BRIEF}\n\n${HEADLESS_DIRECTIVE}`)).toBe(BRIEF)
  })

  it('strips EXECUTION_DIRECTIVE and HEADLESS_DIRECTIVE when both are present', () => {
    const planned = [
      "Make today's scheduled piece for this client.",
      '',
      'Headline: GCC currency pegs',
      '',
      EXECUTION_DIRECTIVE,
    ].join('\n')
    expect(stripHeadlessOperatorBlock(`${planned}\n\n${HEADLESS_DIRECTIVE}`)).toBe(
      "Make today's scheduled piece for this client.\n\nHeadline: GCC currency pegs",
    )
  })

  it('strips an older shorter Automated-run block that no longer matches the constant', () => {
    const legacy =
      `${BRIEF}\n\n[Automated run — no human is watching. Produce exactly one on-brand draft `
      + 'for later review, then call complete_task.]'
    expect(stripHeadlessOperatorBlock(legacy)).toBe(BRIEF)
  })

  it('does not invent a brief when the message is only the operator block', () => {
    expect(stripHeadlessOperatorBlock(HEADLESS_DIRECTIVE)).toBe('')
  })
})

describe('clientVisibleUserContent', () => {
  it('flags a leaked directive as automation even without metadata', () => {
    expect(clientVisibleUserContent(`${BRIEF}\n\n${HEADLESS_DIRECTIVE}`)).toEqual({
      content: BRIEF,
      fromAutomation: true,
    })
  })

  it('flags a persist-stripped brief via metadata.fromAutomation', () => {
    expect(clientVisibleUserContent(BRIEF, { fromAutomation: true })).toEqual({
      content: BRIEF,
      fromAutomation: true,
    })
  })

  it('leaves ordinary chat unmarked', () => {
    expect(clientVisibleUserContent(BRIEF, { fromAutomation: false })).toEqual({
      content: BRIEF,
      fromAutomation: false,
    })
  })

  it('exposes the chrome label the bubble should use', () => {
    expect(STARTED_BY_AUTOMATION_LABEL).toBe('Started by automation')
  })
})

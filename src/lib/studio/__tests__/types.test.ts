/**
 * ENG-832 — every reader of a job's stored inputs goes through one role parser, so a video to edit
 * or extend is never read back as a reference (which would send a different paid job).
 */
import { describe, expect, it } from 'vitest'
import { parseInputRole } from '../types'

describe('parseInputRole', () => {
  it('knows every role, and nothing else', () => {
    for (const role of ['start', 'end', 'reference', 'edit', 'extend']) expect(parseInputRole(role)).toBe(role)
    expect(parseInputRole('source')).toBeNull()
    expect(parseInputRole(undefined)).toBeNull()
  })
})

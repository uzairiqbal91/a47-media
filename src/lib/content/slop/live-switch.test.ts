/**
 * ENG-447 U1 — the platform switch that turns the filter from record-only into an editor.
 *
 * Mirrors `enforce-constraints.test.ts`'s "the kill switch — DEFAULT OFF" block deliberately: the
 * two switches guard the same class of action (an edit to a client's prose) and so must fail in the
 * same direction, and a reader comparing them should find the same shape.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LIVE_SLOP_CONFIG, SHIPPED_SLOP_CONFIG } from './config'
import { filterText } from './filter'
import { emptyRecord, withFilterMetadata } from './record'
import { filterAtSeam } from './seam'
import {
  SLOP_FILTER_LIVE_ALL_WORKSPACES,
  isSlopFilterLiveEnabled,
  isSlopFilterLiveForWorkspace,
  resolveSlopFilterConfig,
} from './live-switch'

const ENABLED = 'SLOP_FILTER_LIVE_ENABLED'
const WORKSPACES = 'SLOP_FILTER_LIVE_WORKSPACES'

const WORKSPACE = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-8888-7777-6666-555555555555'

describe('the platform switch (SLOP_FILTER_LIVE_ENABLED) — DEFAULT OFF', () => {
  beforeEach(() => {
    delete process.env[ENABLED]
    delete process.env[WORKSPACES]
  })
  afterEach(() => {
    delete process.env[ENABLED]
    delete process.env[WORKSPACES]
    vi.restoreAllMocks()
  })

  it('default OFF; only the exact string true enables', () => {
    // Same polarity as CONSTRAINT_ENFORCEMENT_ENABLED and for the same reason: this switch guards
    // an EDIT, so its absence must remove the change, not the protection. Mutation that kills this:
    // adopt the falsy-string convention CLAIM_CHECK_ENABLED uses.
    expect(isSlopFilterLiveEnabled()).toBe(false)
    for (const notOn of ['false', '0', 'off', 'no', '1', 'on', 'yes', 'TRUE', 'True', '']) {
      process.env[ENABLED] = notOn
      expect(isSlopFilterLiveEnabled(), notOn).toBe(false)
    }
    process.env[ENABLED] = 'true'
    expect(isSlopFilterLiveEnabled()).toBe(true)
    process.env[ENABLED] = ' true '
    expect(isSlopFilterLiveEnabled()).toBe(true)
  })

  it('both halves are required — enabled alone with no workspace list is OFF', () => {
    process.env[ENABLED] = 'true'
    expect(isSlopFilterLiveForWorkspace(WORKSPACE)).toBe(false)
    process.env[WORKSPACES] = ''
    expect(isSlopFilterLiveForWorkspace(WORKSPACE)).toBe(false)
    process.env[WORKSPACES] = '   '
    expect(isSlopFilterLiveForWorkspace(WORKSPACE)).toBe(false)
  })

  it('a listed workspace is on; an unlisted one is off, and the near-miss is logged', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    process.env[ENABLED] = 'true'
    process.env[WORKSPACES] = `${WORKSPACE}, ${OTHER}`
    expect(isSlopFilterLiveForWorkspace(WORKSPACE)).toBe(true)
    expect(isSlopFilterLiveForWorkspace(OTHER)).toBe(true)
    expect(warn).not.toHaveBeenCalled()

    expect(isSlopFilterLiveForWorkspace('a-workspace-nobody-listed')).toBe(false)
    // A typo'd id and a deliberate scope decision produce the same silent no-op without this line.
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('the wildcard is honoured ONLY as the sole entry; mixed with ids it refuses loudly', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    process.env[ENABLED] = 'true'
    process.env[WORKSPACES] = SLOP_FILTER_LIVE_ALL_WORKSPACES
    expect(isSlopFilterLiveForWorkspace(WORKSPACE)).toBe(true)
    expect(isSlopFilterLiveForWorkspace(OTHER)).toBe(true)
    expect(error).not.toHaveBeenCalled()

    // One stray token — an expanded shell glob, a copy-paste artifact, a half-finished edit — must
    // not promote a scoped enablement to the whole fleet.
    process.env[WORKSPACES] = `${SLOP_FILTER_LIVE_ALL_WORKSPACES},${WORKSPACE}`
    expect(isSlopFilterLiveForWorkspace(WORKSPACE)).toBe(false)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('a missing workspace id is not a workspace — null, undefined and blank are all off', () => {
    process.env[ENABLED] = 'true'
    process.env[WORKSPACES] = SLOP_FILTER_LIVE_ALL_WORKSPACES
    expect(isSlopFilterLiveForWorkspace(null)).toBe(false)
    expect(isSlopFilterLiveForWorkspace(undefined)).toBe(false)
    expect(isSlopFilterLiveForWorkspace('  ')).toBe(false)
  })
})

describe('resolveSlopFilterConfig', () => {
  beforeEach(() => {
    delete process.env[ENABLED]
    delete process.env[WORKSPACES]
  })
  afterEach(() => {
    delete process.env[ENABLED]
    delete process.env[WORKSPACES]
  })

  it('returns the shipped config when the switch is off, for any workspace', () => {
    expect(resolveSlopFilterConfig(WORKSPACE)).toBe(SHIPPED_SLOP_CONFIG)
    expect(resolveSlopFilterConfig(null)).toBe(SHIPPED_SLOP_CONFIG)
  })

  it('returns the live config only for a workspace the switch names', () => {
    process.env[ENABLED] = 'true'
    process.env[WORKSPACES] = WORKSPACE
    expect(resolveSlopFilterConfig(WORKSPACE)).toBe(LIVE_SLOP_CONFIG)
    expect(resolveSlopFilterConfig(OTHER)).toBe(SHIPPED_SLOP_CONFIG)
    // A call with no workspace id gets the shipped config: a path that cannot say whose prose it is
    // holding does not edit it.
    expect(resolveSlopFilterConfig(null)).toBe(SHIPPED_SLOP_CONFIG)
  })
})

describe('AE9 / R5 — with the switch off, and for anything already stored, nothing moves', () => {
  const STORED = '11111111-2222-3333-4444-555555555555'

  afterEach(() => {
    delete process.env[ENABLED]
    delete process.env[WORKSPACES]
  })

  it('AE9: switch unset, a piece full of tells comes back byte-identical', async () => {
    delete process.env[ENABLED]
    delete process.env[WORKSPACES]
    const text = [
      '## Why This Transmission Channel Matters',
      '',
      '🚀 The regulator moved first — a rare step. Talks collapsed — the company withdrew.',
      'It was fast, clean — and final. Revenue rose over 2019—2021.',
    ].join('\n')

    const result = await filterText({
      text,
      surface: 'written',
      language: 'en',
      config: resolveSlopFilterConfig(STORED),
      disclaimerTexts: [],
      outletNames: [],
      rewrite: (async () => {
        throw new Error('the rewriter must not be called with the switch off')
      }) as never,
    })

    expect(result.text).toBe(text)
    expect(result.changed).toBe(false)
    expect(result.record.configName).toBe('shipped')
    // Recorded, though: "off" means record-only, not blind.
    expect(result.record.fired.length).toBeGreaterThan(0)
    expect(result.record.edits).toEqual([])
  })

  it('R5: an artifact already carrying this seam’s marker is untouched however the switch stands', async () => {
    // The only way a stored piece could be rewritten is a second pass over it, and R17's marker is
    // what makes that impossible. Proved with the switch ON, because that is the state in which a
    // second pass would actually edit something.
    process.env[ENABLED] = 'true'
    process.env[WORKSPACES] = SLOP_FILTER_LIVE_ALL_WORKSPACES

    const body = 'The regulator moved first — a rare step.'
    const stored = withFilterMetadata(
      { some_other_key: 'kept' },
      emptyRecord({ filteredAt: '2026-08-28T00:00:00.000Z', configName: 'shipped', surface: 'written' }),
      'pipeline-text',
    )
    const filter = vi.fn()
    const result = await filterAtSeam(body, {
      seam: 'pipeline-text',
      surface: 'written',
      language: 'en',
      workspaceId: STORED,
      client: {} as never,
      metadata: stored,
      disclaimerTexts: [],
      outletNames: [],
      filter: filter as never,
    })

    expect(result.text).toBe(body)
    expect(result.skipped).toBe('re-entry')
    expect(result.metadata).toBe(stored)
    expect(filter).not.toHaveBeenCalled()
  })
})

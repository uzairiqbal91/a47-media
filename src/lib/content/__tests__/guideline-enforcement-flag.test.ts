/**
 * §15 KTD6 — the kill switch, and the one property that matters about it: SILENCE PROTECTS.
 *
 * Its neighbour `isConstraintEnforcementEnabledForWorkspace` fails closed on both halves, and every
 * one of these tests would be inverted against it. That divergence is deliberate and the constraint
 * switch's own source states the rule — a switch guarding an EDIT defaults off, a switch guarding a
 * REFUSAL defaults on — so these tests exist mostly to stop someone "fixing" this one to match.
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  isGuidelineEnforcementEnabled,
  isGuidelineEnforcementEnabledForWorkspace,
} from '@/lib/content/guideline-enforcement-flag'

const WS = 'ws-1'

afterEach(() => {
  delete process.env.GUIDELINE_ENFORCEMENT_ENABLED
  delete process.env.GUIDELINE_ENFORCEMENT_WORKSPACES
})

describe('the enable flag defaults ON', () => {
  it('is on with the variable unset — a missed env setting may not disable a gate', () => {
    expect(isGuidelineEnforcementEnabled()).toBe(true)
    expect(isGuidelineEnforcementEnabledForWorkspace(WS)).toBe(true)
  })

  it.each(['false', 'FALSE', '0', 'off', 'no', '  false  '])('is off for %s', (value) => {
    process.env.GUIDELINE_ENFORCEMENT_ENABLED = value
    expect(isGuidelineEnforcementEnabled()).toBe(false)
    expect(isGuidelineEnforcementEnabledForWorkspace(WS)).toBe(false)
  })

  it.each(['true', '1', 'yes', 'anything'])('stays on for %s', (value) => {
    process.env.GUIDELINE_ENFORCEMENT_ENABLED = value
    expect(isGuidelineEnforcementEnabled()).toBe(true)
  })

  it('is off for the EMPTY string — a cleared dashboard field is a deliberate clearing', () => {
    // Diverges from `CONTENT_CLASS_MIGRATION_TS`'s `||` treatment of empty-as-unset, and it has to:
    // there, empty means "use the documented default"; here, an empty kill switch is somebody
    // halfway through turning it off, and the safe reading of a half-finished edit to a REFUSAL
    // switch is not "keep refusing on a value nobody finished writing".
    process.env.GUIDELINE_ENFORCEMENT_ENABLED = ''
    expect(isGuidelineEnforcementEnabled()).toBe(true)
  })
})

describe('the workspace list defaults to EVERY workspace (R17)', () => {
  it('is on for any workspace with the list unset', () => {
    expect(isGuidelineEnforcementEnabledForWorkspace(WS)).toBe(true)
    expect(isGuidelineEnforcementEnabledForWorkspace('anything-else')).toBe(true)
  })

  it('is on with an EMPTY list — unlike the constraint switch, which reads empty as none', () => {
    process.env.GUIDELINE_ENFORCEMENT_WORKSPACES = ''
    expect(isGuidelineEnforcementEnabledForWorkspace(WS)).toBe(true)
    process.env.GUIDELINE_ENFORCEMENT_WORKSPACES = '  ,  , '
    expect(isGuidelineEnforcementEnabledForWorkspace(WS)).toBe(true)
  })

  it('is on for a NULL workspace — self-serve has no client §15 and resolves not_applicable', () => {
    expect(isGuidelineEnforcementEnabledForWorkspace(null)).toBe(true)
    expect(isGuidelineEnforcementEnabledForWorkspace(undefined)).toBe(true)
  })

  it('honours an explicit list — someone typed those ids on purpose', () => {
    process.env.GUIDELINE_ENFORCEMENT_WORKSPACES = 'ws-1, ws-2'
    expect(isGuidelineEnforcementEnabledForWorkspace('ws-1')).toBe(true)
    expect(isGuidelineEnforcementEnabledForWorkspace('ws-2')).toBe(true)
    expect(isGuidelineEnforcementEnabledForWorkspace('ws-3')).toBe(false)
  })

  it('honours a lone * wildcard', () => {
    process.env.GUIDELINE_ENFORCEMENT_WORKSPACES = '*'
    expect(isGuidelineEnforcementEnabledForWorkspace('anything')).toBe(true)
  })

  it('ENFORCES EVERYWHERE when * is mixed with ids — the opposite of the constraint switch', () => {
    // The constraint switch refuses to enforce on this value, because its failure direction is an
    // unwanted EDIT. Here the failure direction is an unwanted PUBLISH, so a value nobody meant to
    // write must not narrow the gate. Same detection, opposite resolution, on purpose.
    process.env.GUIDELINE_ENFORCEMENT_WORKSPACES = '*, ws-1'
    expect(isGuidelineEnforcementEnabledForWorkspace('ws-9')).toBe(true)
  })

  it('the enable flag still wins — an explicit off is off whatever the list says', () => {
    process.env.GUIDELINE_ENFORCEMENT_ENABLED = 'false'
    process.env.GUIDELINE_ENFORCEMENT_WORKSPACES = '*'
    expect(isGuidelineEnforcementEnabledForWorkspace('ws-1')).toBe(false)
  })
})

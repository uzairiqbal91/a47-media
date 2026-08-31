/**
 * ENG-447 U1 — the two named configurations, pinned side by side.
 *
 * `human-corpus.test.ts` owns the R28 derivation guard for the SHIPPED config (that its
 * `detectOnly` is what the false-positive arm returns, and that the derivation is not vacuous).
 * This file owns the narrower fact that ENG-447 introduces: there are exactly two production
 * configurations, they differ in exactly one field, and the live one exempts exactly the four lens
 * measuring rules — no more, no fewer.
 *
 * The live list is a HAND-SET LITERAL, not a re-run of R28's derivation. R28 still honestly returns
 * everything (there is still no human-reference corpus), and ENG-447's Key Decision is that the
 * corpus stops being a precondition — not that the derivation changed its answer.
 */

import { describe, expect, it } from 'vitest'

import { CATALOGUE, LENS_CONSTRAINT_PATTERN_IDS, PATTERN_IDS } from './catalogue'
import { FULL_AGGRESSION_CONFIG, LIVE_SLOP_CONFIG, SHIPPED_SLOP_CONFIG, isDetectOnly } from './config'

describe('the named configurations', () => {
  it('the catalogue count is derived, not written out — one place to update', () => {
    expect(PATTERN_IDS.length).toBe(CATALOGUE.length)
  })

  it('shipped still detects everything and edits nothing', () => {
    expect([...SHIPPED_SLOP_CONFIG.detectOnly].sort()).toEqual([...PATTERN_IDS].sort())
  })

  it('live exempts EXACTLY the four lens measuring rules, so the catalogue tells edit', () => {
    expect([...LIVE_SLOP_CONFIG.detectOnly].sort()).toEqual([...LENS_CONSTRAINT_PATTERN_IDS].sort())
    // The complement is what ENG-447 switches on. Asserted as a set rather than a count so adding a
    // catalogue pattern without thinking about it cannot pass by keeping a number right.
    const editing = PATTERN_IDS.filter((id) => !LIVE_SLOP_CONFIG.detectOnly.includes(id))
    expect(editing.length).toBe(PATTERN_IDS.length - LENS_CONSTRAINT_PATTERN_IDS.length)
    for (const id of LENS_CONSTRAINT_PATTERN_IDS) {
      expect(isDetectOnly(LIVE_SLOP_CONFIG, id), id).toBe(true)
    }
    for (const id of editing) {
      expect(isDetectOnly(LIVE_SLOP_CONFIG, id), id).toBe(false)
    }
  })

  it('the four lens rules keep their existing route under BOTH configs (R2)', () => {
    // The whole-piece enforcement loop is licensed by SEAM_EDITABLE_PATTERN_IDS, never by
    // `detectOnly`. Emptying `detectOnly` for the four would ADD the broken span-rewriter path on
    // top of the loop — KD15's overload rule, which ENG-447 does not repeal.
    for (const id of LENS_CONSTRAINT_PATTERN_IDS) {
      expect(isDetectOnly(SHIPPED_SLOP_CONFIG, id), id).toBe(true)
      expect(isDetectOnly(LIVE_SLOP_CONFIG, id), id).toBe(true)
    }
  })

  it('the three configs scan the same patterns and are told apart by name', () => {
    for (const config of [SHIPPED_SLOP_CONFIG, LIVE_SLOP_CONFIG, FULL_AGGRESSION_CONFIG]) {
      expect([...config.patternIds].sort()).toEqual([...PATTERN_IDS].sort())
    }
    const names = [SHIPPED_SLOP_CONFIG.name, LIVE_SLOP_CONFIG.name, FULL_AGGRESSION_CONFIG.name]
    expect(new Set(names).size).toBe(names.length)
    expect(LIVE_SLOP_CONFIG.name).toBe('live')
  })

  it('live is NOT full aggression — the four measuring rules are the difference', () => {
    // A live config that accidentally equalled FULL_AGGRESSION_CONFIG would route the four lens
    // rules into the span rewriter, which is the path KD15 exists to keep shut.
    expect([...LIVE_SLOP_CONFIG.detectOnly].sort()).not.toEqual(
      [...FULL_AGGRESSION_CONFIG.detectOnly].sort(),
    )
    expect(LIVE_SLOP_CONFIG.detectOnly.length).toBeGreaterThan(0)
  })
})

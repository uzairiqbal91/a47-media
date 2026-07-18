import { describe, it, expect } from 'vitest'
import { createChargeOrderLog } from './_charge-order'

/** The harness IS a verification mechanism — prove it cannot false-pass the sequences that matter. */
describe('createChargeOrderLog.assertChargeFirst', () => {
  it('passes a correct multi-scene interleaving (each insert after its own deduct)', () => {
    const log = createChargeOrderLog()
    log.recordDeduct('a')
    log.recordPendingInsert('a')
    log.recordDeduct('b')
    log.recordPendingInsert('b')
    log.assertChargeFirst()
  })

  it('FAILS when a later scene inserts before its own deduct, even though the FIRST deduct came first', () => {
    // The exact false-pass the old global first-vs-first check waved through:
    // [deduct A, insert A, insert B, deduct B] — scene B is drain-visible before its charge.
    const log = createChargeOrderLog()
    log.recordDeduct('a')
    log.recordPendingInsert('a')
    log.recordPendingInsert('b')
    log.recordDeduct('b')
    expect(() => log.assertChargeFirst()).toThrowError(/free-render window/)
  })

  it('FAILS an id-less pending insert with no earlier deduct at all (legacy fallback)', () => {
    const log = createChargeOrderLog()
    log.recordPendingInsert()
    log.recordDeduct()
    expect(() => log.assertChargeFirst()).toThrowError(/free-render window/)
  })

  it('passes when no pending insert happened (e.g. insufficient credits)', () => {
    const log = createChargeOrderLog()
    log.recordDeduct('a')
    log.assertChargeFirst()
  })
})

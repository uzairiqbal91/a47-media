import { describe, expect, it } from 'vitest'

import { pauseOutcomeMessage } from '../today-copy'

/**
 * ENG-534 — the sentence a pause produces.
 *
 * The half that matters is the second one. A pause stops every piece it CAN stop, and there is
 * exactly one it cannot: a piece already handed to Post for Me, which may be live on the client's
 * account this second. `cancelUnexecutedItems` leaves that row alone deliberately — so the report
 * has to name it, or "3 pieces stopped" is a lie told by a sentence instead of by a status column.
 */
describe('pauseOutcomeMessage', () => {
  it('says what was stopped', () => {
    expect(pauseOutcomeMessage({ paused: true, cancelledItems: 0, stillPublishing: 0 })).toBe(
      'Paused. Nothing was waiting to go out.',
    )
    expect(pauseOutcomeMessage({ paused: true, cancelledItems: 1, stillPublishing: 0 })).toBe(
      'Paused — 1 piece stopped.',
    )
    expect(pauseOutcomeMessage({ paused: true, cancelledItems: 3, stillPublishing: 0 })).toBe(
      'Paused — 3 pieces stopped.',
    )
  })

  it('NAMES the piece a pause could not take back', () => {
    // Mutation that kills this: dropping the second sentence. The client would read "2 pieces
    // stopped" and then watch a third appear on their account.
    expect(pauseOutcomeMessage({ paused: true, cancelledItems: 2, stillPublishing: 1 })).toBe(
      'Paused — 2 pieces stopped. 1 piece was already being posted and will finish.',
    )
    expect(pauseOutcomeMessage({ paused: true, cancelledItems: 0, stillPublishing: 2 })).toBe(
      'Paused. Nothing was waiting to go out. 2 pieces were already being posted and will finish.',
    )
  })

  it('says nothing on a resume', () => {
    // A resume un-cancels nothing, so it has nothing to report — and a sentence claiming otherwise
    // would suggest the stopped pieces were coming back.
    expect(pauseOutcomeMessage({ paused: false, cancelledItems: 0, stillPublishing: 0 })).toBeNull()
    expect(pauseOutcomeMessage({ paused: false, cancelledItems: 2, stillPublishing: 1 })).toBeNull()
  })
})

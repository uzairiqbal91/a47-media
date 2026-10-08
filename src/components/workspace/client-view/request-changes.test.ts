import { describe, expect, it } from 'vitest'
import { REJECT_REASONS } from '@/components/workspace/reject-reasons'
import {
  CLIENT_CHANGE_REASONS,
  commentAfterPickingReason,
  composeClientRejection,
  hasMeaningfulComment,
} from './request-changes'

describe('request changes', () => {
  it('stores the team vocabulary where the two lists overlap', () => {
    const team = new Set(REJECT_REASONS.map((r) => r.label))
    const stored = CLIENT_CHANGE_REASONS.filter((r) => !r.requiresDetail).map((r) => r.storedLabel)
    expect(stored).toEqual(['Wrong photo', 'Too long', 'Off-brand voice', 'Facts look wrong'])
    for (const label of ['Too long', 'Off-brand voice', 'Facts look wrong']) expect(team.has(label)).toBe(true)
  })

  it('puts a starter phrase into an empty comment, and swaps one starter for another', () => {
    expect(commentAfterPickingReason('', 'too_long')).toBe('This is too long: ')
    expect(commentAfterPickingReason('This is too long: ', 'wrong_photo')).toBe('The photo is wrong: ')
  })

  it('never overwrites words the client typed', () => {
    expect(commentAfterPickingReason('Use the can shot', 'wrong_photo')).toBe('Use the can shot')
  })

  it('a bare starter phrase is not a comment', () => {
    expect(hasMeaningfulComment('This is too long:')).toBe(false)
    expect(hasMeaningfulComment('   ')).toBe(false)
    expect(composeClientRejection('too_long', 'This is too long: ')).toBe('')
  })

  it('stores the comment, headed by the reason label unless it already says it', () => {
    expect(composeClientRejection('too_long', 'This is too long: cut the last line')).toBe('This is too long: cut the last line')
    expect(composeClientRejection('wrong_photo', 'Show the can, not a glass')).toBe('Wrong photo: Show the can, not a glass')
    expect(composeClientRejection('something_else', 'Post it on Friday instead')).toBe('Post it on Friday instead')
    expect(composeClientRejection(null, '  Shorter please  ')).toBe('Shorter please')
  })
})

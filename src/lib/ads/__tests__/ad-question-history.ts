/**
 * The ad question as it was before each later check was added, rebuilt from today's question. Tests
 * use it to show an older version's wording is kept word for word: strip the newer check, then compare
 * the fingerprint with the one pinned for that version.
 */
import { createHash } from 'node:crypto'

import { AD_REVIEW_SYSTEM, PRODUCT_MATCH_RULE } from '../ad-review'

export const fingerprint = (question: string) => createHash('sha256').update(question).digest('hex').slice(0, 12)

/**
 * The ad question before product match (ENG-2260): today's question with that check removed.
 * ENG-2263 rewrote the visual rule on staging, so this is staging's question (`6b2a68901f8a`),
 * not the older ENG-2135 pin `acc247017ba3`.
 */
export function adQuestionV8(question: string = AD_REVIEW_SYSTEM): string {
  return question
    .replace(`${PRODUCT_MATCH_RULE}\n`, '')
    .replace('Judge ten things.', 'Judge nine things.')
    .replace(/"product_match":\{"verdict":"fail","reason":"\.\.\.","at":"0:05","issues":\[\{"at":"0:05","what":"\.\.\."\}\]\},/, '')
}

/** Staging's ad question before product match was added. */
export const AD_QUESTION_V8_HASH = '6b2a68901f8a'

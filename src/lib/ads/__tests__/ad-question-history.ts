/**
 * The ad question as it was before each later check was added, rebuilt from today's question. Tests
 * use it to show an older version's wording is kept word for word: strip the newer checks, then
 * compare the fingerprint with the one pinned for that version.
 */
import { createHash } from 'node:crypto'

import { AD_REVIEW_SYSTEM, CLAIMS_RULE, NATIVE_RULE, ON_PLAN_RULE, PRODUCT_MATCH_RULE, PROOF_RULE, SHOT_ENDS_RULE } from '../ad-review'

export const fingerprint = (question: string) => createHash('sha256').update(question).digest('hex').slice(0, 12)

/** Version 12's ad question (ENG-2379): today's without claims agree (ENG-2226). */
export function adQuestionV12(question: string = AD_REVIEW_SYSTEM): string {
  return question
    .replace(`${CLAIMS_RULE}\n`, '')
    .replace('Judge fourteen things.', 'Judge thirteen things.')
    .replace(/"claims":\{"claims":\[\{[^\]]*\}\],"conflicts":\[\]\},/, '')
}

/**
 * Version 12's fingerprint (ENG-2379): the ad question before claims agree (ENG-2226 gap 2). It includes
 * the step-order line in the visual rule (ENG-2226 gap 1), which shipped as version 12 (`e8f7185a59d6` without it).
 */
export const AD_QUESTION_V12_HASH = 'ea298948fbf6'

/** Version 11's ad question (ENG-2262): version 12's without proof and on-plan's end states (ENG-2379). */
export function adQuestionV11(question: string = AD_REVIEW_SYSTEM): string {
  return adQuestionV12(question)
    .replace(`${SHOT_ENDS_RULE}\n`, '')
    .replace(`${PROOF_RULE}\n`, '')
    .replace('Judge thirteen things.', 'Judge twelve things.')
    .replace(',"ends":[{"shot":1,"planned":"...","seen":"...","at":"0:03","matches":"no"}]', '')
    .replace(/"proof":\{"shots":\[\{[^\]]*\}\]\},/, '')
}

/** Version 11's fingerprint (ENG-2262): the ad question before ENG-2379, re-pinned for ENG-2360 and for ENG-2226 (step order in the visual rule). */
export const AD_QUESTION_V11_HASH = '86f4c5797af7'

/** Version 10's ad question (ENG-2261): version 11's without feels native (ENG-2262). */
export function adQuestionV10(question: string = AD_REVIEW_SYSTEM): string {
  return adQuestionV11(question)
    .replace(`${NATIVE_RULE}\n`, '')
    .replace('Judge twelve things.', 'Judge eleven things.')
    .replace(/"native":\{"verdict":"warn","reason":"\.\.\.","at":"0:02","signs":\[\{"kind":"skin","at":"0:02","what":"\.\.\."\}\]\},/, '')
}

/** Version 10's fingerprint (ENG-2261), re-pinned after ENG-2263 rewrote the visual rule, again for ENG-2360 (soft products), and for ENG-2226 (step order). */
export const AD_QUESTION_V10_HASH = '28b29d399ce0'

/** Version 9's ad question (ENG-2260): version 10's without on-plan (ENG-2261). */
export function adQuestionV9(question: string = AD_REVIEW_SYSTEM): string {
  return adQuestionV10(question)
    .replace(`${ON_PLAN_RULE}\n`, '')
    .replace('Judge eleven things.', 'Judge ten things.')
    .replace(/"on_plan":\{"verdict":"warn","reason":"\.\.\.","at":"0:06","issues":\[\{"kind":"shot","at":"0:06","what":"\.\.\."\}\]\},/, '')
}

/** Version 9's fingerprint: staging's question with product match, after ENG-2263 rewrote the visual rule; re-pinned for ENG-2360 and ENG-2226. */
export const AD_QUESTION_V9_HASH = 'dbccf48a4635'

/**
 * The ad question before product match (ENG-2260): version 9's with that check removed.
 * ENG-2263 rewrote the visual rule on staging, so this is staging's question (`6b2a68901f8a`; `55208651f003` after ENG-2360; `17e0e744b2fb` after ENG-2226),
 * not the older ENG-2135 pin `acc247017ba3`.
 */
export function adQuestionV8(question: string = AD_REVIEW_SYSTEM): string {
  return adQuestionV9(question)
    .replace(`${PRODUCT_MATCH_RULE}\n`, '')
    .replace('Judge ten things.', 'Judge nine things.')
    .replace(/"product_match":\{"verdict":"fail","reason":"\.\.\.","at":"0:05","issues":\[\{"at":"0:05","what":"\.\.\."\}\]\},/, '')
}

/** Staging's ad question before product match was added. */
export const AD_QUESTION_V8_HASH = '17e0e744b2fb'

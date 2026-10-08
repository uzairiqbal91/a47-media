/**
 * ENG-1142: new accounts start with NO extra usage. The free plan is the weekly allowance
 * ($1 a week, confirmed email only) in `usage_allowances`, not a balance grant.
 */
export const DEFAULT_CREDIT_BALANCE = 0

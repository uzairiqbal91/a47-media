/** The responses the Mission Control capability gates and the guest checks give (ENG-925, ENG-2365). */
import { NextResponse } from 'next/server'
import { guestOwnAccountEnabled, type GuestCheck } from './guest-own-account'

export function forbiddenResponse(message: string): NextResponse {
  return NextResponse.json({ error: 'Forbidden', message }, { status: 403 })
}

/** What a caller is told when access could not be checked (a database blip). Retryable. */
export const ACCESS_CHECK_UNAVAILABLE_MESSAGE = 'We could not check your access just now. Please try again in a moment.'

export function unavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: 'access_check_unavailable', message: ACCESS_CHECK_UNAVAILABLE_MESSAGE },
    { status: 503, headers: { 'Retry-After': '5' } },
  )
}

/** What an external user is told when a route refuses them (ENG-925). */
export const EXTERNAL_REVIEW_ONLY_MESSAGE =
  'Your access is review-only: you can view, approve and reject content, but not create, edit, render, connect accounts, spend credits or publish.'

/** What they are told instead once they may create in their own account (ENG-2365). */
export const GUEST_OWN_ACCOUNT_MESSAGE =
  'You can create in your own account, but not here. On brands you review you can only view, approve and reject.'

/** With the ENG-2365 switch on, the old sentence ("you cannot create or spend") would be untrue. */
export function reviewOnlyResponse(): NextResponse {
  return forbiddenResponse(guestOwnAccountEnabled() ? GUEST_OWN_ACCOUNT_MESSAGE : EXTERNAL_REVIEW_ONLY_MESSAGE)
}

/** The response for a check on a guest's object (`guest-own-account.ts`), or null to proceed. */
export function guestCheckResponse(check: GuestCheck): NextResponse | null {
  if (check === 'clear') return null
  return check === 'unknown' ? unavailableResponse() : reviewOnlyResponse()
}

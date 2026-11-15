/**
 * ENG-2111 — the switch for the customer launch of brand workspaces (ENG-2096).
 *
 * Personal workspaces are retired: a person's work belongs to a brand they create with `add_brand`.
 * Staff can create brands today, so no new personal workspace is made for staff. Customers cannot yet
 * (`add_brand`, `set_up_brand_voice` and `archive_brand` are staff-only in `tool-access.ts`), so until
 * launch a customer still gets one, or they could not save a voice or make an ad at all.
 *
 * At launch, set this to true in the same release that opens those three tools to customers (Andre,
 * 16 Nov). From then on nobody gets a new personal workspace.
 */
export const BRANDS_OPEN_TO_CUSTOMERS = false

/** Why a personal workspace was not made: the person creates a brand instead. */
export const BRAND_NEEDED = 'brand_needed'

export const BRAND_NEEDED_TEXT =
  'Your own brand is no longer used. Create a brand with add_brand, set its voice with set_up_brand_voice, then pass its workspaceId to make_ad. Nothing was changed.'

/** The same, on the website (the brand-kit and voice-link routes), which has no chat tools. */
export const BRAND_NEEDED_WEB_TEXT =
  'Your own brand is no longer used. Save this to a brand instead: create one in Claude or ChatGPT, then open it from Brands. Nothing was saved.'

/** Whether a new personal workspace may still be made for this person. */
export function mayCreatePersonalWorkspace(isStaff: boolean): boolean {
  return !isStaff && !BRANDS_OPEN_TO_CUSTOMERS
}

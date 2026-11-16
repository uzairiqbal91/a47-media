/**
 * ENG-2111 / ENG-2119 — the switch for the customer launch of brand workspaces (ENG-2096).
 *
 * Personal workspaces are retired: a person's work belongs to a brand they create with `add_brand`.
 * Staff can create brands today, so the personal brand is already retired for staff. Customers cannot
 * until launch (`add_brand`, `set_up_brand_voice` and `archive_brand` stay staff-only for them), so until
 * then a customer keeps their personal workspace and own brand, or they could not make anything at all.
 *
 * The switch is set per site with `BRANDS_OPEN_TO_CUSTOMERS=true` (Andre, 16 Nov): on for staging, so the
 * whole customer flow can be tested there; off on production until launch day. Turning it on opens the
 * three brand tools to customers and retires their personal brand in the same moment.
 */
export function brandsOpenToCustomers(): boolean {
  return process.env.BRANDS_OPEN_TO_CUSTOMERS === 'true'
}

/** The tools that open to customers with the switch. Staff-only while it is off. */
export const BRAND_TOOLS = ['add_brand', 'set_up_brand_voice', 'archive_brand'] as const

/** Whether this person's own (personal) brand is retired: staff always, customers once the switch is on. */
export function personalBrandRetired(isStaff: boolean): boolean {
  return isStaff || brandsOpenToCustomers()
}

/** Why a personal workspace was not made: the person creates a brand instead. */
export const BRAND_NEEDED = 'brand_needed'

export const BRAND_NEEDED_TEXT =
  'Your own brand is no longer used. Create a brand with add_brand, set its voice with set_up_brand_voice, then pass its workspaceId to make_ad. Nothing was changed.'

/** The same, on the website (the brand-kit and voice-link routes), which has no chat tools. */
export const BRAND_NEEDED_WEB_TEXT =
  'Your own brand is no longer used. Save this to a brand instead: create one in Claude or ChatGPT, then open it from Brands. Nothing was saved.'

/** Whether a new personal workspace may still be made for this person. */
export function mayCreatePersonalWorkspace(isStaff: boolean): boolean {
  return !personalBrandRetired(isStaff)
}

/**
 * ENG-2105 — `add_brand`: create a brand workspace from chat.
 *
 * The workspace belongs to the caller and is created on the server only (the `create_brand_workspace`
 * function, service role). Access to it is the usual owner arm of `created_by = actor OR is_staff(actor)`.
 * It starts locked until its voice is set up and approved (ENG-2106), so nothing can be made in it yet.
 *
 * Staff say whether it is an A47 client or a test brand (`is_test`). Either way no billing account is set,
 * so A47 pays until one is picked, as for any workspace made in Mission Control. Staff are its account
 * manager, so its Master Lens can be promoted. Staff have no brand limit.
 *
 * Customers are refused until the launch switch is on (`brandsOpenToCustomers`, ENG-2119). The database
 * function caps a customer at {@link BRAND_LIMIT}.
 * A review-only (external) account cannot create one, unless `GUEST_OWN_ACCOUNT_ENABLED` is on (ENG-2365): it is
 * then a customer here, with the same switch and limit, and the brand is its own. Access is by the new id and its
 * owner, so a name or website like a reviewed client's gives nothing.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import { generateSlug } from '@/lib/workspace/workspace-types'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'
import { checkGuestWorkspace, guestOwnAccountEnabled } from '@/lib/workspace/guest-own-account'

export const BRAND_LIMIT = 5
export const BRAND_NAME_MAX = 80

export type AddBrandInput = {
  name: string
  website?: string
  /** Staff only: an A47 client, or a test brand. */
  kind?: 'client' | 'test'
}

export type AddBrandOutcome =
  | { ok: true; text: string; workspaceId: string }
  | { ok: false; text: string; isError: boolean }

export const ASK_CLIENT_OR_TEST =
  'Is this an A47 client or a test brand? Call add_brand again with kind client or kind test. Nothing was created.'
export const CUSTOMER_ADD_NOT_YET =
  'Adding a brand from chat is not open to customers yet. Nothing was created.'
export const REVIEW_ONLY_CANNOT_ADD = 'This account is review-only, so it cannot add a brand. Nothing was created.'
export const BRAND_LIMIT_TEXT =
  `This account already has ${BRAND_LIMIT} brands, the most it can have. Archiving one with archive_brand frees a slot. Nothing was created.`
const TRY_AGAIN = 'The brand could not be created just now. Try again. Nothing was created.'

/** A website the person typed, as an http(s) URL, or null when it is not one. */
export function normalizeWebsite(raw: string | undefined): string | null | 'invalid' {
  const value = raw?.trim()
  if (!value) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'invalid'
    if (!url.hostname.includes('.') || url.username || url.password) return 'invalid'
    return url.toString()
  } catch {
    return 'invalid'
  }
}

function lockedText(name: string, id: string, origin: string, kind: 'client' | 'test' | 'customer'): string {
  const who = kind === 'test' ? ' It is a test brand, so A47 pays for it.' : kind === 'client' ? ' It is an A47 client brand. A47 pays until a client account is picked for it.' : ''
  return [
    `Created the brand ${name}.${who}`,
    'Its voice is not set up yet, so it cannot make anything until its voice is set up and approved.',
    `id: ${id}`,
    `Open: ${origin.replace(/\/$/, '')}/w/${id}`,
  ].join('\n')
}

/** PostgREST / Postgres "no such function": the migration has not reached this database yet. */
function isMissingFunction(error: { code?: string; message?: string }): boolean {
  return error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')
}

async function guestMayClaimPersonal(service: SupabaseClient, publisherId: string): Promise<boolean | 'unknown'> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('id')
    .eq('created_by', publisherId)
    .eq('is_personal', true)
    .is('archived_at', null)
  if (error) return 'unknown'
  for (const row of (data ?? []) as Array<{ id: string }>) {
    const check = await checkGuestWorkspace(service, publisherId, row.id)
    if (check !== 'clear') return check === 'unknown' ? 'unknown' : false
  }
  return true
}

export async function addBrand(
  service: SupabaseClient,
  publisherId: string,
  input: AddBrandInput,
  origin: string,
  options: { customersCanAdd?: boolean } = {},
): Promise<AddBrandOutcome> {
  const name = input.name.trim().replace(/\s+/g, ' ')
  if (!name || name.length > BRAND_NAME_MAX) {
    return { ok: false, text: `Give the brand a name of 1 to ${BRAND_NAME_MAX} characters. Nothing was created.`, isError: false }
  }
  const website = normalizeWebsite(input.website)
  if (website === 'invalid') {
    return { ok: false, text: 'That website is not a link I can use. Give a link such as kettleandco.com, or leave it out. Nothing was created.', isError: false }
  }

  const capabilities = await getMcCapabilities(service, publisherId)
  if (capabilities.kind === 'unknown') return { ok: false, text: TRY_AGAIN, isError: true }
  const guest = capabilities.kind === 'external'
  if (guest && !guestOwnAccountEnabled()) return { ok: false, text: REVIEW_ONLY_CANNOT_ADD, isError: false }
  const staff = capabilities.kind === 'staff'
  if (!staff && !(options.customersCanAdd ?? brandsOpenToCustomers())) {
    return { ok: false, text: CUSTOMER_ADD_NOT_YET, isError: false }
  }
  if (staff && !input.kind) return { ok: false, text: ASK_CLIENT_OR_TEST, isError: false }

  const args = {
    p_owner: publisherId,
    p_name: name,
    p_slug_base: generateSlug(name) || 'brand',
    p_website: website,
    p_is_test: staff && input.kind === 'test',
    p_limit: staff ? null : BRAND_LIMIT,
  }
  // ENG-2119: a customer here has the launch switch on. A personal workspace left from before becomes their
  // brand, with its saved colours, logo and voice. Never for staff: their personal workspaces were converted
  // (ENG-2111), and a staff client brand must never take a staffer's own look. If the claim function is not
  // deployed yet, a new brand is made as before.
  // ENG-2365: a guest's personal workspace that they were also invited to review is not theirs to convert.
  const mayClaim = guest ? await guestMayClaimPersonal(service, publisherId) : !staff
  if (mayClaim === 'unknown') return { ok: false, text: TRY_AGAIN, isError: true }
  const claimed = !mayClaim ? null : await service.rpc('claim_personal_workspace_as_brand', args)
  const claimMissing = Boolean(claimed?.error && isMissingFunction(claimed.error))
  if (claimMissing) console.error('[mcp/add-brand] claim_personal_workspace_as_brand is not deployed; making a new brand')
  const fromPersonal = Boolean(claimed && !claimed.error && typeof claimed.data === 'string')
  const { data, error } = claimed && !claimMissing && (claimed.error || fromPersonal)
    ? claimed
    : await service.rpc('create_brand_workspace', args)
  if (error) {
    const message = error.message ?? ''
    if (message.includes('brand_limit')) return { ok: false, text: BRAND_LIMIT_TEXT, isError: false }
    if (message.includes('brand_exists')) {
      return { ok: false, text: `This account already has a brand called ${name}. Nothing was created.`, isError: false }
    }
    console.error('[mcp/add-brand] create failed', { publisherId, message })
    return { ok: false, text: TRY_AGAIN, isError: true }
  }
  if (typeof data !== 'string') {
    console.error('[mcp/add-brand] create returned no id', { publisherId })
    return { ok: false, text: TRY_AGAIN, isError: true }
  }
  const text = lockedText(name, data, origin, staff ? (input.kind ?? 'client') : 'customer')
  return {
    ok: true,
    workspaceId: data,
    text: fromPersonal
      ? text.replace(`Created the brand ${name}.`, `Created the brand ${name} from this account's saved brand: its colours, logo and saved voice came with it.`)
      : text,
  }
}

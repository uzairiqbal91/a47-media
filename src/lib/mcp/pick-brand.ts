/**
 * ENG-2119 — which brand a chat tool uses when the person names none.
 *
 * Once a person's own (personal) brand is retired (staff now, customers when the launch switch is on,
 * `personalBrandRetired`):
 *   - one brand: use it, and the tool names it in its reply or quote (Andre, 16 Nov);
 *   - several: ask which one, listing them;
 *   - none, and a personal workspace still exists: offer `add_brand`. A customer who still has a
 *     personal workspace from before the launch is told their saved look and voice move into the brand
 *     they add (Andre, 16 Nov: "turn into a brand on next use"). Staff with a personal workspace and no
 *     brand get that same message.
 *   - none, and no personal workspace: a customer is offered `add_brand`. Staff keep their own brand
 *     (ads filed under the person, A47-paid), as before ENG-2119. Customers are unchanged.
 * Asking quotes and charges nothing. Before the switch a customer keeps their own brand, exactly as before.
 *
 * "Their brands" are `listOwnBrands`. For staff (ENG-2131) that is every non-personal workspace they own,
 * made in chat or in Mission Control, so a staff member who owns several is asked which one. A customer
 * gets only the brands they can open (`openableOnly`), never a Mission Control workspace they created.
 * Staff name someone else's workspace with workspaceId.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { listOwnBrands, ownBrandLine, truncatedBrandsLine, type OwnBrand, type OwnBrandList } from '@/lib/workspace/own-brands'
import { personalBrandRetired } from '@/lib/workspace/brand-launch'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'
import { readStaffActor } from '@/lib/workspace/resolve-workspace-actor'

export type BrandPick =
  /** The person's own brand is still in use (a customer before the launch, or staff with no brand and no personal workspace). */
  | { kind: 'own' }
  | { kind: 'brand'; workspaceId: string; name: string }
  /** Ask the person; nothing was quoted or charged. `several`: they have more than one brand (ENG-2136). */
  | { kind: 'ask'; text: string; several?: true }
  | { kind: 'unread'; text: string }

export type PickBrandDeps = {
  isStaff?: typeof readStaffActor
  listBrands?: typeof listOwnBrands
  findPersonal?: typeof findPersonalWorkspaceId
}

const NOTHING = 'Nothing was quoted or charged.'
export const PICK_RETRY = `Your brands could not be read just now. Try again. ${NOTHING}`

export const NO_BRAND_TEXT =
  `This account has no brand yet. Ask "Which brand is this for? What's its website?", then call add_brand with its name and website. ${NOTHING}`

export const FIRST_BRAND_FROM_PERSONAL_TEXT =
  `Ask "Which brand is this for? What's its website?", then call add_brand with its name and website. Your saved colours, logo and voice move into that brand. ${NOTHING}`

export function whichBrandText(list: OwnBrandList): string {
  const cut = truncatedBrandsLine(list)
  return [
    'Which brand is this for? Ask, then call again with its workspaceId:',
    ...list.brands.map(ownBrandLine),
    ...(cut ? [cut] : []),
    `For a new brand, call add_brand. ${NOTHING}`,
  ].join('\n')
}

export async function pickBrandWhenNoneNamed(
  service: SupabaseClient,
  publisherId: string,
  deps: PickBrandDeps = {},
): Promise<BrandPick> {
  // ENG-2206: a staff check that could not run is asked again, never read as "a customer" (whose own brand
  // would then be picked for a staff member's work).
  const staff = await (deps.isStaff ?? readStaffActor)(service, publisherId)
  if (staff === null) return { kind: 'unread', text: PICK_RETRY }
  if (!personalBrandRetired(staff)) return { kind: 'own' }

  let list: OwnBrandList
  try {
    list = await (deps.listBrands ?? listOwnBrands)(service, publisherId, { openableOnly: !staff })
  } catch (error) {
    console.error('[mcp/pick-brand] brand list failed', error instanceof Error ? error.message : 'unknown')
    return { kind: 'unread', text: PICK_RETRY }
  }
  const only: OwnBrand | undefined = list.total === 1 ? list.brands[0] : undefined
  if (only) return { kind: 'brand', workspaceId: only.id, name: only.name }
  if (list.total > 1) return { kind: 'ask', text: whichBrandText(list), several: true }

  const personal = await (deps.findPersonal ?? findPersonalWorkspaceId)(service, publisherId)
  // Staff with no brand and no personal workspace keep their own brand (ads filed under the person,
  // A47-paid), as before ENG-2119. Customers are unchanged.
  if (staff && !personal) return { kind: 'own' }
  return { kind: 'ask', text: personal ? FIRST_BRAND_FROM_PERSONAL_TEXT : NO_BRAND_TEXT }
}

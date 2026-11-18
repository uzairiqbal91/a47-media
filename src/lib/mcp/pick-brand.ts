/**
 * ENG-2119 — which brand a chat tool uses when the person names none.
 *
 * Once a person's own (personal) brand is retired (staff now, customers when the launch switch is on,
 * `personalBrandRetired`), a tool never falls back to an empty own brand with default colours and no voice:
 *   - one brand: use it, and the tool names it in its reply or quote (Andre, 16 Nov);
 *   - several: ask which one, listing them;
 *   - none: offer `add_brand`. A customer who still has a personal workspace from before the launch is
 *     told their saved look and voice move into the brand they add (Andre, 16 Nov: "turn into a brand on
 *     next use").
 * Asking quotes and charges nothing. Before the switch a customer keeps their own brand, exactly as before.
 *
 * "Their brands" are `listOwnBrands`: their own non-personal workspaces, made in chat or (ENG-2131) in
 * Mission Control, the same set add_brand checks names against. A staff member who owns several Mission
 * Control workspaces is therefore asked which one. Staff name someone else's workspace with workspaceId.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { listOwnBrands, ownBrandLine, type OwnBrand } from '@/lib/workspace/own-brands'
import { personalBrandRetired } from '@/lib/workspace/brand-launch'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'
import { isStaffActor } from '@/lib/workspace/resolve-workspace-actor'

export type BrandPick =
  /** The person's own brand is still in use (a customer before the launch). */
  | { kind: 'own' }
  | { kind: 'brand'; workspaceId: string; name: string }
  /** Ask the person; nothing was quoted or charged. */
  | { kind: 'ask'; text: string }
  | { kind: 'unread'; text: string }

export type PickBrandDeps = {
  isStaff?: typeof isStaffActor
  listBrands?: typeof listOwnBrands
  findPersonal?: typeof findPersonalWorkspaceId
}

const NOTHING = 'Nothing was quoted or charged.'
export const PICK_RETRY = `Your brands could not be read just now. Try again. ${NOTHING}`

export const NO_BRAND_TEXT =
  `This account has no brand yet. Ask "Which brand is this for? What's its website?", then call add_brand with its name and website. ${NOTHING}`

export const FIRST_BRAND_FROM_PERSONAL_TEXT =
  `Ask "Which brand is this for? What's its website?", then call add_brand with its name and website. Your saved colours, logo and voice move into that brand. ${NOTHING}`

export function whichBrandText(brands: OwnBrand[]): string {
  return [
    'Which brand is this for? Ask, then call again with its workspaceId:',
    ...brands.map(ownBrandLine),
    `For a new brand, call add_brand. ${NOTHING}`,
  ].join('\n')
}

export async function pickBrandWhenNoneNamed(
  service: SupabaseClient,
  publisherId: string,
  deps: PickBrandDeps = {},
): Promise<BrandPick> {
  const staff = await (deps.isStaff ?? isStaffActor)(service, publisherId)
  if (!personalBrandRetired(staff)) return { kind: 'own' }

  let brands: OwnBrand[]
  try {
    brands = await (deps.listBrands ?? listOwnBrands)(service, publisherId)
  } catch (error) {
    console.error('[mcp/pick-brand] brand list failed', error instanceof Error ? error.message : 'unknown')
    return { kind: 'unread', text: PICK_RETRY }
  }
  const only = brands.length === 1 ? brands[0] : undefined
  if (only) return { kind: 'brand', workspaceId: only.id, name: only.name }
  if (brands.length > 1) return { kind: 'ask', text: whichBrandText(brands) }

  const personal = await (deps.findPersonal ?? findPersonalWorkspaceId)(service, publisherId)
  return { kind: 'ask', text: personal ? FIRST_BRAND_FROM_PERSONAL_TEXT : NO_BRAND_TEXT }
}

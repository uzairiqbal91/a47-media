/**
 * Who may post a brand ad to the brand's own Instagram.
 * The customer route keeps the old refusal. Staff MCP may post a staff-made workspace.
 */

export type BrandAdPosterBlock = { status: number; error: string }

const OWNER_ONLY = 'Only the brand owner can post its ads.'
const STAFF_WORKSPACE = 'Ads for this workspace are posted from Mission Control.'
const STAFF_CHECK = 'Could not check this brand. Try again.'

export function brandAdPosterBlock(input: {
  via: string
  isPersonal: boolean
  origin: string | null
  creatorIsStaff: boolean
  staffLookupFailed: boolean
  /** Staff MCP only. The customer route leaves this false. */
  allowStaffCreated: boolean
}): BrandAdPosterBlock | null {
  if (input.via !== 'owner' && input.via !== 'staff') return { status: 403, error: OWNER_ONLY }
  if (input.isPersonal) return { status: 403, error: OWNER_ONLY }
  const chat = input.origin === 'chat'
  if (!chat && !input.allowStaffCreated) return { status: 403, error: OWNER_ONLY }
  if (input.staffLookupFailed) return { status: 503, error: STAFF_CHECK }
  if (input.creatorIsStaff && !input.allowStaffCreated) return { status: 403, error: STAFF_WORKSPACE }
  if (!chat && !input.creatorIsStaff) return { status: 403, error: OWNER_ONLY }
  return null
}

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { getRequestAuth } from '@/lib/auth/request-auth'
import { MISSION_CONTROL_HREF } from '@/lib/dashboard/nav-items'
import { createServiceClient } from '@/lib/supabase/server'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'
import { ownBrandOpensFor } from '@/lib/workspace/client-view'
import { checkGuestWorkspace, guestOwnAccountEnabled } from '@/lib/workspace/guest-own-account'
import { getMcCapabilities, type McCapabilities } from '@/lib/workspace/mc-capabilities'
import { listOwnBrands, type OwnBrand } from '@/lib/workspace/own-brands'

export const dynamic = 'force-dynamic'

/** Where a person connects A47 to ChatGPT or Claude (Settings → API & MCP), and the page that explains it. */
const CONNECT_HREF = '/dashboard/settings?tab=api'
const MCP_HREF = '/mcp'

/**
 * ENG-2108 — `/dashboard/brands`: the brands this customer made in chat (ENG-2131: the ones they can open,
 * `canOpenOwnBrand`; a Mission Control workspace they created does not open as theirs). Each opens that
 * brand's client view (posts to approve, calendar, channels, brand guide). Only the signed-in person's own
 * brands are read, so nobody sees another customer's brand. Making things stays in chat.
 *
 * ENG-2142: every non-staff person reaches this page from the sidebar, brands or not. With none, it says
 * how to create the first one in ChatGPT or Claude (brands are only created in AI chat; there is no
 * button). Invited (review-only) clients come here too (Andre, 18 Nov), but `add_brand` refuses them, so
 * their empty state says so and points to Mission Control instead of promising a brand. Staff still go
 * to Mission Control.
 *
 * ENG-2365: with the guest switch on, an invited client may also have their own brands: those link (the client view
 * opens them), and one they also review, or another account pays for, stays plain text. Off, the page is unchanged.
 *
 * A brand is a link only when the client view would open it for this viewer (`ownBrandOpensFor`, the
 * view's own rule): an invited client who also made brands in chat sees them as plain text, since the
 * view opens own brands only for a regular account.
 */
export default async function BrandsPage() {
  const { user } = await getRequestAuth()
  if (!user) redirect('/auth/login')

  const service = await createServiceClient()
  const capabilities = await getMcCapabilities(service, user.id, user)
  if (capabilities.kind === 'unknown') throw new Error('Unable to verify access')
  if (capabilities.kind === 'staff') redirect(MISSION_CONTROL_HREF)
  const reviewOnly = capabilities.kind === 'external'

  // ENG-2131: only brands this person can open (made in chat), the client view's own rule.
  const { brands } = await listOwnBrands(service, user.id, { openableOnly: true })

  if (reviewOnly && guestOwnAccountEnabled()) {
    const own: OwnBrand[] = []
    const notOwn: OwnBrand[] = []
    for (const brand of brands) {
      const check = await checkGuestWorkspace(service, user.id, brand.id)
      if (check === 'unknown') throw new Error('Unable to verify access')
      if (check === 'clear') own.push(brand)
      else notOwn.push(brand)
    }
    return <GuestBrands own={own} notOwn={notOwn} />
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
      <div className="space-y-1">
        <h1 className="type-heading-sm text-foreground">Your brands</h1>
        <p className="text-sm text-muted-foreground">
          {reviewOnly
            ? 'Your account is review-only. You review and approve your brands\u2019 posts in Mission Control.'
            : 'Make posts and ads for a brand by asking A47 in ChatGPT or Claude. Open a brand here to review its posts and connect its social accounts.'}
        </p>
      </div>

      {reviewOnly ? (
        <>
          <ReviewOnlyEmptyState />
          {brands.length > 0 && <PlainBrandList brands={brands} />}
        </>
      ) : brands.length > 0 ? (
        <BrandLinks brands={brands} capabilities={capabilities} />
      ) : (
        <FirstBrandPrompt open={brandsOpenToCustomers()} />
      )}
    </div>
  )
}

/** ENG-2365: an invited client who may also have brands of their own. */
function GuestBrands({ own, notOwn }: { own: OwnBrand[]; notOwn: OwnBrand[] }) {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
      <div className="space-y-1">
        <h1 className="type-heading-sm text-foreground">Your brands</h1>
        <p className="text-sm text-muted-foreground">
          Make posts and ads for a brand of your own by asking A47 in ChatGPT or Claude. The brands you were invited to are review-only.
        </p>
      </div>
      {own.length > 0 ? (
        <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card">
          {own.map((brand) => <li key={brand.id}><BrandLink brand={brand} /></li>)}
        </ul>
      ) : (
        <FirstBrandPrompt open={brandsOpenToCustomers()} />
      )}
      <section aria-labelledby="reviewed-brands" className="space-y-2 rounded-card border border-border bg-card p-4">
        <h2 id="reviewed-brands" className="font-semibold text-foreground">The brands you review are in Mission Control</h2>
        <p className="text-sm text-muted-foreground">
          There you can only view, approve and reject. Open{' '}
          <Link href={MISSION_CONTROL_HREF} className={LINK_CLASS}>Mission Control</Link>.
        </p>
      </section>
      {notOwn.length > 0 && (
        <PlainBrandList brands={notOwn} note="You review these, or another account pays for them, so they cannot be changed here." />
      )}
    </div>
  )
}

function brandStatus(brand: OwnBrand): string {
  return brand.live ? 'Live' : 'Set up its voice in chat to start'
}

/** Brands this viewer can open: each a link to its client view. */
function BrandLinks({ brands, capabilities }: { brands: OwnBrand[]; capabilities: Pick<McCapabilities, 'kind'> }) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card">
      {brands.map((brand) => (
        <li key={brand.id}>
          {ownBrandOpensFor(capabilities, { origin: brand.origin, is_personal: false }) ? (
            <BrandLink brand={brand} />
          ) : (
            <div className="flex items-center gap-3 px-4 py-3"><BrandLine brand={brand} /></div>
          )}
        </li>
      ))}
    </ul>
  )
}

function BrandLink({ brand }: { brand: OwnBrand }) {
  return (
    <Link
      href={brand.href}
      className="flex items-center gap-3 px-4 py-3 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <BrandLine brand={brand} />
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}

function BrandLine({ brand }: { brand: OwnBrand }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-semibold text-foreground">{brand.name}</span>
      <span className="block text-sm text-muted-foreground">{brandStatus(brand)}</span>
    </span>
  )
}

/** An invited client's own chat brands: named, never linked (the client view does not open them for this account). */
function PlainBrandList({ brands, note = 'Open these from a regular A47 account.' }: { brands: OwnBrand[]; note?: string }) {
  return (
    <section aria-labelledby="own-brands" className="space-y-2">
      <h2 id="own-brands" className="font-semibold text-foreground">Brands you made in chat</h2>
      <p className="text-sm text-muted-foreground">{note}</p>
      <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card">
        {brands.map((brand) => (
          <li key={brand.id} className="flex items-center gap-3 px-4 py-3"><BrandLine brand={brand} /></li>
        ))}
      </ul>
    </section>
  )
}

const LINK_CLASS = 'font-medium text-foreground underline underline-offset-4 hover:text-primary'

/** No brands yet: how to make the first one. Brands are only created in AI chat. */
function FirstBrandPrompt({ open }: { open: boolean }) {
  return (
    <section aria-labelledby="first-brand" className="space-y-4 rounded-card border border-border bg-card p-4">
      <div className="space-y-1">
        <h2 id="first-brand" className="font-semibold text-foreground">Create your first brand in ChatGPT or Claude</h2>
        <p className="text-sm text-muted-foreground">
          {open
            ? 'Brands are made by asking A47 in your AI chat. There is no button here.'
            : 'Brands are made by asking A47 in your AI chat. Adding brands there opens to every account soon; until then, connect A47 and it will tell you when you can.'}
        </p>
      </div>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-foreground">
        <li>
          Connect A47 to ChatGPT or Claude in{' '}
          <Link href={CONNECT_HREF} className={LINK_CLASS}>Settings, API &amp; MCP</Link>.{' '}
          <Link href={MCP_HREF} className={LINK_CLASS}>How it works</Link>
        </li>
        <li>
          In the chat, ask: &ldquo;Add my brand from my website&rdquo; and give its address, for example
          &ldquo;Add my brand from kettleandco.com&rdquo;.
        </li>
        <li>Your brand appears here. Answer three short questions in the chat to set its voice. If you did not give a website, also say which page the Reels should use. Then ask for posts and ads.</li>
      </ol>
    </section>
  )
}

/** An invited (review-only) client cannot add brands; the brands they review are in Mission Control. */
function ReviewOnlyEmptyState() {
  return (
    <section aria-labelledby="no-brands" className="space-y-2 rounded-card border border-border bg-card p-4">
      <h2 id="no-brands" className="font-semibold text-foreground">The brands you review are in Mission Control</h2>
      <p className="text-sm text-muted-foreground">
        Your account is review-only, so it cannot create brands. The brands you review are in{' '}
        <Link href={MISSION_CONTROL_HREF} className={LINK_CLASS}>Mission Control</Link>.
      </p>
    </section>
  )
}

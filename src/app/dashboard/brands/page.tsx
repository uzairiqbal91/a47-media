import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { getRequestAuth } from '@/lib/auth/request-auth'
import { createServiceClient } from '@/lib/supabase/server'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import { listOwnBrands } from '@/lib/workspace/own-brands'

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
 */
export default async function BrandsPage() {
  const { user } = await getRequestAuth()
  if (!user) redirect('/auth/login')

  const service = await createServiceClient()
  const capabilities = await getMcCapabilities(service, user.id, user)
  if (capabilities.kind === 'unknown') throw new Error('Unable to verify access')
  if (capabilities.kind === 'staff') redirect('/mission-control')
  const reviewOnly = capabilities.kind === 'external'

  // ENG-2131: only brands this person can open (made in chat), the client view's own rule.
  const { brands } = await listOwnBrands(service, user.id, { openableOnly: true })

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
      <div className="space-y-1">
        <h1 className="type-heading-sm text-foreground">Your brands</h1>
        <p className="text-sm text-muted-foreground">
          Make posts and ads for a brand by asking A47 in ChatGPT or Claude. Open a brand here to review its posts
          and connect its social accounts.
        </p>
      </div>

      {brands.length > 0 ? (
        <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card">
          {brands.map((brand) => (
            <li key={brand.id}>
              <Link
                href={brand.href}
                className="flex items-center gap-3 px-4 py-3 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-foreground">{brand.name}</span>
                  <span className="block text-sm text-muted-foreground">
                    {brand.live ? 'Live' : 'Set up its voice in chat to start'}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      ) : reviewOnly ? (
        <ReviewOnlyEmptyState />
      ) : (
        <FirstBrandPrompt open={brandsOpenToCustomers()} />
      )}
    </div>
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
        <li>Your brand appears here. Answer three short questions in the chat to set its voice, then ask for posts and ads.</li>
      </ol>
    </section>
  )
}

/** An invited (review-only) client cannot add brands; the brands they review are in Mission Control. */
function ReviewOnlyEmptyState() {
  return (
    <section aria-labelledby="no-brands" className="space-y-2 rounded-card border border-border bg-card p-4">
      <h2 id="no-brands" className="font-semibold text-foreground">No brands of your own</h2>
      <p className="text-sm text-muted-foreground">
        Your account is review-only, so it cannot create brands. The brands you review are in{' '}
        <Link href="/mission-control" className={LINK_CLASS}>Mission Control</Link>.
      </p>
    </section>
  )
}

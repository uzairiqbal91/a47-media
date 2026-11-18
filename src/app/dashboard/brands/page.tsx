import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { getRequestAuth } from '@/lib/auth/request-auth'
import { createServiceClient } from '@/lib/supabase/server'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import { listOwnBrands } from '@/lib/workspace/own-brands'

export const dynamic = 'force-dynamic'

/**
 * ENG-2108 — `/dashboard/brands`: the brands this customer made in chat (ENG-2131: the ones they can open,
 * `canOpenOwnBrand`; a Mission Control workspace they created does not open as theirs). Each opens that brand's client
 * view (posts to approve, calendar, channels, brand guide). Only the signed-in person's own brands are
 * read, so nobody sees another customer's brand. Making things stays in chat.
 */
export default async function BrandsPage() {
  const { user } = await getRequestAuth()
  if (!user) redirect('/auth/login')

  const service = await createServiceClient()
  // Staff and invited clients work in Mission Control; this page is a customer's own brands.
  const capabilities = await getMcCapabilities(service, user.id, user)
  if (capabilities.kind === 'unknown') throw new Error('Unable to verify access')
  if (capabilities.kind !== 'none') redirect('/mission-control')

  // ENG-2131: only brands this customer can open (made in chat), the client view's own rule.
  const { brands } = await listOwnBrands(service, user.id, { openableOnly: true })

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
      <div className="space-y-1">
        <h1 className="type-heading-sm text-foreground">Your brands</h1>
        <p className="text-sm text-muted-foreground">
          Make posts and ads for a brand by asking A47 in Claude or ChatGPT. Open a brand here to review its posts and
          connect its social accounts.
        </p>
      </div>

      {brands.length === 0 ? (
        <p className="rounded-card border border-border bg-card p-4 text-sm text-muted-foreground">
          You have no brands yet. In Claude or ChatGPT, ask A47 to add a brand.
        </p>
      ) : (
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
      )}
    </div>
  )
}

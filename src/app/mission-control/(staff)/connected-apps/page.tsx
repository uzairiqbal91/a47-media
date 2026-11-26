import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { requireStaff } from '@/app/mission-control/(staff)/ads/require-staff'
import { StaffConnectedAppsLookup } from '@/components/mission-control/StaffConnectedAppsLookup'

/**
 * `/mission-control/connected-apps` — ENG-2103, staff only: look up a person by email and disconnect
 * an MCP app (Claude, ChatGPT, Cursor…) from their account, e.g. after a lost laptop. Staff-gated like
 * `/mission-control/costs`: the `is_staff` RPC, failing closed to `/dashboard`. The API routes behind
 * it check staff again on every call.
 */
export const dynamic = 'force-dynamic'

export default async function MissionControlConnectedAppsPage() {
  await requireStaff('mission-control/connected-apps')

  return (
    <div className="p-6 lg:p-8">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="space-y-3">
          <Link
            href="/mission-control"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Mission Control
          </Link>
          <div>
            <h1 className="type-heading-sm lg:type-heading-md text-foreground">Connected apps</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Find a person by email to see the apps signed in to their A47 account, the same list they see in
              Settings › API &amp; MCP. Disconnect an app if they lost a device or can&apos;t sign in to do it themselves.
            </p>
          </div>
        </div>
        <StaffConnectedAppsLookup />
      </div>
    </div>
  )
}

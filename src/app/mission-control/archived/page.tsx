import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listArchivedWorkspaces } from '@/lib/clients/archive-workspace'
import { ArchivedClientsTable } from '@/components/clients/ArchivedClientsTable'

/**
 * `/mission-control/archived` — staff-only list of soft-deleted client workspaces, with an
 * unarchive action that restores them to the roster. It lives INSIDE the Mission Control segment
 * so it inherits the MC chrome (sidebar + header): this is the clean home for the archived list
 * and the destination of the roster's "View archived" button, after the surface moved off the
 * retired `/dashboard/clients/*` tree (O6).
 *
 * The staff gate uses the `is_staff` RPC (same as `/mission-control/page.tsx`), NOT a direct
 * `publishers` table read — for parity with the pattern proven across Mission Control. The RPC
 * body is `COALESCE(is_staff, false)`, so a missing publishers row resolves to `false` cleanly
 * rather than a `.select('is_staff').single()` PGRST116 throw, and any RPC error leaves `isStaff`
 * null → the gate fails closed (redirect to /dashboard). A transient RPC failure is logged so a
 * staff member silently bounced off their own list leaves a signal.
 */
export default async function MissionControlArchivedPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', {
    uid: user.id,
  })
  if (staffError) {
    console.error('[mission-control/archived] is_staff RPC failed:', staffError)
  }
  if (isStaff !== true) {
    redirect('/dashboard')
  }

  const service = await createServiceClient()
  const archived = await listArchivedWorkspaces(service)

  return (
    <div className="p-6 lg:p-8">
      <div className="max-w-7xl mx-auto space-y-8">
        <div className="space-y-3">
          <Link
            href="/mission-control"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Mission Control
          </Link>
          <div>
            <h1 className="text-3xl lg:text-4xl font-display font-bold text-foreground">
              Archived clients
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              These clients are hidden from the main roster and their workspaces
              are inaccessible. Unarchive to restore.
            </p>
          </div>
        </div>

        <ArchivedClientsTable clients={archived} />
      </div>
    </div>
  )
}

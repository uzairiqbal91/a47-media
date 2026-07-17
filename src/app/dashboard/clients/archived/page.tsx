import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listArchivedWorkspaces } from '@/lib/clients/archive-workspace'
import { ArchivedClientsTable } from '@/components/clients/ArchivedClientsTable'

/**
 * `/dashboard/clients/archived` — staff-only list of soft-deleted client
 * workspaces, with an unarchive action that restores them to the roster.
 *
 * Same defence-in-depth gates as `/dashboard/clients`: auth → staff.
 *
 * This page OUTLIVED the O6 retirement of `/dashboard/clients` (its sibling index is now a
 * redirect). It is reached from Mission Control's "View archived" button, and unarchiving
 * restores a client to that roster — so the back-link points at Mission Control, not at the
 * retired index that would only bounce there anyway.
 */
export default async function ArchivedClientsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisher?.is_staff !== true) {
    redirect('/dashboard')
  }

  const service = await createServiceClient()
  const archived = await listArchivedWorkspaces(service)

  return (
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
            These clients are hidden from the main list and their workspaces
            are inaccessible. Unarchive to restore.
          </p>
        </div>
      </div>

      <ArchivedClientsTable clients={archived} />
    </div>
  )
}

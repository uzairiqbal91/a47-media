import { redirect } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listClientWorkspaces } from '@/lib/clients/client-crud'
import { ClientsIndexTable } from '@/components/clients/ClientsIndexTable'

/**
 * `/dashboard/clients` — staff-only CRM index for House Lens onboarding (U8).
 *
 * Defence in depth:
 *   1. `auth.getUser()` → no session → redirect to `/auth/login`
 *   2. `publishers.is_staff` row check → non-staff → redirect to `/dashboard`
 *   3. The Clients nav entry is also hidden in `NavSheetContent` for non-staff,
 *      but a paranoid hand-typed URL hits this gate.
 *
 * Once both gates pass we fetch via a service client; staff is already proven so
 * the lookup runs with elevated privileges (the data fetch is read-only and
 * scoped to non-archived rows by `listClientWorkspaces`).
 */
export default async function ClientsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  // Staff gate — reads `publishers.is_staff` (RLS allows self-read).
  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisher?.is_staff !== true) {
    redirect('/dashboard')
  }

  // Service client is fine here — staff was verified above. The list helper
  // applies its own `archived_at is null` filter and resolves AM / editor names.
  const service = await createServiceClient()
  const clients = await listClientWorkspaces(service)

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl lg:text-4xl font-display font-bold text-foreground">
            Clients
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Internal CRM for the House Lens pipeline. Overdue refreshes show first.
          </p>
        </div>
        {/*
          TODO(U9+): add "New client" CTA once the workspace creation flow is
          scoped. v1 leans on the existing `/w/[workspaceId]` setup path.
        */}
      </div>

      {/* Table or empty state */}
      <ClientsIndexTable clients={clients} />
    </div>
  )
}

import { redirect } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'
import { BrandKitForm } from '@/components/brand-kit/BrandKitForm'

export default async function BrandKitPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // #344 — the user's brand kit, workspace-first (their personal workspace) with a legacy
  // publisher-kit fallback while both populations coexist. Service-role read, authorized by the
  // resolveWorkspaceActor owner arm (the kit is their own personal workspace's).
  const service = await createServiceClient()
  const { kit: brandKit } = await resolvePersonalBrandKit(service, user.id)

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-foreground mb-2">Brand Kit</h1>
        <p className="text-muted-foreground">
          Manage your brand assets including colors, templates, guidelines, and AI avatar.
        </p>
      </div>

      <BrandKitForm initialData={brandKit as unknown as import('@/types/brand-kit').BrandKit | null} />
    </div>
  )
}

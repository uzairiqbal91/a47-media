import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { BrandKitForm } from '@/components/brand-kit/BrandKitForm'

export default async function BrandKitPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch existing brand kit
  const { data: brandKit } = await supabase
    .from('brand_kits')
    .select('*')
    .eq('publisher_id', user.id)
    .single()

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-2">Brand Kit</h1>
        <p className="text-muted-foreground">
          Manage your brand assets including colors, templates, guidelines, and AI avatar.
        </p>
      </div>

      <BrandKitForm initialData={brandKit} />
    </div>
  )
}

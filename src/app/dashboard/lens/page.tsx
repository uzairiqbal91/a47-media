import { createClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Dna, Plus, FileText } from 'lucide-react'
import { LensCardGrid } from '@/components/lens/LensCardGrid'
import { getCardSummary } from '@/lib/lens/types'

// Icon colors for lens cards
const ICON_COLORS = ['#FF3C51', '#1A7F7F', '#7B3FF2', '#FFD600', '#12122E', '#0D9B9E']

export default async function LensPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data: lenses } = await supabase
    .from('lenses')
    .select(`
      id,
      name,
      created_at,
      lens_versions!inner (
        id,
        version_number,
        is_current,
        is_definitive,
        json_payload,
        created_at
      )
    `)
    .eq('publisher_id', user?.id || '')
    .is('archived_at', null)
    .eq('lens_versions.is_current', true)
    .eq('lens_versions.is_definitive', true)
    .order('created_at', { ascending: false })

  const serializedLenses = (lenses || []).map(lens => ({
    id: lens.id,
    name: lens.name,
    isDefinitive: lens.lens_versions[0]?.is_definitive ?? false,
    cardSummary: getCardSummary(lens.lens_versions[0]?.json_payload),
  }))

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      {/* Header with CTAs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
          House Lens
        </h1>
        <div className="flex gap-3">
          <Link href="/dashboard/lens/create/qa">
            <Button className="bg-primary hover:bg-primary/85 shadow-lg shadow-primary/20 h-11 px-6 font-semibold">
              <Plus className="w-5 h-5 mr-2" strokeWidth={3} />
              Create Your Lens
            </Button>
          </Link>
          <Link href="/dashboard/lens/create/samples">
            <Button variant="outline" className="border-secondary/20 hover:bg-secondary hover:text-white h-11 px-5 font-semibold">
              <FileText className="w-4 h-4 mr-2" />
              Create from Samples
            </Button>
          </Link>
        </div>
      </div>

      {/* Navy Hero Card — onboarding only (zero lenses) */}
      {serializedLenses.length === 0 && (
        <div className="bg-secondary rounded-xl border border-white/5 shadow-xl p-6 lg:p-10 relative overflow-hidden">
          <Dna className="absolute -right-8 -bottom-8 h-48 w-48 text-white opacity-5" />
          <div className="flex items-start gap-6 relative z-10">
            <div className="bg-white/10 rounded-2xl border border-white/10 p-5 flex-shrink-0">
              <Dna className="h-10 w-10 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-white font-['Saira_Semi_Condensed',sans-serif] text-2xl font-bold mb-2">
                Your Brand DNA
              </h2>
              <p className="text-[#DDE0E3] text-sm leading-relaxed max-w-2xl">
                A House Lens captures your unique voice, editorial perspective, audience understanding,
                and content patterns. It guides the AI in transforming news articles into content that
                sounds authentically like you.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* My Lenses Section */}
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <div className="h-1 w-8 bg-primary rounded-full" />
          <h2 className="text-xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
            My Lenses
          </h2>
          {serializedLenses.length > 0 && (
            <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          )}
        </div>

        {serializedLenses.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-12 text-center">
            <div className="max-w-md mx-auto">
              <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6">
                <Dna className="w-10 h-10 text-primary" />
              </div>
              <h3 className="text-xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-3">
                Create Your First House Lens
              </h3>
              <p className="text-muted-foreground text-sm mb-8">
                Choose to create one through our guided Q&A wizard or by providing content samples.
              </p>
              <div className="flex gap-3 justify-center">
                <Link href="/dashboard/lens/create/qa">
                  <Button className="bg-primary hover:bg-primary/85 font-semibold">
                    Start Q&A Wizard
                  </Button>
                </Link>
                <Link href="/dashboard/lens/create/samples">
                  <Button variant="outline" className="font-semibold">
                    Upload Samples
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <LensCardGrid lenses={serializedLenses} iconColors={ICON_COLORS} />
        )}
      </div>
    </div>
  )
}

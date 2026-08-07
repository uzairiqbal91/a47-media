'use client'

import { useState, useEffect } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import type { OnboardingStatus } from '@/lib/workspace/workspace-types'
import { Separator } from '@/components/ui/separator'
import { Loader2, Mic, BookOpen, Eye } from 'lucide-react'
import { BrandSources } from '@/components/workspace/BrandSources'
import { WorkspaceBrandGuideline } from '@/components/workspace/WorkspaceBrandGuideline'
import { VideoConfigSection } from '@/components/workspace/brand/VideoConfigSection'
import { WatermarkSection } from '@/components/workspace/brand/WatermarkSection'
import { WorkspaceClonedVoices } from '@/components/workspace/brand/WorkspaceClonedVoices'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { LearningRulesSection } from '@/components/workspace/LearningRulesPanel'
import type { EditorialGuidelineVersion } from '@/types/database'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'

/**
 * Workspace Brand tab — the canonical "everything the agent knows" surface.
 *
 * Voice (House Lens) + the Editorial Guideline (the agent's rulebook — its section roster lives in
 * `editorial-guideline-schema.ts`, no count here to rot) + the Visual Identity learned from the
 * client's own channels + the source scraper.
 *
 * The old manual Brand-Kit editors (colors, freeform guidelines, avatar) were retired: brand
 * colours are derived from the scraped visual identity (which drives image generation), the
 * guideline supersedes the freeform text, and the AI-avatar default was dropped. Generation is
 * unaffected — `paletteDirective` reads `visual_identity.palette`, not the removed manual colors.
 */

interface BrandDoc {
  identity: {
    lensName: string | null
    lensMarkdown: string | null
    visualIdentity: VisualIdentity | null
  }
  onboardingStatus: OnboardingStatus
  currentGuidelineVersion: EditorialGuidelineVersion | null
  canApprove: boolean
  currentUserDisplayName: string
}

function IdentityFact({ label, value }: { label: string; value: string }) {
  if (!value?.trim()) return null
  return (
    <div className="space-y-0.5">
      <p className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="font-sans text-sm text-foreground">{value}</p>
    </div>
  )
}

export default function WorkspaceBrandPage() {
  const { workspace } = useWorkspace()
  const [brandDoc, setBrandDoc] = useState<BrandDoc | null>(null)
  const [docLoading, setDocLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    async function fetchBrandDoc() {
      try {
        const res = await fetch(`/api/w/${workspace.id}/brand-doc`)
        if (!res.ok) throw new Error('Failed to fetch brand doc')
        const data: BrandDoc = await res.json()
        if (!cancelled) setBrandDoc(data)
      } catch (err) {
        console.error('Error fetching brand doc:', err)
      } finally {
        if (!cancelled) setDocLoading(false)
      }
    }
    fetchBrandDoc()
    return () => { cancelled = true }
  }, [workspace.id])

  const identity = brandDoc?.identity
  const visualIdentity = identity?.visualIdentity ?? null
  const hasVisualIdentity =
    !!visualIdentity &&
    !!(
      visualIdentity.mood ||
      visualIdentity.typography ||
      visualIdentity.composition ||
      visualIdentity.photography_style ||
      visualIdentity.subjects?.length ||
      visualIdentity.palette?.length
    )

  return (
    <div className="flex-1 flex flex-col p-6 max-w-3xl space-y-8">
      <div>
        <h2 className="font-display text-lg font-semibold text-foreground">Brand</h2>
        <p className="font-sans text-sm text-muted-foreground mt-1">
          The canonical brand doc — everything the agent knows about this client, and the controls
          to verify and correct it.
        </p>
      </div>

      <Separator />

      {/* ─── Voice — the House Lens the agent writes in ─── */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Mic className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-display text-base font-semibold text-foreground">
            Voice{identity?.lensName ? ` — ${identity.lensName}` : ''}
          </h3>
        </div>
        {docLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : identity?.lensMarkdown ? (
          <div className="max-h-96 overflow-y-auto rounded-lg border border-border bg-card p-4">
            <GuideRenderer markdown={identity.lensMarkdown} />
          </div>
        ) : (
          <p className="font-sans text-sm text-muted-foreground">
            No voice lens built yet. Add writing samples during onboarding to generate one.
          </p>
        )}
      </section>

      <Separator />

      {/* ─── Editorial Guideline — the sectioned doc the agent reads ─── */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-display text-base font-semibold text-foreground">
            Editorial Guideline
          </h3>
        </div>
        <p className="font-sans text-sm text-muted-foreground">
          Every section carries a status marker. Correcting a field confirms it; approving the
          guideline is what the agent actually reads.
        </p>
        {docLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : brandDoc ? (
          <WorkspaceBrandGuideline
            workspaceId={workspace.id}
            currentGuidelineVersion={brandDoc.currentGuidelineVersion}
            canApprove={brandDoc.canApprove}
            currentUserDisplayName={brandDoc.currentUserDisplayName}
            onboardingStatus={brandDoc.onboardingStatus}
          />
        ) : (
          <p className="font-sans text-sm text-muted-foreground">
            Could not load the editorial guideline. Reload to try again.
          </p>
        )}
      </section>

      <Separator />

      <LearningRulesSection workspaceId={workspace.id} />

      {/* ─── Visual Identity — what we learned from the client's real channels ─── */}
      {hasVisualIdentity && visualIdentity && (
        <>
          <Separator />
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-muted-foreground" />
              <h3 className="font-display text-base font-semibold text-foreground">
                Visual Identity
              </h3>
            </div>
            <p className="font-sans text-sm text-muted-foreground">
              Extracted from the client&apos;s own channels — this is the brand colour + style source
              that steers generated imagery.
            </p>
            {visualIdentity.palette?.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {visualIdentity.palette.map((hex) => (
                  <div key={hex} className="flex items-center gap-1.5">
                    <span
                      className="h-6 w-6 rounded border border-border"
                      style={{ backgroundColor: hex }}
                    />
                    <span className="font-mono text-xs text-muted-foreground">{hex}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <IdentityFact label="Mood" value={visualIdentity.mood} />
              <IdentityFact label="Typography" value={visualIdentity.typography} />
              <IdentityFact label="Composition" value={visualIdentity.composition} />
              <IdentityFact label="Photography" value={visualIdentity.photography_style} />
              <IdentityFact
                label="Recurring subjects"
                value={(visualIdentity.subjects ?? []).join(', ')}
              />
            </div>
          </section>
        </>
      )}

      <Separator />

      {/* ─── Video — the agent's native-video defaults (presenter · voice · style · aspect · model) ─── */}
      <VideoConfigSection workspaceId={workspace.id} />

      <Separator />

      {/* ─── Source-image watermark — branded bar on real source photos used as the hero ─── */}
      <WatermarkSection workspaceId={workspace.id} />

      <Separator />

      {/* ─── Cloned voices — link + manage the workspace's brand voice (R8/R9) ─── */}
      <WorkspaceClonedVoices workspaceId={workspace.id} />

      <Separator />

      {/* Brand Sources — scrape the client's own channels for their real voice + imagery */}
      <BrandSources workspaceId={workspace.id} />
    </div>
  )
}

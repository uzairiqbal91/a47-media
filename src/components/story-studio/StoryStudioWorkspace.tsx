'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { LayoutPanelLeft, Workflow } from 'lucide-react'
import { StoryWizard } from './StoryWizard'
import type {
  BeatSheet, Brief, NarrationVoice, StoryGenre, StoryReferenceAsset, StorySceneWithMeta, ShotWithMeta, VisualStyle, WizardStep,
} from '@/types/story-studio'
import type { ShotRefLink } from '@/lib/story-studio/build-graph'
import type { CanvasPositions } from '@/lib/story-studio/canvas-types'

// next/dynamic ssr:false MUST live in a client component (Next 16) — @xyflow
// touches window. Wizard-only users never pay the xyflow bundle.
const StoryCanvasContainer = dynamic(
  () => import('./canvas/StoryCanvasContainer').then(m => m.StoryCanvasContainer),
  { ssr: false, loading: () => <div className="flex h-[70vh] items-center justify-center text-sm text-muted-foreground">Loading canvas…</div> },
)

interface Props {
  project: { id: string; name: string; genre: StoryGenre; visual_style: VisualStyle | null; aspect_ratio: string | null; narration_voice: NarrationVoice | null; idea_text: string }
  episode: { id: string; current_step: WizardStep; beat_sheet: BeatSheet | null; brief: Brief | null; positions?: CanvasPositions | null }
  initialScenes: StorySceneWithMeta[]
  initialReferences: StoryReferenceAsset[]
  initialShots: ShotWithMeta[]
  shotRefs: ShotRefLink[]
}

type View = 'wizard' | 'canvas'

export function StoryStudioWorkspace(props: Props) {
  const [view, setView] = useState<View>('wizard')

  return (
    <div className="flex h-full flex-col">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 pt-4">
        <h1 className="font-serif text-2xl text-foreground">{props.project.name}</h1>
        <div className="inline-flex rounded-lg border border-border p-0.5">
          <ToggleBtn active={view === 'wizard'} onClick={() => setView('wizard')} icon={<LayoutPanelLeft className="h-3.5 w-3.5" />}>Wizard</ToggleBtn>
          <ToggleBtn active={view === 'canvas'} onClick={() => setView('canvas')} icon={<Workflow className="h-3.5 w-3.5" />}>Canvas</ToggleBtn>
        </div>
      </div>

      {view === 'wizard' ? (
        <StoryWizard
          project={props.project}
          episode={props.episode}
          initialScenes={props.initialScenes}
          initialReferences={props.initialReferences}
          initialShots={props.initialShots}
        />
      ) : (
        <div className="mt-3 h-[78vh] w-full border-t border-border">
          <StoryCanvasContainer {...props} />
        </div>
      )}
    </div>
  )
}

function ToggleBtn({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
        active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      {icon}
      {children}
    </button>
  )
}

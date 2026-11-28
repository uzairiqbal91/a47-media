'use client'

import { useViewport } from '@/hooks/useIsPhoneViewport'
import { DesktopHandoffScreen } from '@/components/dashboard/DesktopHandoffScreen'

import { useState, useCallback } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import type { AgentConfig } from '@/lib/workspace/workspace-types'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { ChatPreferencesPanel } from '@/components/workspace/ChatPreferencesPanel'
import { LearningRulesSection } from '@/components/workspace/LearningRulesPanel'
import { WriterInputsPanel } from '@/components/clients/WriterInputsPanel'
import { LensVersionHistoryList } from '@/components/clients/LensVersionHistoryList'
import { CAROUSEL_PHOTO_VIOLENCE_HELP, CUSTOM_INSTRUCTIONS_SCOPE_NOTE } from '@/lib/clients/brand-setup-copy'
import { BillingAccountPanel } from '@/components/workspace/BillingAccountPanel'
import { AllowlistPanel } from '@/components/workspace/AllowlistPanel'
import { WorkspacePage, WorkspacePageTitle } from '@/components/workspace/WorkspacePage'

const FORMAT_OPTIONS = [
  { value: 'carousel', label: 'Carousel' },
  { value: 'video', label: 'Video' },
  { value: 'text', label: 'Text' },
  { value: 'audio', label: 'Audio' },
  { value: 'graphic', label: 'Graphic' },
] as const

type ContentFormat = AgentConfig['preferredFormats'][number]

const DEFAULTS: AgentConfig = {
  preferredFormats: [],
  maxDailyTokenBudget: 100000,
  enabledTools: [],
  customInstructions: '',
}

function mergeWithDefaults(raw: Partial<AgentConfig> | null | undefined): AgentConfig {
  return { ...DEFAULTS, ...raw }
}

export default function WorkspaceConfigPage() {
  const viewport = useViewport()
  const { workspace, isStaffViewer } = useWorkspace()
  const [config, setConfig] = useState<AgentConfig>(() =>
    mergeWithDefaults(workspace.agent_config)
  )
  const [saving, setSaving] = useState(false)

  const updateField = useCallback(<K extends keyof AgentConfig>(key: K, value: AgentConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: value }))
  }, [])

  const toggleFormat = useCallback((format: ContentFormat) => {
    setConfig((prev) => {
      const formats = prev.preferredFormats.includes(format)
        ? prev.preferredFormats.filter((f) => f !== format)
        : [...prev.preferredFormats, format]
      return { ...prev, preferredFormats: formats }
    })
  }, [])

  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      const res = await fetch(`/api/workspaces/${workspace.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent_config: config }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to save')
      }

      toast.success('Agent config saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save agent config')
    } finally {
      setSaving(false)
    }
  }, [config, workspace.id])

  // ENG-439 U13 (R20) — the honest wall. Placed AFTER every hook so the early return cannot
  // change hook order, and gated on `isResolved` rather than `isPhone` alone: `isPhone` reads false
  // for the first client render, which is long enough to mount the wide surface this keeps off a
  // phone. The overflow control already marks this route "Desktop" before it is tapped; this is
  // what the tap lands on.
  // A desktop-only spacer, not `null` — the same reason `DesktopOnly` uses one: the page column carries
  // `empty:hidden`, so returning nothing during the unresolved pass collapses the whole column and
  // ships a blank body to a desktop viewer until the effect lands.
  if (!viewport.isResolved) return <div className="hidden lg:block min-h-[40vh]" aria-hidden />
  if (viewport.isPhone) {
    return (
      <div className="px-4 py-6">
        <DesktopHandoffScreen
          title="Agent Config needs a bigger screen"
          body="Custom instructions run to paragraphs, and the format and preference controls are meant to be weighed against each other. Editing that through a phone keyboard invites the kind of mistake that turns up later in a client’s copy."
          resumeHref={`/w/${workspace.id}/config`}
        />
      </div>
    )
  }

  return (
    <WorkspacePage>
      <WorkspacePageTitle description="Configure how the AI agent behaves for this workspace.">
        Agent Config
      </WorkspacePageTitle>
      <div className="max-w-2xl">

      {/* ENG-1144 — staff pick the client account that pays. Its route is staff-only. */}
      {isStaffViewer && <BillingAccountPanel workspaceId={workspace.id} />}

      {/* ENG-1255 — staff pick who may log in to this client's Mission Control. Not Who pays. */}
      {isStaffViewer && <AllowlistPanel workspaceId={workspace.id} />}

      <section className="bg-card border rounded-lg p-5 mb-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-foreground">
            Review
          </h2>
          {/* ENG-267 — the Auto-Approve switch and its threshold slider were here and are gone.
              They wrote `review_status: 'approved'` with no human, which is the value the approval
              gate clears on across all six publish surfaces. Every generated piece now waits for a
              person, and no setting on this page changes that. */}
          <p className="font-sans text-xs text-muted-foreground mt-0.5">
            Every generated piece waits for a person to approve it. That is not configurable.
          </p>
        </div>
      </section>

      <section className="bg-card border rounded-lg p-5 mb-6">
        <h2 className="text-base font-semibold text-foreground mb-1">
          Preferred Content Formats
        </h2>
        <p className="font-sans text-xs text-muted-foreground mb-4">
          Select formats the agent should prioritize when generating content.
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {FORMAT_OPTIONS.map((opt) => {
            const checked = config.preferredFormats.includes(opt.value)
            return (
              <label
                key={opt.value}
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                  checked
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-card hover:bg-muted/50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleFormat(opt.value)}
                  className="accent-primary h-4 w-4"
                />
                <span className="font-sans text-sm text-foreground">
                  {opt.label}
                </span>
              </label>
            )
          })}
        </div>
      </section>

      {/* ENG-2444 phase 2c — off by default (a missing value is off). Saved with the rest of the agent config. */}
      <section className="bg-card border rounded-lg p-5 mb-6">
        <h2 className="text-base font-semibold text-foreground mb-1">
          Carousel Photos
        </h2>
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={config.carouselPhotoViolence !== false}
            onChange={(e) => updateField('carouselPhotoViolence', e.target.checked)}
            className="accent-primary h-4 w-4 mt-0.5"
            data-testid="carousel-photo-violence"
          />
          <span className="font-sans text-sm text-foreground">
            Allow game and film violence in carousel photos
          </span>
        </label>
        <p className="font-sans text-xs text-muted-foreground mt-2">
          {CAROUSEL_PHOTO_VIOLENCE_HELP}
        </p>
      </section>

      <section className="bg-card border rounded-lg p-5 mb-6">
        <h2 className="text-base font-semibold text-foreground mb-1">
          Daily Token Budget
        </h2>
        <p className="font-sans text-xs text-muted-foreground mb-4">
          Maximum tokens the agent can consume per day for this workspace.
        </p>

        <div className="flex items-center gap-3">
          <input
            type="number"
            min={0}
            step={10000}
            value={config.maxDailyTokenBudget}
            onChange={(e) => updateField('maxDailyTokenBudget', Math.max(0, Number(e.target.value)))}
            className="font-sans w-44 rounded-md border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
          <span className="font-sans text-sm text-muted-foreground">
            tokens / day
          </span>
        </div>
      </section>

      <section className="bg-card border rounded-lg p-5 mb-8">
        <h2 className="text-base font-semibold text-foreground mb-1">
          Custom Instructions
        </h2>
        <p className="font-sans text-xs text-muted-foreground mb-4">
          Additional guidance for the AI agent when working on this workspace.
        </p>

        <GrowingTextarea
          value={config.customInstructions ?? ''}
          onChange={(e) => {
            if (e.target.value.length <= 2000) {
              updateField('customInstructions', e.target.value)
            }
          }}
          minRows={5}
          maxRows={16}
          expandLabel="Edit custom instructions"
          wrapperClassName="w-full"
          placeholder="e.g. Always use formal tone. Prefer short-form video for social media content."
          className="font-sans w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
        />
        <div className="flex justify-end mt-1.5">
          <span
            className={`font-sans text-xs tabular-nums ${
              (config.customInstructions?.length ?? 0) >= 1900
                ? 'text-destructive'
                : 'text-muted-foreground'
            }`}
          >
            {config.customInstructions?.length ?? 0}/2000
          </span>
        </div>
        {/* ENG-367 · R8 — this is the only field on either tab literally named "instructions", and
            it reaches the chat turn alone (`buildAgentSystemPrompt`); the article pipeline never
            reads it. The Daman capture found three rules about article prose sitting in here.
            The pointer names the workspace's own Brand tab rather than Mission Control, which
            hard-redirects a non-staff viewer — so one sentence is true for every reader and no
            actor fork is needed. */}
        <p className="font-sans text-xs text-muted-foreground mt-2">
          {CUSTOM_INSTRUCTIONS_SCOPE_NOTE}
        </p>
      </section>

      {/* ENG-1496: every desk user. Reads and removes go through resolveWorkspaceActor
          and stay filtered to this workspace. "Check all chats" stays staff-only inside the panel. */}
      <ChatPreferencesPanel workspaceId={workspace.id} />

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving} className="min-w-[120px]">
          {saving ? 'Saving...' : 'Save Changes'}
        </Button>
      </div>

      {/* ENG-892 — every viewer, not only staff. A client's rejections teach their own workspace, and
          its routes now resolve owner-or-staff (`resolveWorkspaceActor`), so the owner can see what
          was learned and undo a lesson that got them wrong. */}
      <section className="mt-8 bg-card border rounded-lg p-5">
        <LearningRulesSection workspaceId={workspace.id} />
      </section>

      {/* ENG-481 — the engine room. These left Brand Setup because they are staff tools, not facts
          about the brand: what the writer read on the last piece and every past version of the voice
          guide (the lessons from rejections moved above for every viewer, ENG-892). Each panel
          fetches and saves for itself; the Save button above does not touch them.
          Staff-only for the same reason as the chat preferences: their routes answer a non-staff
          session with a refusal, and a panel that 403s on every read is worse than no panel. */}
      {isStaffViewer && (
        <div className="mt-10 space-y-6 border-t border-border pt-8" data-testid="engine-room">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Engine room</h2>
            <p className="font-sans text-xs text-muted-foreground mt-0.5">
              What the writer is reading, and what the voice guide used to say.
              None of this is on the client&apos;s Brand Setup page.
            </p>
          </div>
          <section className="bg-card border rounded-lg p-5">
            <WriterInputsPanel workspaceId={workspace.id} />
          </section>
          <section className="bg-card border rounded-lg p-5">
            <h3 className="text-base font-semibold text-foreground mb-3">
              Voice guide history
            </h3>
            <LensVersionHistoryList workspaceId={workspace.id} lensType="master" />
          </section>
        </div>
      )}
      </div>
    </WorkspacePage>
  )
}

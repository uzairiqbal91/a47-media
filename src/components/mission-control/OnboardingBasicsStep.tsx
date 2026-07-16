'use client'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CONTENT_LANGUAGES } from '@/lib/i18n/content-languages'

/**
 * O4 — the onboarding "Basics" step.
 *
 * Two settings the pipeline doesn't already collect: the language the agent WRITES in
 * (`content_language`, O7) and whether the client is REGULATED (writes
 * `compliance_workspace_config`). Both persist through `POST /api/w/[id]/onboarding-basics`.
 * Regulated defaults OFF (Assumed default); toggling it on reveals the jurisdiction + regulator
 * the config needs to be meaningful.
 */

const NONE = '__none__'

export interface OnboardingBasicsStepProps {
  workspaceId: string
  initialContentLanguage: string | null
  initialRegulated: boolean
  initialJurisdiction: string | null
  initialRegulator: string | null
}

export function OnboardingBasicsStep({
  workspaceId,
  initialContentLanguage,
  initialRegulated,
  initialJurisdiction,
  initialRegulator,
}: OnboardingBasicsStepProps) {
  const [language, setLanguage] = useState<string>(initialContentLanguage ?? NONE)
  const [regulated, setRegulated] = useState<boolean>(initialRegulated)
  const [jurisdiction, setJurisdiction] = useState<string>(initialJurisdiction ?? '')
  const [regulator, setRegulator] = useState<string>(initialRegulator ?? '')
  const [saving, setSaving] = useState(false)

  const handleSave = useCallback(async () => {
    if (regulated && (!jurisdiction.trim() || !regulator.trim())) {
      toast.error('A regulated client needs both a jurisdiction and a regulator.')
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/onboarding-basics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_language: language === NONE ? null : language,
          regulated,
          jurisdiction: jurisdiction.trim() || undefined,
          regulator: regulator.trim() || undefined,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || data.error || 'Failed to save basics')
      }
      toast.success('Basics saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save basics')
    } finally {
      setSaving(false)
    }
  }, [workspaceId, language, regulated, jurisdiction, regulator])

  return (
    <div className="space-y-6">
      {/* Content language */}
      <div className="space-y-2">
        <Label className="font-sans text-sm text-foreground">Content language</Label>
        <p className="font-sans text-xs text-muted-foreground">
          The language the agent writes the client&apos;s content in.
        </p>
        <Select value={language} onValueChange={setLanguage}>
          <SelectTrigger className="max-w-xs">
            <SelectValue placeholder="Select a language" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set (default)</SelectItem>
            {CONTENT_LANGUAGES.map((l) => (
              <SelectItem key={l.value} value={l.value}>
                {l.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Regulated */}
      <div className="space-y-3 rounded-lg border border-border bg-card p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <Label className="font-sans text-sm font-medium text-foreground">
                Regulated client
              </Label>
            </div>
            <p className="font-sans text-xs text-muted-foreground">
              Routes every piece through the compliance gate before publish. Leave off for
              non-regulated clients.
            </p>
          </div>
          <Switch checked={regulated} onCheckedChange={setRegulated} aria-label="Regulated client" />
        </div>

        {regulated && (
          <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="jurisdiction" className="font-sans text-xs text-foreground">
                Jurisdiction
              </Label>
              <Input
                id="jurisdiction"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value)}
                placeholder="e.g. UAE (DIFC)"
                className="h-9"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="regulator" className="font-sans text-xs text-foreground">
                Regulator
              </Label>
              <Input
                id="regulator"
                value={regulator}
                onChange={(e) => setRegulator(e.target.value)}
                placeholder="e.g. DFSA"
                className="h-9"
              />
            </div>
          </div>
        )}

        {/* A regulated workspace cannot publish until at least one approver is assigned —
            `checkSubmitPreconditions` reports `missing: ['approver']` and submitForApproval throws.
            The approver-assignment page's only in-app link used to live on the client detail page
            this release retires, so without this link turning the switch on would produce a client
            that can never publish and no visible way to fix it. */}
        {regulated && (
          <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
            <ShieldCheck
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700"
              aria-hidden="true"
            />
            <p className="font-sans text-xs text-amber-800">
              A regulated client can&apos;t publish until it has at least one compliance approver.{' '}
              <Link
                href={`/dashboard/clients/${workspaceId}/compliance`}
                className="font-medium underline underline-offset-2"
              >
                Assign approvers
              </Link>{' '}
              after saving.
            </p>
          </div>
        )}
      </div>

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving} className="gap-2">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save basics
        </Button>
      </div>
    </div>
  )
}

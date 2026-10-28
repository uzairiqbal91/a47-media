'use client'

import { useState, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Loader2, ShieldCheck, Globe2 } from 'lucide-react'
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
import { CONTENT_LANGUAGES, CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'
import { ALWAYS_ALLOWED_LANGUAGE, storedMenuOrNull } from '@/lib/i18n/language-menu'
import { ensureBrandKitId } from '@/components/workspace/ensure-brand-kit'
import { JurisdictionPairPicker } from '@/components/compliance/JurisdictionPairPicker'

/**
 * O4 — the onboarding "Basics" step, and (ENG-404 R26) the PERMANENT settings surface for the
 * three fields below. It is reachable after onboarding through the same staff-gated page, so an
 * operator can change a client's languages or website without a re-onboard.
 *
 * ─── Field order is pinned (ENG-404 U2/U4) ───
 *
 *   1. Language menu   — which languages this client's pieces may be written in (R1, R2)
 *   2. Main language   — the one automated pipeline pieces use (R4)
 *   3. Website         — moved up from the Sources step (R16, KD9); read by the colours ingest
 *                        and the company-fact research
 *   4. Regulated       — the compliance posture, with jurisdiction + regulator LAST
 *
 * U4 replaces the jurisdiction/regulator free-text inputs with country → regulator dropdowns in
 * place; keeping them last is what lets that land without reshuffling everything above.
 *
 * ─── The unset state is real, and is not English ───
 *
 * A workspace that has never had a language set stores menu NULL and main NULL, and emits no
 * WRITE-IN directive at all. That is deliberately distinct from an English-only client (menu
 * `{en}`), whose pieces carry an explicit English directive. Selecting any language pins English
 * on (R2); "Clear" returns to the unset state.
 */

const NONE = '__none__'

export interface OnboardingBasicsStepProps {
  workspaceId: string
  /** The MAIN language (`client_workspaces.content_language`). */
  initialContentLanguage: string | null
  /** The MENU (`client_workspaces.content_languages`). Null for a never-set workspace. */
  initialContentLanguages?: string[] | null
  initialWebsiteUrl?: string | null
  initialRegulated: boolean
  initialJurisdiction: string | null
  initialRegulator: string | null
}

export function OnboardingBasicsStep({
  workspaceId,
  initialContentLanguage,
  initialContentLanguages,
  initialWebsiteUrl,
  initialRegulated,
  initialJurisdiction,
  initialRegulator,
}: OnboardingBasicsStepProps) {
  // Seed the menu from what is stored; fall back to {main, en} for a workspace saved before the
  // menu column existed, so its first render already shows the truth the backfill wrote.
  const [menu, setMenu] = useState<string[]>(() => {
    const stored = storedMenuOrNull(initialContentLanguages)
    if (stored) return stored
    if (initialContentLanguage) {
      return CONTENT_LANGUAGES.map((l) => l.value).filter(
        (c) => c === initialContentLanguage || c === ALWAYS_ALLOWED_LANGUAGE,
      )
    }
    return []
  })
  const [mainLanguage, setMainLanguage] = useState<string>(initialContentLanguage ?? NONE)
  const [websiteUrl, setWebsiteUrl] = useState<string>(initialWebsiteUrl ?? '')
  const [regulated, setRegulated] = useState<boolean>(initialRegulated)
  const [jurisdiction, setJurisdiction] = useState<string>(initialJurisdiction ?? '')
  const [regulator, setRegulator] = useState<string>(initialRegulator ?? '')
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)

  const languageSet = useMemo(() => new Set(menu), [menu])

  /**
   * Toggle one language in the menu.
   *
   * English is never removable once the menu exists (R2). Removing the language that is currently
   * MAIN reassigns main to English rather than leaving a main outside the menu — the server rejects
   * that combination outright, so silently letting the form hold it would only produce a 400 the
   * operator cannot interpret.
   */
  const toggleLanguage = useCallback(
    (code: string) => {
      // Computed OUTSIDE the updater, deliberately. A state updater must be pure: React is free to
      // call it more than once and discard the result (StrictMode does so in development; a
      // re-based or concurrent render can anywhere). The previous version called `setMainLanguage`
      // from inside `setMenu`, so an extra invocation re-fired the main-language change against a
      // menu snapshot that was then thrown away — leaving `mainLanguage` inconsistent with `menu`,
      // which the server rejects with a 400 the operator cannot interpret.
      const has = menu.includes(code)
      if (has && code === ALWAYS_ALLOWED_LANGUAGE) return

      setMenu(
        has
          ? menu.filter((c) => c !== code)
          : CONTENT_LANGUAGES.map((l) => l.value).filter(
              (c) => menu.includes(c) || c === code || c === ALWAYS_ALLOWED_LANGUAGE,
            ),
      )

      if (has) {
        if (mainLanguage === code) setMainLanguage(ALWAYS_ALLOWED_LANGUAGE)
      } else if (mainLanguage === NONE) {
        // First language selected — adopt it as main so the operator is not left with a menu and
        // no main (which the server refuses).
        setMainLanguage(code)
      }
    },
    [menu, mainLanguage],
  )

  const clearLanguages = useCallback(() => {
    setMenu([])
    setMainLanguage(NONE)
  }, [])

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
          content_language: mainLanguage === NONE ? null : mainLanguage,
          content_languages: menu.length > 0 ? menu : null,
          website_url: websiteUrl.trim() === '' ? null : websiteUrl.trim(),
          regulated,
          jurisdiction: jurisdiction.trim() || undefined,
          regulator: regulator.trim() || undefined,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || data.error || 'Failed to save basics')
      }
      const data = await res.json().catch(() => ({}))
      // Re-seed from what the server actually stored: it pins English into the menu and normalises
      // the order, so the form must not keep showing the pre-normalised selection.
      if (Array.isArray(data.content_languages)) setMenu(data.content_languages as string[])
      if (typeof data.website_url === 'string' || data.website_url === null) {
        setWebsiteUrl((data.website_url as string | null) ?? '')
      }
      toast.success('Basics saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save basics')
    } finally {
      setSaving(false)
    }
  }, [workspaceId, mainLanguage, menu, websiteUrl, regulated, jurisdiction, regulator])

  /**
   * Start the brand-kit colours ingest against the website typed above.
   *
   * The website field moved out of Sources (R16), so this is now the only place a website scrape
   * starts. It deliberately scans the value in the box rather than a stored one, so an operator can
   * fix a typo and re-scan without a save round-trip; the run itself still shows up in the Sources
   * section's run list, which is source-type agnostic.
   */
  const handleScanWebsite = useCallback(async () => {
    const ref = websiteUrl.trim()
    if (!ref) {
      toast.error('Enter the client’s website first.')
      return
    }
    setScanning(true)
    try {
      const kitId = await ensureBrandKitId(workspaceId)
      if (!kitId) {
        toast.error('Could not prepare the brand kit for this client')
        return
      }
      const res = await fetch(`/api/brand-kits/${kitId}/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceType: 'website', sourceRef: ref }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not read the website')
        return
      }
      toast.success('Reading the site for colours — the Sources section shows the result.')
    } catch {
      toast.error('Could not read the website')
    } finally {
      setScanning(false)
    }
  }, [workspaceId, websiteUrl])

  return (
    <div className="space-y-6">
      {/* 1. Language menu */}
      <div className="space-y-2">
        <Label className="font-sans text-sm text-foreground">Languages</Label>
        <p className="font-sans text-xs text-muted-foreground">
          Which languages this client&apos;s pieces may be written in. Each piece is written once, in
          one language. English is always available.
        </p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Allowed languages">
          {CONTENT_LANGUAGES.map((l) => {
            const selected = languageSet.has(l.value)
            const pinned = selected && l.value === ALWAYS_ALLOWED_LANGUAGE
            return (
              <button
                key={l.value}
                type="button"
                onClick={() => toggleLanguage(l.value)}
                disabled={pinned}
                aria-pressed={selected}
                title={pinned ? 'English is always available' : undefined}
                className={[
                  'rounded-full border px-3 py-1 font-sans text-xs transition-colors',
                  selected
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  pinned ? 'cursor-default opacity-90' : '',
                ].join(' ')}
              >
                {l.label}
              </button>
            )
          })}
        </div>
        {menu.length === 0 ? (
          <p className="font-sans text-xs text-muted-foreground">
            No language set — pieces carry no language instruction, exactly as today.
          </p>
        ) : (
          <button
            type="button"
            onClick={clearLanguages}
            className="font-sans text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            Clear — go back to no language set
          </button>
        )}
      </div>

      {/* 2. Main language */}
      <div className="space-y-2">
        <Label className="font-sans text-sm text-foreground">Main language</Label>
        <p className="font-sans text-xs text-muted-foreground">
          What the automated pipeline writes in. Pieces you ask for in chat are written in English
          unless you name another language from the menu above.
        </p>
        <Select
          value={mainLanguage}
          onValueChange={setMainLanguage}
          disabled={menu.length === 0}
        >
          <SelectTrigger className="max-w-xs">
            <SelectValue placeholder="Select a language" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set (default)</SelectItem>
            {menu.map((code) => (
              <SelectItem key={code} value={code}>
                {CONTENT_LANGUAGE_NAMES[code] ?? code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 3. Website */}
      <div className="space-y-2">
        <Label htmlFor="website-url" className="font-sans text-sm text-foreground">
          Website
        </Label>
        <p className="font-sans text-xs text-muted-foreground">
          The client&apos;s own site. Used for their brand colours and for researching facts about
          the company.
        </p>
        <div className="flex max-w-xl items-center gap-2">
          <Input
            id="website-url"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            placeholder="https://clientwebsite.com"
            className="h-9"
          />
          <Button
            type="button"
            variant="outline"
            onClick={handleScanWebsite}
            disabled={scanning || websiteUrl.trim() === ''}
            className="h-9 shrink-0 gap-2"
          >
            {scanning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Globe2 className="h-4 w-4" aria-hidden="true" />
            )}
            Scan for colours
          </Button>
        </div>
      </div>

      {/* 4. Regulated — jurisdiction + regulator stay LAST (U4 replaces them with dropdowns) */}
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
          <div className="pt-1">
            {/* ENG-404 U4 (R5, KD4) — the same picker the client compliance page uses. Free text
                is gone from both: the stored value is a rules LOOKUP KEY, and a typed one that
                matches no rulebook is what broke the only regulated client in production. */}
            <JurisdictionPairPicker
              workspaceId={workspaceId}
              value={jurisdiction || null}
              onChange={(pair) => {
                setJurisdiction(pair?.jurisdictionKey ?? '')
                setRegulator(pair?.regulatorName ?? '')
              }}
            />
          </div>
        )}

        {/* A regulated workspace cannot publish until at least one approver is assigned —
            `checkSubmitPreconditions` reports `missing: ['approver']` and submitForApproval throws.
            The approver-assignment page's only in-app link used to live on the client detail page
            this release retires, so without this link turning the switch on would produce a client
            that can never publish and no visible way to fix it. */}
        {regulated && (
          <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2">
            <ShieldCheck
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning"
              aria-hidden="true"
            />
            <p className="font-sans text-xs text-warning">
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

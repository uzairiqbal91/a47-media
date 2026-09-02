'use client'

import { useCallback, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, Globe2, Instagram, Loader2, ShieldCheck, Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CHAPTER_BODY_CLASS, ChapterHeader } from '@/components/mission-control/journey-chrome'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { JurisdictionPairPicker } from '@/components/compliance/JurisdictionPairPicker'
import { CONTENT_LANGUAGES, CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'
import { ALWAYS_ALLOWED_LANGUAGE } from '@/lib/i18n/language-menu'
import { ensureBrandKitId } from '@/components/workspace/ensure-brand-kit'
import {
  INTAKE_COPY,
  MIN_SAMPLES,
  MIN_SAMPLE_CHARS,
  intakeBlockers,
  validSampleCount,
  type IntakeBlocker,
} from '@/lib/clients/onboarding-intake'

/**
 * ENG-421 U5 (R1, R2, R3, R5, R28) — the intake. One screen, about two minutes, one button.
 *
 * ─── What it replaced ───
 *
 * Ten sections down a page, four of them numbered steps, each with its own generate button. An
 * operator typed something, pressed a button, waited, scrolled, pressed the next one. The screen
 * also showed them the extraction detail — fonts, colour swatches, logo panels — which is data the
 * system stores and nobody has to approve (R3). None of it is here.
 *
 * ─── Everything typeable, and nothing else ───
 *
 * Languages, website, Instagram, regulated posture, three writing samples. Submitting fires every
 * robot at once (R2) and lands on the build board, which is where waiting happens.
 *
 * ─── Blank is an answer ───
 *
 * A client with no website or no Instagram is a real client. Leaving either blank yields a
 * terminal `not applicable` row on the board rather than a fetch that was always going to fail —
 * so this screen never insists on a URL it does not need.
 *
 * ─── The copy is written for the client to read (KD1, R5) ───
 *
 * Every label and helper comes from `INTAKE_COPY`. Staff run this screen today; the self-serve flip
 * later must need no redesign, which means no A47 vocabulary on it now.
 */

const NONE = '__none__'

export interface OnboardingIntakeProps {
  workspaceId: string
  workspaceName: string
  initialContentLanguage: string | null
  initialContentLanguages: string[] | null
  initialWebsiteUrl: string | null
  initialInstagramHandle: string | null
  initialRegulated: boolean
  initialJurisdiction: string | null
  /**
   * Un-revoked compliance approvers, resolved on the SERVER.
   *
   * A count, not a boolean, and not derived here: this screen cannot see
   * `compliance_workspace_approvers`, and R28 exists because the silent version of this gap
   * produced 19 unpublishable articles for a live regulated client.
   */
  approverCount: number
  /** Where to send the operator once the robots are running. */
  onSubmitted?: () => void
}

export function OnboardingIntake({
  workspaceId,
  workspaceName,
  initialContentLanguage,
  initialContentLanguages,
  initialWebsiteUrl,
  initialInstagramHandle,
  initialRegulated,
  initialJurisdiction,
  approverCount,
  onSubmitted,
}: OnboardingIntakeProps) {
  const router = useRouter()

  const [menu, setMenu] = useState<string[]>(
    () => initialContentLanguages ?? (initialContentLanguage ? [initialContentLanguage, ALWAYS_ALLOWED_LANGUAGE] : [ALWAYS_ALLOWED_LANGUAGE]),
  )
  const [mainLanguage, setMainLanguage] = useState<string>(
    initialContentLanguage ?? ALWAYS_ALLOWED_LANGUAGE,
  )
  const [websiteUrl, setWebsiteUrl] = useState(initialWebsiteUrl ?? '')
  const [instagram, setInstagram] = useState(initialInstagramHandle ?? '')
  const [regulated, setRegulated] = useState(initialRegulated)
  const [jurisdiction, setJurisdiction] = useState(initialJurisdiction ?? '')
  const [samples, setSamples] = useState<string[]>(() => Array.from({ length: MIN_SAMPLES }, () => ''))
  const [submitting, setSubmitting] = useState(false)
  const [serverBlockers, setServerBlockers] = useState<IntakeBlocker[]>([])

  const languageSet = useMemo(() => new Set(menu), [menu])

  const blockers = useMemo(
    () => intakeBlockers({ samples, regulated, jurisdiction: jurisdiction || null, approverCount }),
    [samples, regulated, jurisdiction, approverCount],
  )

  const toggleLanguage = useCallback(
    (code: string) => {
      // English is never removable (R2), and removing the MAIN language reassigns main rather than
      // leaving a main outside the menu — a combination the server rejects outright.
      const has = menu.includes(code)
      if (has && code === ALWAYS_ALLOWED_LANGUAGE) return

      setMenu(
        has
          ? menu.filter((c) => c !== code)
          : CONTENT_LANGUAGES.map((l) => l.value).filter(
              (c) => menu.includes(c) || c === code || c === ALWAYS_ALLOWED_LANGUAGE,
            ),
      )
      if (has && mainLanguage === code) setMainLanguage(ALWAYS_ALLOWED_LANGUAGE)
    },
    [menu, mainLanguage],
  )

  const setSample = useCallback((index: number, value: string) => {
    setSamples((prev) => prev.map((s, i) => (i === index ? value : s)))
  }, [])

  const handleSubmit = useCallback(async () => {
    setServerBlockers([])
    setSubmitting(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/onboarding/intake`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_language: mainLanguage === NONE ? null : mainLanguage,
          content_languages: menu.length > 0 ? menu : null,
          website_url: websiteUrl.trim() || null,
          instagram_handle: instagram.trim() || null,
          regulated,
          jurisdiction: jurisdiction || undefined,
          samples,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        detail?: string
        blockers?: IntakeBlocker[]
        instagram_handle?: string | null
        website_url?: string | null
      }

      if (!res.ok) {
        if (body.blockers?.length) {
          // The server refused for a reason the screen did not know about — an approver revoked
          // since this page loaded is the realistic one. Render its sentence, not a generic error.
          setServerBlockers(body.blockers)
          return
        }
        toast.error(body.detail ?? body.error ?? 'Could not start onboarding.')
        return
      }

      /**
       * The two source reads, fired here rather than on the server: `/api/brand-kits/[id]/ingest`
       * owns the advisory lease, the run rows the board reads, the Apify gate and the SSRF-checked
       * fetch. A blank field is never kicked — that row is `not applicable` on the board (R2), not
       * a doomed fetch.
       *
       * ─── Why these may go out together (ENG-477) ───
       *
       * They could not, for one release. The ingest lease was keyed on the BRAND KIT rather than
       * the source, so two concurrent kicks contended, the loser got a 409, and — because the run
       * row is inserted inside the lease — left no row at all. The board then showed "Not started
       * yet" forever and screen 2's gate, which needs every source settled, never opened. Any
       * client with both a website and an Instagram was stuck. Caught by running the flow:
       * Torchlight 9's Instagram read 30 posts and its website never started.
       *
       * The fix was to narrow the lease key to the source, in the route, where it holds for every
       * caller including the board's retry button. Serialising here was the stopgap and cost real
       * time on the critical path: a website read completes SYNCHRONOUSLY inside its lease, so the
       * Instagram actor — the slow one, minutes of its own — did not start until the website
       * finished. Both refusals are still said out loud, per source.
       */
      const wantsWebsite = Boolean(websiteUrl.trim())
      const wantsInstagram = Boolean(instagram.trim())
      if (wantsWebsite || wantsInstagram) {
        const kitId = await ensureBrandKitId(workspaceId)
        if (kitId) {
          const kicks: Array<Promise<string | null>> = []
          if (wantsWebsite) {
            kicks.push(
              kickIngest(kitId, 'website', websiteUrl.trim()).then((ok) => (ok ? null : 'website')),
            )
          }
          if (wantsInstagram) {
            kicks.push(
              kickIngest(kitId, 'instagram', instagram.trim()).then((ok) =>
                ok ? null : 'Instagram',
              ),
            )
          }
          // Said out loud. A swallowed refusal is what turned a lease collision into a dead end
          // with nothing on screen to act on — see `kickIngest`.
          const failed = (await Promise.all(kicks)).filter((f): f is string => f !== null)
          if (failed.length > 0) {
            toast.warning(
              `Could not start the ${failed.join(' and ')} read. Start it again from the next screen.`,
            )
          }
        } else {
          // Not fatal: the voice work is already running. The board shows these rows as failed and
          // the operator can retry them there.
          toast.warning('Could not prepare the brand kit — retry the website and Instagram reads on the board.')
        }
      }

      toast.success(`Building ${workspaceName}'s brand — watch it on the board.`)
      onSubmitted?.()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start onboarding.')
    } finally {
      setSubmitting(false)
    }
  }, [
    workspaceId,
    workspaceName,
    mainLanguage,
    menu,
    websiteUrl,
    instagram,
    regulated,
    jurisdiction,
    samples,
    onSubmitted,
    router,
  ])

  const shownBlockers = serverBlockers.length > 0 ? serverBlockers : blockers
  const valid = validSampleCount(samples)

  return (
    // ENG-477 U4 — the brief, in the editorial register, with a standing panel beside it.
    //
    // Same fields, same payload, same submit: the intake's content was never the problem (measured
    // 2026-09-01 — the samples are PASTED, so this screen is barely typing at all). What it lacked
    // was a reason for the client to watch it. The panel on the right fills in as answers land, so
    // they see their own masthead assemble instead of watching someone fill in a form.
    //
    // Two columns, not a wizard: splitting six short fields across six screens would add clicks to
    // a step that already costs about four minutes, to solve a problem it does not have.
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-14">
      <div className={CHAPTER_BODY_CLASS}>
        <ChapterHeader kicker="The brief" title={INTAKE_COPY.title} lede={INTAKE_COPY.lede} />

      {/* ─── Languages ─── */}
      <section className="space-y-2">
        <Label className="font-sans text-sm text-foreground">{INTAKE_COPY.languagesLabel}</Label>
        <p className="font-sans text-xs text-muted-foreground">{INTAKE_COPY.languagesHelp}</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label={INTAKE_COPY.languagesLabel}>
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
        <div className="pt-1">
          <Label htmlFor="intake-main-language" className="font-sans text-xs text-muted-foreground">
            Main language
          </Label>
          <Select value={mainLanguage} onValueChange={setMainLanguage}>
            <SelectTrigger id="intake-main-language" className="mt-1 max-w-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {menu.map((code) => (
                <SelectItem key={code} value={code}>
                  {CONTENT_LANGUAGE_NAMES[code] ?? code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      {/* ─── Website + Instagram. NO colour, font or logo panels: R3 stores that silently. ─── */}
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="intake-website" className="flex items-center gap-2 font-sans text-sm">
            <Globe2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {INTAKE_COPY.websiteLabel}
          </Label>
          <Input
            id="intake-website"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            placeholder="clientwebsite.com"
            autoComplete="off"
          />
          <p className="font-sans text-xs text-muted-foreground">{INTAKE_COPY.websiteHelp}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="intake-instagram" className="flex items-center gap-2 font-sans text-sm">
            <Instagram className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {INTAKE_COPY.instagramLabel}
          </Label>
          <Input
            id="intake-instagram"
            value={instagram}
            onChange={(e) => setInstagram(e.target.value)}
            placeholder="@handle"
            autoComplete="off"
          />
          <p className="font-sans text-xs text-muted-foreground">{INTAKE_COPY.instagramHelp}</p>
        </div>
      </section>

      {/* ─── Regulated ─── */}
      <section className="space-y-3 rounded-lg border border-border bg-card p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="intake-regulated" className="flex items-center gap-2 font-sans text-sm">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {INTAKE_COPY.regulatedLabel}
            </Label>
            <p className="font-sans text-xs text-muted-foreground">{INTAKE_COPY.regulatedHelp}</p>
          </div>
          <Switch id="intake-regulated" checked={regulated} onCheckedChange={setRegulated} />
        </div>
        {regulated && (
          <JurisdictionPairPicker
            workspaceId={workspaceId}
            value={jurisdiction || null}
            onChange={(next) => setJurisdiction(next?.jurisdictionKey ?? '')}
          />
        )}
      </section>

      {/* ─── Writing samples ─── */}
      <section className="space-y-3">
        <div className="space-y-1">
          <Label className="font-sans text-sm text-foreground">{INTAKE_COPY.samplesLabel}</Label>
          <p className="font-sans text-xs text-muted-foreground">{INTAKE_COPY.samplesHelp}</p>
        </div>
        {samples.map((sample, index) => {
          const chars = sample.trim().length
          const short = chars > 0 && chars < MIN_SAMPLE_CHARS
          return (
            <div key={index} className="space-y-1">
              <Textarea
                aria-label={`Writing sample ${index + 1}`}
                value={sample}
                onChange={(e) => setSample(index, e.target.value)}
                rows={5}
                placeholder="Paste a piece of their writing…"
              />
              <p
                className={`font-sans text-xs ${short ? 'text-amber-700' : 'text-muted-foreground'}`}
              >
                {chars === 0
                  ? `At least ${MIN_SAMPLE_CHARS} characters`
                  : short
                    ? `${chars} characters — ${MIN_SAMPLE_CHARS - chars} more needed`
                    : `${chars} characters`}
              </p>
            </div>
          )
        })}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setSamples((prev) => [...prev, ''])}
        >
          Add another
        </Button>
      </section>

      {/* ─── What stands in the way (AE1, R28) ─── */}
      {shownBlockers.length > 0 && (
        <div
          role="status"
          data-testid="intake-blockers"
          className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4"
        >
          {shownBlockers.map((blocker) => (
            <div key={blocker.code} className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <p className="font-sans text-sm text-amber-900">{blocker.message}</p>
            </div>
          ))}
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
        <p className="max-w-md font-sans text-xs text-muted-foreground">{INTAKE_COPY.submitNote}</p>
        <Button
          onClick={handleSubmit}
          disabled={submitting || blockers.length > 0}
          className="gap-2"
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          )}
          {submitting ? INTAKE_COPY.submitting : INTAKE_COPY.submit}
        </Button>
      </footer>

        {/* A quiet running total, so the operator can see the bar without reading the blocker. */}
        <p className="sr-only" aria-live="polite">
          {valid} of {MIN_SAMPLES} writing samples ready.
        </p>
      </div>

      {/*
        The standing panel. Read-only and derived entirely from the fields on the left — it holds no
        state of its own, so it cannot disagree with what will actually be submitted.

        `aria-hidden`: every value here is already announced by the control that owns it, and a
        screen reader hearing each answer twice is worse than not having the panel at all. It is a
        visual aid for the person on the other end of the screen-share.
      */}
      <aside
        aria-hidden="true"
        className="hidden h-fit border-t-2 border-editorial-rust pt-5 lg:block"
      >
        <p className="font-display text-xl font-medium leading-tight text-editorial-ink">
          {workspaceName}
        </p>
        <dl className="mt-4">
          <PanelFact label="Publishes in" value={languageSummary(languageSet)} />
          <PanelFact label="Website" value={websiteUrl.trim() || null} />
          <PanelFact label="Instagram" value={instagram.trim() || null} />
          <PanelFact label="Regulated" value={regulated ? jurisdiction || 'Yes' : null} />
          <PanelFact
            label="Writing samples"
            value={valid > 0 ? `${valid} of ${MIN_SAMPLES} pasted` : null}
          />
        </dl>
      </aside>
    </div>
  )
}

/** One line of the standing panel. An unanswered field shows a rule, never a blank. */
function PanelFact({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="border-b border-editorial-rule/60 py-2.5 last:border-b-0">
      <dt className="font-sans text-[10px] font-semibold uppercase tracking-[0.16em] text-editorial-muted">
        {label}
      </dt>
      <dd
        className={`font-sans text-sm ${value ? 'text-editorial-ink' : 'text-editorial-muted'}`}
      >
        {value ?? '—'}
      </dd>
    </div>
  )
}

/** The chosen languages, named rather than counted — a client reads this over a shoulder. */
function languageSummary(selected: Set<string>): string | null {
  const names = CONTENT_LANGUAGES.filter((l) => selected.has(l.value)).map((l) => l.label)
  if (names.length === 0) return null
  if (names.length <= 3) return names.join(', ')
  return `${names.slice(0, 3).join(', ')} +${names.length - 3}`
}

/**
 * Start one source read. Answers whether it actually started.
 *
 * ─── Why the return value exists (ENG-477, end-to-end run 2026-09-02) ───
 *
 * This used to swallow everything, on the reasoning that "the board is the record — a read that
 * never started shows there as a row the operator can retry". That premise is false for the one
 * failure that matters: the ingest route inserts its run row INSIDE the advisory lock, so a request
 * refused before the lock (409 contention, 404, a validation 400) creates NO ROW. There is nothing
 * on the board to retry and nothing anywhere that says a read was refused.
 *
 * A non-OK response is therefore reported now. The thrown case stays quiet in here and is reported
 * by the caller through the same channel, so a network drop and a refusal read the same to the
 * operator: this source did not start, start it again.
 */
async function kickIngest(
  kitId: string,
  sourceType: 'website' | 'instagram',
  sourceRef: string,
): Promise<boolean> {
  try {
    const res = await fetch(`/api/brand-kits/${kitId}/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceType, sourceRef }),
    })
    return res.ok
  } catch {
    return false
  }
}

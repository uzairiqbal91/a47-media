'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { brandSetupHref } from '@/lib/clients/brand-screen-param'
import type { StyleVariationLetter } from '@/lib/brand/style-generations'
import type { StartRoundInput, StyleRound, StyleRoundVariation, StyleSetProvider, StyleSetProviderKind } from '@/lib/brand/style-set-generator'
import { isRoundWorking, readyCount, RoundAlreadyRunningError, STYLE_SET_ROUND_PARAM } from '@/lib/brand/style-set-generator'
import { createStyleSetProvider } from '@/lib/brand/style-set-generator-client'
import { StepStrip, type StyleSetStep } from './StepStrip'
import { StartStep } from './StartStep'
import { ReadingStep } from './ReadingStep'
import { CustomiseStep } from './CustomiseStep'
import type { RefineActions } from './RefineDeck'
import { SaveDialog } from './SaveDialog'
import type { StyleGeneratorRole } from '@/lib/brand/style-generation-role'
import { ReelRound } from './ReelRound'
import { ReelSaveDialog } from './ReelSaveDialog'
import type { ReelLookView, ReelRoundView } from '@/lib/brand/reel-style-round-contract'
import { REEL_ROUND_PARAM, createReelRoundProvider, isReelRoundWorking, readyLooks, type ReelRoundProvider } from '@/lib/brand/reel-round-client'

/**
 * ENG-1544 — Brand Setup › Styles › New style set, as its own page with a step strip (Fish's pick
 * A, 23 Oct). The step is read from the round: no round is Start; any round is Customise; Save is a
 * dialog over it. ENG-1767 (Fish's pick A, 29 Oct): no "What we read" step. Start reads the example
 * and paints in one go (`paintAfterReading`), and Customise shows the reading card over the five sets
 * until painting begins. A round started before that, still waiting on its Paint click, keeps the old
 * reading form.
 *
 * The round id lives in the URL (`?round=`), so the Styles tile's "Open" and a reload land on the
 * same round. The page polls the provider while the round runs: every 5 s against the API, as the
 * video styles section does, faster against the sample so the fill-in is visible.
 */

const POLL_MS: Record<StyleSetProviderKind, number> = { sample: 1500, api: 5000 }

/** Reel goes to today's "Learn a look" on Styles, opened on reels, until Phase 3 (ENG-1548). */
export const LEARN_REELS_HASH = '#learn-reels'

export function StyleSetWizard({
  workspaceId,
  providerKind,
  initialRoundId,
  initialReelRoundId = null,
  currentStyleName,
  role = 'staff',
  providerOverride,
  reelProviderOverride,
}: {
  workspaceId: string
  providerKind: StyleSetProviderKind
  initialRoundId: string | null
  /** ENG-1563 — a reel round to reopen (`?reel=`). */
  initialReelRoundId?: string | null
  currentStyleName: string | null
  /**
   * ENG-1553 — who opened the generator. A client owner makes, refines and saves sets (charged to the brand's payer);
   * the staff-only extras (the reel template gallery, tags on a saved set) are left out for them.
   */
  role?: StyleGeneratorRole
  /** Tests inject a provider; the page never does. */
  providerOverride?: StyleSetProvider
  reelProviderOverride?: ReelRoundProvider
}) {
  const router = useRouter()
  const provider = useMemo(() => providerOverride ?? createStyleSetProvider(providerKind, workspaceId), [providerOverride, providerKind, workspaceId])
  const [roundId, setRoundId] = useState<string | null>(initialRoundId)
  const [round, setRound] = useState<StyleRound | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [retrying, setRetrying] = useState<ReadonlySet<StyleVariationLetter>>(() => new Set())
  const [picked, setPicked] = useState<StyleRoundVariation | null>(null)
  const stylesHref = brandSetupHref(workspaceId, 'styles')
  // ENG-1563 — a reel round runs beside the picture round's state: its own provider, id and poll.
  const reelProvider = useMemo(() => reelProviderOverride ?? createReelRoundProvider(providerKind, workspaceId), [reelProviderOverride, providerKind, workspaceId])
  const [reelId, setReelId] = useState<string | null>(initialReelRoundId)
  const [reelRound, setReelRound] = useState<ReelRoundView | null>(null)
  const [reelPicked, setReelPicked] = useState<ReelLookView | null>(null)

  const load = useCallback(async (id: string) => {
    try {
      const next = await provider.readRound(id)
      setRound(next)
      setLoadError(null)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'The round could not be read.')
    }
  }, [provider])

  useEffect(() => { if (roundId) void load(roundId) }, [roundId, load])

  const running = isRoundWorking(round)
  const roundRef = useRef(roundId)
  roundRef.current = roundId
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => { if (roundRef.current) void load(roundRef.current) }, POLL_MS[providerKind])
    return () => clearInterval(timer)
  }, [running, providerKind, load])

  const reelRef = useRef(reelId)
  reelRef.current = reelId
  const loadReel = useCallback(async (id: string) => {
    try {
      const next = await reelProvider.read(id)
      // A poll that lands after "Start a new round" (or after another round opened) is dropped.
      if (reelRef.current !== id) return
      setReelRound(next)
      setLoadError(null)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'The reel round could not be read.')
    }
  }, [reelProvider])
  useEffect(() => { if (reelId) void loadReel(reelId) }, [reelId, loadReel])
  const reelRunning = isReelRoundWorking(reelRound)
  useEffect(() => {
    if (!reelRunning) return
    const timer = setInterval(() => { if (reelRef.current) void loadReel(reelRef.current) }, POLL_MS[providerKind])
    return () => clearInterval(timer)
  }, [reelRunning, providerKind, loadReel])

  // Only the `round` (or `reel`) query changes; the path stays whatever served this page.
  function setUrlRound(id: string | null, param: string = STYLE_SET_ROUND_PARAM) {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (id) url.searchParams.set(param, id)
    else url.searchParams.delete(param)
    // `null`, not `history.state`: Next's patched replaceState skips its own URL when the state
    // carries its marker, and its next refresh then writes the URL back without `?round=`.
    window.history.replaceState(null, '', url.toString())
  }

  async function start(input: StartRoundInput) {
    setBusy(true)
    try {
      const next = await provider.startRound(input)
      setRound(next)
      setRoundId(next.id)
      setUrlRound(next.id)
    } catch (error) {
      if (error instanceof RoundAlreadyRunningError) {
        setRoundId(error.roundId)
        setUrlRound(error.roundId)
        toast.error('A round is already running for this brand. Opened it.')
        return
      }
      toast.error(error instanceof Error ? error.message : 'The round could not be started.')
    } finally {
      setBusy(false)
    }
  }

  async function approve(picks: { keep: string[]; leaveOut: string[] }) {
    if (!roundId) return
    setBusy(true)
    try {
      setRound(await provider.approveReading(roundId, picks))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The reading could not be approved.')
      // The job may have moved on anyway (a second click, a slow wake): show where it stands.
      await load(roundId)
    } finally {
      setBusy(false)
    }
  }

  async function retry(letter: StyleVariationLetter) {
    if (!roundId || retrying.has(letter)) return
    setRetrying((prev) => new Set(prev).add(letter))
    try {
      setRound(await provider.retryVariation(roundId, letter))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That set could not be painted again.')
    } finally {
      setRetrying((prev) => { const next = new Set(prev); next.delete(letter); return next })
    }
  }

  async function save(input: { name: string; useNow: boolean; tags: string[]; videoCover: boolean }) {
    if (!roundId || !picked) return
    setBusy(true)
    try {
      const saved = await provider.adoptVariation(roundId, picked.letter, input)
      toast.success(input.useNow ? `${input.name} saved as the image carousel default.` : `${input.name} saved. Pick it on Styles when you want it.`)
      if (saved.tagsSaved === false) toast.warning(`The tags didn't save. Add them when you open ${input.name} on Styles.`)
      setPicked(null)
      router.push(stylesHref)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The set could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const loadTrends = useCallback(() => provider.listTrends(), [provider])
  const loadStartInfo = useCallback(() => provider.startInfo(), [provider])
  const loadReelInfo = useCallback(() => reelProvider.startInfo(), [reelProvider])

  // ENG-1562 — refine and restore answer with the round read back; a poll keeps it current while the new version paints.
  const refineActions = useMemo<RefineActions | undefined>(() => {
    if (!roundId) return undefined
    return {
      async refine(variation, input) {
        const next = await provider.refineVariation(roundId, variation.letter, input)
        setRound(next)
        return next
      },
      async restore(variation, version) {
        const next = await provider.restoreVariation(roundId, variation.letter, version)
        setRound(next)
        toast.success(`V${version} is in use. Select Style saves V${version}.`)
        return next
      },
      readVersion: (variation, version) => provider.readVariationVersion(roundId, variation.letter, version),
    }
  }, [provider, roundId])

  async function startReel(links: string[]) {
    setBusy(true)
    try {
      const next = await reelProvider.start(links)
      setReelRound(next)
      setReelId(next.id)
      setUrlRound(next.id, REEL_ROUND_PARAM)
    } catch (error) {
      // A reel round already running (including one this click started before its read failed) opens here.
      if (error instanceof RoundAlreadyRunningError && error.roundId) {
        const running = await reelProvider.read(error.roundId).catch(() => null)
        if (running) {
          openReel(running.id)
          return
        }
      }
      toast.error(error instanceof RoundAlreadyRunningError ? 'A round is already running for this brand. Open it from Styles.' : error instanceof Error ? error.message : 'The reel round could not be started.')
    } finally {
      setBusy(false)
    }
  }

  function openReel(id: string) {
    setReelId(id)
    setUrlRound(id, REEL_ROUND_PARAM)
  }

  /** ENG-1855 — a look fixed with a note: the round runs again (and is polled) until the new version lands. */
  async function reviseReel(look: ReelLookView, note: string) {
    if (!reelId) return
    const next = await reelProvider.revise(reelId, look.letter, note)
    if (reelRef.current === reelId) setReelRound(next)
  }

  async function saveReel(input: { name: string; useNow: boolean; tags: string[] }) {
    if (!reelId || !reelPicked) return
    setBusy(true)
    try {
      await reelProvider.adopt(reelId, reelPicked.letter, input)
      toast.success(input.useNow ? `${input.name} saved as the default for reels.` : `${input.name} saved. Pick it on Styles when you want it.`)
      setReelPicked(null)
      router.push(stylesHref)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The reel style could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  function backToStart() {
    setRound(null)
    setRoundId(null)
    setUrlRound(null)
    setReelRound(null)
    setReelId(null)
    setUrlRound(null, REEL_ROUND_PARAM)
    setLoadError(null)
  }

  // Back from an old round's reading form: a round waiting on the person is stopped, so it doesn't hold the brand's
  // one running slot; one still reading carries on, and the Styles tile brings the person back.
  async function backFromReading() {
    if (!roundId || !round) return backToStart()
    if (round.stage !== 'awaiting_approval' || round.approved) {
      router.push(stylesHref)
      return
    }
    setBusy(true)
    try {
      await provider.cancelRound(roundId)
      backToStart()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The round could not be stopped.')
      await load(roundId)
    } finally {
      setBusy(false)
    }
  }

  // A round that stopped before any set was ready has nothing to pick from: say why, offer a new one.
  const stopped = round !== null && round.status === 'failed' && readyCount(round) === 0
  // ENG-1767 — a round goes straight to Customise, reading included. Only a round from before, still
  // waiting on its Paint click, shows the old reading form there.
  const waitingOnPaint = round !== null && round.mode !== 'trends' && round.stage === 'awaiting_approval' && !round.approved
  // ENG-1563 — a reel round: making the looks and comparing them are both Customise.
  const step: StyleSetStep = roundId || reelId ? 2 : 1
  const reelStopped = reelRound !== null && reelRound.status === 'failed' && readyLooks(reelRound) === 0

  return (
    <div className="flex-1 space-y-5 p-4 lg:p-6" data-testid="style-set-wizard" data-provider={providerKind}>
      {/* Round 2 (Fish, 23 Oct): the back action on its own row, the title under it, no description. */}
      <div className="space-y-4">
        <Button asChild variant="outline" className="gap-1.5">
          <Link href={stylesHref} data-testid="style-set-back">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Styles
          </Link>
        </Button>
        <h1 className="font-heading text-3xl font-semibold text-foreground">New style set</h1>
      </div>
      <StepStrip current={step} />

      {loadError && (roundId || reelId) && (
        <div role="alert" className="mx-auto flex w-full max-w-[1060px] flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-5 font-sans text-sm text-foreground">
          <span>{loadError}</span>
          <button type="button" onClick={backToStart} className="font-medium text-primary hover:underline">Start a new round</button>
        </div>
      )}

      {step === 1 && !loadError && (
        <StartStep
          reelHref={`${stylesHref}${LEARN_REELS_HASH}`}
          busy={busy}
          onContinue={(input) => void start(input)}
          loadStartInfo={loadStartInfo}
          loadTrends={loadTrends}
          reel={{ loadInfo: loadReelInfo, onStart: (links) => void startReel(links), onOpenRound: openReel }}
          templates={providerKind === 'api' && role === 'staff' ? { workspaceId } : undefined}
          approvalsHref={`/w/${workspaceId}/approvals`}
        />
      )}
      {reelId && !loadError && !reelRound && (
        <div className="mx-auto w-full max-w-[1060px] rounded-lg border border-border bg-card p-6 font-sans text-sm text-muted-foreground" role="status">Loading the round…</div>
      )}
      {reelStopped && reelRound && (
        <div role="alert" className="mx-auto flex w-full max-w-[1060px] flex-col gap-3 rounded-lg border border-border bg-card p-6 font-sans text-sm text-foreground" data-testid="reel-round-stopped">
          <span className="text-base font-semibold">This round stopped</span>
          <span className="text-muted-foreground">{reelRound.error || 'This round stopped.'}</span>
          <div className="flex flex-wrap gap-4">
            <Button kind="link" className="h-auto text-primary" onClick={backToStart}>Start a new round</Button>
            <Link href={stylesHref} className="font-medium text-primary hover:underline">Back to Styles</Link>
          </div>
        </div>
      )}
      {reelRound && !reelStopped && <ReelRound round={reelRound} onSelect={setReelPicked} onRevise={reviseReel} />}
      <ReelSaveDialog look={reelPicked} busy={busy} onClose={() => setReelPicked(null)} onSave={(input) => void saveReel(input)} />
      {stopped && round && (
        <div role="alert" className="mx-auto flex w-full max-w-[1060px] flex-col gap-3 rounded-lg border border-border bg-card p-6 font-sans text-sm text-foreground" data-testid="style-round-stopped">
          <span className="text-base font-semibold">This round stopped</span>
          <span className="text-muted-foreground">{round.error || 'This round stopped.'}</span>
          <div className="flex flex-wrap gap-4">
            <button type="button" onClick={backToStart} className="font-medium text-primary hover:underline">Start a new round</button>
            <Link href={stylesHref} className="font-medium text-primary hover:underline">Back to Styles</Link>
          </div>
        </div>
      )}
      {!stopped && !reelId && round && waitingOnPaint && (
        <ReadingStep round={round} busy={busy} onBack={() => void backFromReading()} onApprove={(picks) => void approve(picks)} />
      )}
      {step === 2 && !reelId && !round && !loadError && (
        <div className="mx-auto w-full max-w-[1060px] rounded-lg border border-border bg-card p-6 font-sans text-sm text-muted-foreground" role="status">Loading the round…</div>
      )}
      {!stopped && !reelId && round && !waitingOnPaint && (
        <CustomiseStep round={round} busyLetters={retrying} onRetry={(letter) => void retry(letter)} onPick={setPicked} refine={refineActions} />
      )}
      <SaveDialog variation={picked} currentStyleName={currentStyleName} busy={busy} canTag={role === 'staff'} onClose={() => setPicked(null)} onSave={(input) => void save(input)} />
    </div>
  )
}

'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Loader2, Pause, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import type { ReelLookView, ReelRoundView } from '@/lib/brand/reel-style-round-contract'
import { REEL_LOOK_LETTERS, REEL_LOOK_MAX_VERSION, REEL_SAMPLE_SECONDS } from '@/lib/brand/reel-style-round-contract'

const clock = (s: number) => `0:${String(s).padStart(2, '0')}`
import { readyLooks } from '@/lib/brand/reel-round-client'
import { REEL_FRAME, REEL_SAFE_RECT } from '@/lib/clip-reel/reel-safe-zone'
import { styleRoundEtaLabel } from '@/lib/brand/style-set-generator'
import { UNSAVED_LOOK_NOTE } from '@/lib/brand/style-generation-contract'

/**
 * ENG-1563 / ENG-1855 — a reel round after Start (Fish's ENG-1557 design, pick A, 28 Oct). While the
 * round reads and renders: the steps, the example and the three looks filling in. Once done: the
 * three looks in a row, "What we learned" from the example (and what was left out on purpose), the
 * open look with its sample player, its stills, Instagram's safe zone on a switch, any after-render
 * warning, "Fix with a note" (up to version 3), and "Select Style".
 */
export function ReelRound({ round, onSelect, onRevise }: {
  round: ReelRoundView
  onSelect: (look: ReelLookView) => void
  /** ENG-1855 — fix a finished look with a typed note. Resolves once the new version is queued. */
  onRevise?: (look: ReelLookView, note: string) => Promise<void>
}) {
  return round.stage === 'done' || round.status !== 'running'
    ? <ReelCompare round={round} onSelect={onSelect} onRevise={onRevise} />
    : <ReelMaking round={round} />
}

const SCREEN_NAMES: Record<string, string> = { reel_title: 'title', reel_name_card: 'name card', reel_photo: 'photo page', reel_two_up: 'two-up page', reel_end: 'end card' }

/** ENG-1855 — what the reader learned from the example, in plain words, and what it left out. */
function Learned({ round }: { round: ReelRoundView }) {
  if (!round.learned?.length && !round.leftOut?.length) return null
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-5" data-testid="reel-learned">
      <h3 className="type-label-md m-0 font-semibold text-foreground">What we learned from the example</h3>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
        {round.learned.map((line) => <li key={line} className="type-body-sm text-foreground">{line}</li>)}
      </ul>
      {round.leftOut.length > 0 && <p className="type-body-sm m-0 text-muted-foreground">Left out on purpose: {round.leftOut.join('; ')}.</p>}
      {round.madeByUs.length > 0 && <p className="type-body-sm m-0 text-muted-foreground">Made by us, because the example has none: {round.madeByUs.map((p) => SCREEN_NAMES[p] ?? p).join(', ')}. Check them in the samples.</p>}
      {round.onStock && <p className="type-body-sm m-0 text-muted-foreground">The samples play on stock footage: this brand has no kept clip yet.</p>}
    </section>
  )
}

const still = (look: ReelLookView, role: 'opening' | 'middle' | 'end') => look.sample.stills.find((item) => item.role === role)?.url ?? null

function ReelMaking({ round }: { round: ReelRoundView }) {
  const ready = readyLooks(round)
  // Before the looks exist (still watching the example) the round will make all three (review: it said 1).
  const total = Math.max(REEL_LOOK_LETTERS.length, round.looks.length)
  const read = round.examples.filter((example) => !example.error).length
  const steps: Array<{ label: string; state: 'done' | 'now' | 'next' }> = [
    { label: round.stage === 'reading' ? 'Watching your example reel' : read ? 'Watched your example reel' : 'Could not read the example', state: round.stage === 'reading' ? 'now' : 'done' },
    { label: round.stage === 'reading' || round.stage === 'planning' ? `Making ${total} looks` : `Made ${total} looks`, state: round.stage === 'planning' ? 'now' : round.stage === 'reading' ? 'next' : 'done' },
    { label: `Rendering on ${round.onStock ? 'stock footage' : 'your clip'}: ${ready} of ${total}`, state: round.stage === 'rendering' ? 'now' : 'next' },
  ]
  return (
    <div className="mx-auto flex w-full max-w-[1060px] flex-col gap-5" data-testid="reel-making">
      <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="type-title-md m-0 text-foreground">Making {total} reel looks</h2>
        <span className="flex-1" />
        <span className="block h-1.5 w-[120px] overflow-hidden rounded-pill bg-border" aria-hidden="true">
          <span className="block h-full bg-foreground transition-[width]" style={{ width: `${(ready / total) * 100}%` }} />
        </span>
        <span className="type-label-md text-foreground">{ready} of {total} ready</span>
        {round.eta && <span className="type-body-sm text-muted-foreground">{styleRoundEtaLabel(round.eta.secondsLeft)} · you can leave this page</span>}
      </div>
      <div className="flex flex-wrap gap-6">
        <section className="flex min-w-0 flex-[1_1_280px] flex-col gap-3.5 rounded-lg border border-border bg-card p-5">
          <ul className="m-0 flex list-none flex-col gap-3.5 p-0">
            {steps.map((step) => (
              <li key={step.label} className={cn('type-label-md flex items-center gap-2.5', step.state === 'next' ? 'text-muted-foreground' : 'text-foreground')}>
                {step.state === 'done' && <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-pill bg-foreground text-background"><Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" /></span>}
                {step.state === 'now' && <Loader2 className="h-[22px] w-[22px] animate-spin p-1 motion-reduce:animate-none" aria-hidden="true" />}
                {step.state === 'next' && <span className="h-[22px] w-[22px] rounded-pill border-[1.5px] border-input" aria-hidden="true" />}
                {step.label}
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-1.5 border-t border-border pt-3">
            <span className="type-label-sm font-semibold text-foreground">Your example</span>
            {round.examples.map((example) => (
              <span key={example.url} className={cn('type-caption break-all', example.error ? 'text-destructive' : 'text-muted-foreground')}>
                {example.url.replace(/^https?:\/\/(www\.)?/, '')}{example.error ? ` · ${example.error}` : ''}
              </span>
            ))}
          </div>
        </section>
        <div className="grid min-w-0 flex-[999_1_560px] grid-cols-3 gap-3">
          {round.looks.map((look) => {
            const cover = still(look, 'middle') ?? still(look, 'opening')
            return (
              <div key={look.letter} className="flex min-w-0 flex-col gap-1.5" data-testid={`reel-slot-${look.letter}`}>
                {look.status === 'ready' && cover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={cover} alt="" className="block aspect-[9/16] w-full rounded-md border border-border object-cover" />
                ) : (
                  <span className="type-caption flex aspect-[9/16] w-full items-center justify-center rounded-md border border-dashed border-input bg-background text-center text-muted-foreground">
                    {look.status === 'failed' ? (look.error ?? 'Didn’t render. Not charged.') : look.status === 'painting' ? 'Rendering' : 'Waiting'}
                  </span>
                )}
                <span className={cn('type-label-sm font-semibold', look.status === 'ready' ? 'text-foreground' : 'text-muted-foreground')}>{look.name || `Look ${look.letter}`}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function ReelCompare({ round, onSelect, onRevise }: { round: ReelRoundView; onSelect: (look: ReelLookView) => void; onRevise?: (look: ReelLookView, note: string) => Promise<void> }) {
  const firstReady = round.looks.find((look) => look.status === 'ready')?.letter ?? round.looks[0]?.letter
  const [open, setOpen] = useState(firstReady)
  const look = round.looks.find((item) => item.letter === open) ?? round.looks[0]
  const [safe, setSafe] = useState(false)

  return (
    <div className="mx-auto flex w-full max-w-[1060px] flex-col gap-5" data-testid="reel-compare">
      <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="type-title-md m-0 text-foreground">Pick the look closest to what you want</h2>
        <span className="flex-1" />
        <span className="type-label-md text-foreground">{readyLooks(round)} of {round.looks.length} ready</span>
      </div>
      {/* ENG-2419 — unsaved looks are removed 30 days after the round's last activity. */}
      {round.looks.some((item) => !item.adoptedStyleId && !item.removed) && (
        <p className="m-0 type-body-sm text-muted-foreground" data-testid="unsaved-letter-note">{UNSAVED_LOOK_NOTE}</p>
      )}
      {/* A round that ended with no look to pick says why (for example, a charge being checked). */}
      {readyLooks(round) === 0 && round.error && <p className="m-0 type-body-sm text-muted-foreground" data-testid="reel-round-error">{round.error}</p>}
      <Learned round={round} />
      <div role="radiogroup" aria-label="Reel looks" className="grid grid-cols-3 gap-3.5">
        {round.looks.map((item) => {
          const on = item.letter === look?.letter
          const cover = still(item, 'middle') ?? still(item, 'opening')
          const ready = item.status === 'ready' && cover
          return (
            <div key={item.letter} className="flex min-w-0 flex-col gap-1.5">
              <Button
                variant="ghost"
                role="radio"
                aria-checked={on}
                aria-label={item.name || `Look ${item.letter}`}
                disabled={!ready}
                onClick={() => setOpen(item.letter)}
                className={cn(
                  'relative block aspect-[9/16] h-auto w-full overflow-hidden rounded-md border bg-foreground p-0 hover:bg-foreground disabled:opacity-100',
                  on ? 'border-primary ring-[3px] ring-primary/15' : 'border-border',
                )}
                data-testid={`reel-look-${item.letter}`}
              >
                {ready ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={cover} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="type-caption flex h-full w-full items-center justify-center whitespace-normal bg-background p-3 text-center text-muted-foreground">
                    {item.error ?? 'Didn’t render. Not charged.'}
                  </span>
                )}
              </Button>
              <span className={cn('type-label-sm font-semibold', on ? 'text-primary' : 'text-foreground')}>{item.name || `Look ${item.letter}`}{item.version > 1 ? ` · version ${item.version}` : ''}</span>
              <span className="type-caption text-muted-foreground">{item.axis}</span>
            </div>
          )
        })}
      </div>

      {look && look.status === 'ready' && (
        <section aria-label={look.name} className="flex flex-col gap-5 rounded-lg border border-border bg-card p-6" data-testid="reel-open-look">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <h3 className="type-title-md m-0 text-lg text-foreground">{look.name}</h3>
            <Button kind="primary" onClick={() => onSelect(look)} data-testid="reel-select">Select Style</Button>
          </div>
          <div className="flex flex-wrap gap-6">
            <ReelPlayer key={look.letter} look={look} safe={safe} />
            <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-3.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="type-label-md font-semibold text-foreground">Stills</span>
                <span className="flex-1" />
                <label className="type-label-md inline-flex cursor-pointer items-center gap-2 text-foreground">
                  <Switch checked={safe} onCheckedChange={setSafe} data-testid="reel-safe-zone" />
                  Show Instagram&rsquo;s safe zone
                </label>
              </div>
              <div className="grid max-w-[420px] grid-cols-3 gap-3">
                {look.sample.stills.map((item) => (
                  <figure key={item.role} className="m-0 flex min-w-0 flex-col gap-1">
                    <span className="relative block aspect-[9/16] w-full overflow-hidden rounded-md border border-border bg-foreground">
                      {item.url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.url} alt={`${look.name}, ${item.role}`} className="h-full w-full object-cover" />
                      )}
                      {safe && <SafeZone />}
                    </span>
                    <figcaption className="type-caption capitalize text-muted-foreground">{item.role}</figcaption>
                  </figure>
                ))}
              </div>
              {look.note && <p className="type-body-sm m-0 text-muted-foreground" data-testid="reel-look-note">Version {look.version}, fixed with: “{look.note}”</p>}
              {look.notice && <p className="type-body-sm m-0 text-muted-foreground" role="status" data-testid="reel-look-notice">{look.notice}</p>}
              {onRevise && <NoteFix key={look.letter} look={look} onRevise={onRevise} />}
              {look.checks.notes.length > 0 && (
                <div role="status" className="type-body-sm flex gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2.5 text-foreground" data-testid="reel-check-notes">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                  <span>{look.checks.notes.join(' ')}</span>
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

/** ENG-1855 — "Fix with a note": a new version of this look, up to version 3. */
function NoteFix({ look, onRevise }: { look: ReelLookView; onRevise: (look: ReelLookView, note: string) => Promise<void> }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (look.version >= REEL_LOOK_MAX_VERSION) return <p className="type-caption m-0 text-muted-foreground">This look has been fixed twice. Save it, or start a new round.</p>
  async function send() {
    setBusy(true)
    setError(null)
    try {
      await onRevise(look, note.trim())
      setNote('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That change could not be made.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex max-w-[420px] flex-col gap-2" data-testid="reel-note-fix">
      <label htmlFor={`note-${look.letter}`} className="type-label-md font-semibold text-foreground">Fix with a note</label>
      <textarea
        id={`note-${look.letter}`}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        rows={2}
        placeholder="Move the headline higher and make it bigger"
        className="type-body-sm rounded-md border border-input bg-background px-3 py-2 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex items-center gap-3">
        <Button kind="secondary" className="h-9" disabled={busy || note.trim().length < 3} onClick={() => void send()} data-testid="reel-note-send">
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          Make the change
        </Button>
        <span className="type-caption text-muted-foreground">Makes version {look.version + 1}. Charged like a redo.</span>
      </div>
      {error && <p className="type-caption m-0 text-destructive" role="alert">{error}</p>}
    </div>
  )
}

/** Instagram's reel safe area (`REEL_SAFE_RECT`): the rest is shaded, the area itself dashed. */
function SafeZone() {
  const x = (REEL_SAFE_RECT.x / REEL_FRAME.width) * 100
  const y = (REEL_SAFE_RECT.y / REEL_FRAME.height) * 100
  const w = (REEL_SAFE_RECT.width / REEL_FRAME.width) * 100
  const h = (REEL_SAFE_RECT.height / REEL_FRAME.height) * 100
  const shade = 'absolute bg-foreground/50'
  return (
    <span className="pointer-events-none absolute inset-0" aria-hidden="true" data-testid="reel-safe-overlay">
      <span className={shade} style={{ left: 0, top: 0, width: '100%', height: `${y}%` }} />
      <span className={shade} style={{ left: 0, top: `${y + h}%`, width: '100%', height: `${100 - y - h}%` }} />
      <span className={shade} style={{ left: 0, top: `${y}%`, width: `${x}%`, height: `${h}%` }} />
      <span className={shade} style={{ left: `${x + w}%`, top: `${y}%`, width: `${100 - x - w}%`, height: `${h}%` }} />
      <span className="absolute border-[1.5px] border-dashed border-card" style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }} />
    </span>
  )
}

/**
 * The look's sample: the engine's 8 s tall reel (or its 6 s wide version) in a player. Before the
 * reel files exist (and in the sample provider) the three stills step through in its place.
 */
function ReelPlayer({ look, safe }: { look: ReelLookView; safe: boolean }) {
  const [wide, setWide] = useState(false)
  const src = wide ? look.sample.wide : look.sample.tall
  const stills = look.sample.stills.map((item) => item.url).filter((url): url is string => Boolean(url))
  const seconds = wide ? REEL_SAMPLE_SECONDS.wide : REEL_SAMPLE_SECONDS.tall
  const [tick, setTick] = useState(0)
  const [playing, setPlaying] = useState(false)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const total = seconds * 2

  useEffect(() => () => { if (timer.current) clearInterval(timer.current) }, [])
  function stop() {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    setPlaying(false)
  }
  function play() {
    stop()
    let count = 0
    setTick(0)
    setPlaying(true)
    timer.current = setInterval(() => {
      count += 1
      setTick(Math.min(count, total))
      if (count >= total) stop()
    }, 500)
  }
  const frame = stills[Math.min(stills.length - 1, Math.floor((tick / total) * stills.length))] ?? stills[0]

  return (
    <div className="flex w-[240px] max-w-full shrink-0 flex-col gap-2">
      <span className="relative block aspect-[9/16] w-full overflow-hidden rounded-lg border border-border bg-foreground">
        {src ? (
          <video key={src} src={src} poster={stills[0]} controls playsInline className="h-full w-full object-cover" data-testid="reel-video" />
        ) : (
          <>
            {frame && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={frame} alt={`${look.name} sample`} className="h-full w-full object-cover" />
            )}
            <Button
              kind="icon-light"
              aria-label={playing ? 'Pause' : 'Play the sample'}
              onClick={() => (playing ? stop() : play())}
              className={cn('absolute left-1/2 top-1/2 size-12 -translate-x-1/2 -translate-y-1/2 shadow-md', playing && 'opacity-40')}
              data-testid="reel-play"
            >
              {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </Button>
            <span className="absolute inset-x-0 bottom-0 h-1 bg-card/30" aria-hidden="true">
              <span className="block h-full bg-card" style={{ width: `${(tick / total) * 100}%` }} />
            </span>
            <span className="type-micro absolute bottom-2.5 left-2 rounded-sm bg-foreground/75 px-1.5 py-0.5 font-semibold text-background">
              {clock(Math.min(seconds, Math.round((tick / total) * seconds)))} / {clock(seconds)}
            </span>
          </>
        )}
        {safe && <SafeZone />}
      </span>
      {look.sample.wide && (
        <Button kind="ghost" className="h-8 self-start px-0 underline underline-offset-2 hover:bg-transparent" onClick={() => { stop(); setTick(0); setWide((prev) => !prev) }} data-testid="reel-wide-toggle">
          {wide ? `Back to the tall sample · ${REEL_SAMPLE_SECONDS.tall} s` : `Play the wide sample · ${REEL_SAMPLE_SECONDS.wide} s`}
        </Button>
      )}
    </div>
  )
}

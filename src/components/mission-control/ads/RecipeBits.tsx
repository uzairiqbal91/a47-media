import { ImageOff } from 'lucide-react'
import { RECIPE_APPROVAL_LABELS, type RecipeApproval, type RecipeLines } from '@/lib/ads/ad-library-recipe-review'
import { cn } from '@/lib/utils'

/**
 * ENG-1942 / ENG-2019 — recipe pieces shared by the staff Ads page and the Recipe check tab:
 * the approval badge, one frame per shot, the timeline strip, the beat table and the recipe's lines.
 * Server components. Frame URLs are signed, expiring links made on the server.
 */

type Obj = Record<string, unknown>
const asObj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const asText = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const asNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const asList = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => Boolean(x) && typeof x === 'object') : [])
export const fmtSec = (v: unknown) => (typeof v === 'number' ? `${Math.round(v * 10) / 10}s` : '–')

const TAG_CLASS = 'inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-medium'
const APPROVAL_CLASS: Record<RecipeApproval, string> = {
  kept: 'bg-success/10 text-success',
  fix: 'bg-warning/15 text-foreground',
  drop: 'bg-destructive/10 text-destructive',
  stale: 'bg-warning/15 text-foreground',
  none: 'border text-muted-foreground',
}

/** Kept / Fix / Drop / Check again / Not checked. */
export function RecipeApprovalBadge({ approval }: { approval: RecipeApproval }) {
  return (
    <span className={cn(TAG_CLASS, APPROVAL_CLASS[approval])} data-testid="recipe-approval">
      {RECIPE_APPROVAL_LABELS[approval]}
    </span>
  )
}

function Frame({ url, label, className }: { url: string | null; label: string; className?: string }) {
  if (!url) {
    return (
      <div className={cn('grid place-items-center rounded-sm bg-muted text-muted-foreground', className)} aria-label={`${label}: no frame`}>
        <ImageOff className="size-4" aria-hidden="true" />
      </div>
    )
  }
  // Signed links to a private bucket: next/image would cache them past their expiry.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={label} loading="lazy" className={cn('rounded-sm bg-muted object-cover', className)} />
}

/** One frame per shot (or image), with the recipe's shot under it. */
export function ShotStrip({ recipe, urls }: { recipe: Obj; urls: Map<string, string> }) {
  const isVideo = recipe.kind === 'video' || asList(recipe.shots).length > 0
  const items = isVideo ? asList(recipe.shots) : asList(recipe.frames)
  const howToMake = new Map(asList(recipe.howToMake).map((h) => [h.n, asText(h.with)]))
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No shots in this recipe.</p>
  return (
    <ol className="flex gap-3 overflow-x-auto pb-2" aria-label={isVideo ? 'Shots' : 'Images'}>
      {items.map((s, i) => {
        const n = asNum(s.n) ?? i + 1
        const frame = asText(s.frame)
        return (
          <li key={n} className="w-28 shrink-0 space-y-1 text-xs sm:w-32" data-testid={`shot-${n}`}>
            <Frame url={frame ? (urls.get(frame) ?? null) : null} label={`${isVideo ? 'Shot' : 'Image'} ${n}`} className="aspect-[9/16] w-full" />
            <p className="tabular-nums text-muted-foreground">
              {n}. {isVideo ? `${fmtSec(s.startSec)}–${fmtSec(s.endSec)}` : 'Image'}
              {asText(s.camera) ? ` · ${s.camera}` : ''}
            </p>
            <p className="text-foreground line-clamp-4">{asText(s.shows) ?? asText(s.layout) ?? '–'}</p>
            {howToMake.get(n) && <p className="text-muted-foreground">→ {howToMake.get(n)}</p>}
          </li>
        )
      })}
    </ol>
  )
}

interface Seg {
  start: number
  end: number
  label: string
  title?: string
  tone?: string
}

/** Greedy lanes, so overlapping pieces (on-screen captions) sit on separate lines. */
function lanes(segs: Seg[]): Seg[][] {
  const out: Seg[][] = []
  for (const s of [...segs].sort((a, b) => a.start - b.start)) {
    const lane = out.find((l) => l[l.length - 1].end <= s.start + 0.01)
    if (lane) lane.push(s)
    else out.push([s])
  }
  return out.length ? out : [[]]
}

const BEAT_TONE: Record<string, string> = {
  hook: 'bg-primary/10',
  problem: 'bg-destructive/10',
  demo: 'bg-success/10',
  proof: 'bg-success/10',
  offer: 'bg-warning/15',
  cta: 'bg-warning/15',
}

function Track({ label, hint, segs, length, dashed }: { label: string; hint: string; segs: Seg[]; length: number; dashed?: boolean }) {
  const rows = lanes(segs)
  return (
    <div className="contents">
      <div className="text-xs leading-tight text-muted-foreground">
        <span className="block font-medium text-foreground">{label}</span>
        {hint}
      </div>
      <div className="relative rounded-sm bg-muted/60" style={{ height: `${rows.length * 22 + 4}px` }}>
        {rows.flatMap((row, lane) =>
          row.map((s, i) => {
            const left = (Math.max(0, s.start) / length) * 100
            const width = Math.max(1.5, ((Math.min(length, s.end) - Math.max(0, s.start)) / length) * 100)
            return (
              <span
                key={`${lane}-${i}`}
                title={s.title ?? s.label}
                className={cn(
                  'absolute h-[18px] overflow-hidden text-ellipsis whitespace-nowrap rounded-sm border bg-card px-1 text-xs leading-4 text-foreground',
                  dashed && 'border-dashed',
                  s.tone,
                )}
                style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%`, top: `${lane * 22 + 2}px` }}
              >
                {s.label}
              </span>
            )
          }),
        )}
      </div>
    </div>
  )
}

const timed = (items: Obj[], key: string, length: number): Seg[] =>
  items.flatMap((x) => {
    const start = asNum(x.startSec)
    const text = asText(x[key])
    if (start == null || !text) return []
    const end = asNum(x.endSec)
    return [{ start, end: end != null && end > start ? end : Math.min(length, start + 1), label: text }]
  })

/** The timeline strip: shots, beats, what was said, on-screen text and our script, on one time axis. */
export function RecipeTimeline({ recipe, lines }: { recipe: Obj; lines?: RecipeLines }) {
  const length = asNum(recipe.lengthSeconds)
  if (recipe.kind !== 'video' || !length) return <p className="text-sm text-muted-foreground">No timeline: this ad is a still or slideshow.</p>
  const ours = lines ?? { script: asList(asObj(recipe.ourVersion).script), onScreen: [] }
  const shots: Seg[] = asList(recipe.shots).map((s, i) => ({
    start: asNum(s.startSec) ?? 0,
    end: asNum(s.endSec) ?? length,
    label: String(asNum(s.n) ?? i + 1),
    title: `Shot ${asNum(s.n) ?? i + 1}: ${asText(s.shows) ?? ''}`,
  }))
  const beats: Seg[] = asList(asObj(recipe.structure).beats).flatMap((b) => {
    const start = asNum(b.startSec)
    const end = asNum(b.endSec)
    const job = asText(b.job)
    return start == null || end == null || !job ? [] : [{ start, end, label: job, tone: BEAT_TONE[job] }]
  })
  const ticks = Array.from({ length: Math.floor(length / 2) + 1 }, (_, i) => i * 2)
  return (
    <div className="overflow-x-auto" data-testid="recipe-timeline">
      <div className="grid min-w-[600px] grid-cols-[96px_minmax(480px,1fr)] items-center gap-x-2.5 gap-y-1.5 pr-3">
        <span />
        <div className="relative h-3.5 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2" style={{ left: `${(t / length) * 100}%` }}>
              {t}s
            </span>
          ))}
        </div>
        <Track label="Shots" hint="cuts" segs={shots} length={length} />
        <Track label="Beats" hint="story" segs={beats} length={length} />
        <Track label="Said" hint="their words" segs={timed(asList(recipe.transcript), 'text', length)} length={length} />
        <Track label="On screen" hint="their text" segs={timed(asList(recipe.onScreenText), 'text', length)} length={length} />
        <Track label="Our script" hint="our version" segs={timed(ours.script as unknown as Obj[], 'line', length)} length={length} dashed />
      </div>
    </div>
  )
}

/** One row per story beat: when, the shots in it, what was said and what was written. */
export function BeatTable({ recipe }: { recipe: Obj }) {
  const beats = asList(asObj(recipe.structure).beats)
  if (beats.length === 0) return <p className="text-sm text-muted-foreground">No story beats in this recipe.</p>
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' || typeof x === 'number') : [])
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-sm" data-testid="beat-table">
        <thead>
          <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th className="px-2 py-1.5 font-medium">Beat</th>
            <th className="px-2 py-1.5 font-medium">Time</th>
            <th className="px-2 py-1.5 font-medium">Shots</th>
            <th className="px-2 py-1.5 font-medium">Said</th>
            <th className="px-2 py-1.5 font-medium">On screen</th>
          </tr>
        </thead>
        <tbody>
          {beats.map((b, i) => (
            <tr key={i} className="border-b align-top last:border-0">
              <td className="px-2 py-1.5 font-medium capitalize text-foreground">{asText(b.job) ?? '–'}</td>
              <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-muted-foreground">
                {fmtSec(b.startSec)}–{fmtSec(b.endSec)}
              </td>
              <td className="px-2 py-1.5 tabular-nums text-foreground">{list(b.shots).join(', ') || '–'}</td>
              <td className="px-2 py-1.5 text-foreground">{list(b.said).join(' ') || '–'}</td>
              <td className="px-2 py-1.5 text-foreground">{list(b.onScreen).join(' · ') || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The recipe's "our version" lines, read only. */
export function RecipeLinesView({ lines }: { lines: RecipeLines }) {
  const rows: Array<[string, React.ReactNode]> = [
    ['Hook', lines.hook],
    ['Problem', lines.problem],
    ['CTA', lines.cta],
  ]
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="break-words text-foreground">{v ?? '–'}</dd>
          </div>
        ))}
      </dl>
      {lines.script.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium text-foreground">Script</h3>
          <ul className="space-y-1">
            {lines.script.map((l, i) => (
              <li key={i} className="break-words">
                <span className="tabular-nums text-muted-foreground">{fmtSec(l.startSec)}</span> {l.line}
              </li>
            ))}
          </ul>
        </div>
      )}
      {lines.onScreen.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium text-foreground">On-screen text</h3>
          <ul className="space-y-1">
            {lines.onScreen.map((l, i) => (
              <li key={i} className="break-words">
                <span className="tabular-nums text-muted-foreground">{fmtSec(l.startSec)}</span> {l.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

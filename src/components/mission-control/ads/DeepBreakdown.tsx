import { ExternalLink } from 'lucide-react'
import {
  AD_KIND_LABELS,
  asList,
  asNum,
  asObj,
  asStrings,
  asText,
  sourcesOf,
  withConfidence,
  type AdDeepRow,
  type AdDeepSource,
} from '@/lib/ads/ad-deep-breakdown'
import { cn } from '@/lib/utils'

/**
 * ENG-2480 parts 5–6 — the deep breakdown on an ad's page (ENG-2008 item 5): the video, cultural
 * references with their web sources, the visuals, the sound, what was said, and a summary. Server
 * component. Web text is outside data: shown as text and plain links (no referrer), never as HTML.
 */

const KINDS = AD_KIND_LABELS as Record<string, string>
const sec = (v: unknown) => {
  const n = asNum(v)
  return n == null ? '' : `${n.toFixed(1)}s`
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  )
}

function Facts({ items }: { items: Array<[string, React.ReactNode]> }) {
  const shown = items.filter(([, v]) => v != null && v !== '')
  if (shown.length === 0) return <p className="text-sm text-muted-foreground">Nothing found.</p>
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
      {shown.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-foreground break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function Sources({ sources }: { sources: AdDeepSource[] }) {
  if (sources.length === 0) return null
  return (
    <ul className="mt-1 space-y-0.5 text-xs">
      {sources.map((s, i) => (
        <li key={`${i}:${s.url}`}>
          <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground break-all">
            {s.title ?? new URL(s.url).hostname} <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  )
}

const judged = (o: Record<string, unknown>, text: string | null) =>
  text ? `${withConfidence(text, o.confidence)}${asText(o.why) ? ` — ${asText(o.why)}` : ''}` : null

export function DeepBreakdown({ row }: { row: AdDeepRow | null }) {
  if (!row) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="deep-breakdown-none">
        No deep breakdown yet. New ads get one when they are pulled in; older ads get one in the next back-fill.
      </p>
    )
  }
  const b = row.breakdown
  const kind = asObj(b.kind)
  const tone = asObj(b.tone)
  const humour = asObj(b.humour)
  const v = asObj(b.visuals)
  const product = asObj(v.product)
  const sound = asObj(b.sound)
  const music = asObj(sound.music)
  const song = asObj(sound.song)
  const trend = asObj(sound.trend)
  const kindText = asText(kind.main) ? [KINDS[String(kind.main)] ?? String(kind.main), ...asStrings(kind.also).map((k) => KINDS[k] ?? k)].join(' + ') : null
  const transcript = asList(b.transcript)
  const refs = asList(b.culturalRefs)

  return (
    <div className="space-y-6" data-testid="deep-breakdown">
      <Group title="Summary">
        {asText(b.whyItWorks) && <p className="text-sm text-foreground">{asText(b.whyItWorks)}</p>}
        {asStrings(b.whatToKeep).length > 0 && (
          <div>
            <p className="text-sm font-medium text-foreground">What to keep if we remake it</p>
            <ul className="list-disc pl-5 text-sm text-foreground" data-testid="deep-keep">
              {asStrings(b.whatToKeep).map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          </div>
        )}
      </Group>

      <Group title="The video">
        <Facts
          items={[
            ['Ad type', judged(kind, kindText)],
            ['Tone', judged(tone, asText(tone.mood) ? `${tone.mood}${asText(tone.arc) ? `. ${tone.arc}` : ''}` : null)],
            ['Humour', humour.present === true ? judged(humour, asStrings(humour.types).join(', ') || 'Yes') : 'None'],
            ['Who it’s for', asText(asObj(b.audience).who)],
            ['How it persuades', asStrings(asObj(b.persuasion).methods).join(', ') || null],
            ['Caption style', asText(asObj(b.captionStyle).style)],
          ]}
        />
        {asList(b.beats).length > 0 && (
          <ol className="space-y-1 text-sm">
            {asList(b.beats).map((beat, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">
                  {sec(beat.startSec)}–{sec(beat.endSec)}
                </span>
                <span>
                  <span className="font-medium">{asText(beat.beat)}</span>
                  {asText(beat.what) ? `: ${asText(beat.what)}` : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Group>

      <Group title="Cultural references">
        {refs.length === 0 ? (
          <p className="text-sm text-muted-foreground">None found.</p>
        ) : (
          <ul className="space-y-3 text-sm" data-testid="deep-refs">
            {refs.map((r, i) => (
              <li key={i}>
                <p className="font-medium text-foreground">
                  {asText(r.ref)} <span className="font-normal text-muted-foreground">({asText(r.type)})</span>
                </p>
                {asText(r.meaning) && <p>{withConfidence(asText(r.meaning), r.confidence)}</p>}
                {asText(r.whyItWorks) && <p className="text-muted-foreground">Why it works: {asText(r.whyItWorks)}</p>}
                {asText(r.webMeaning) && <p className="text-muted-foreground">From the web: {asText(r.webMeaning)}</p>}
                {r.webStatus === 'not found' && <p className="text-muted-foreground">The web search found nothing reliable on this.</p>}
                <Sources sources={sourcesOf(r.sources)} />
              </li>
            ))}
          </ul>
        )}
      </Group>

      <Group title="Visuals">
        <Facts
          items={[
            ['First frame', asText(asObj(v.firstFrame).what) ? `${asText(asObj(v.firstFrame).what)}${asText(asObj(v.firstFrame).whyItStops) ? ` Why it stops the scroll: ${asText(asObj(v.firstFrame).whyItStops)}` : ''}` : null],
            ['Camera', asText(v.camera)],
            ['Lighting and colour', asText(v.lighting)],
            ['Setting and props', asText(v.setting)],
            ['People', asText(v.people)],
            [
              'Product on screen',
              asText(product.how)
                ? `${asText(product.how)}${asNum(product.firstSec) != null ? `, first at ${sec(product.firstSec)}` : ''}${asNum(product.screenTimeSec) != null ? `, ${sec(product.screenTimeSec)} in all` : ''}${product.logoReadable === true ? ', logo readable' : product.logoReadable === false ? ', logo not readable' : ''}`
                : null,
            ],
            ['Editing', asText(v.editing)],
            ['On-screen text', asText(v.onScreenText)],
            ['Effects', asText(v.effects)],
            ['Visual references', asList(v.visualRefs).map((x) => `${asText(x.ref)}${asText(x.signals) ? ` (${asText(x.signals)})` : ''}`).join('; ') || null],
          ]}
        />
      </Group>

      <Group title="Sound, in detail">
        <Facts
          items={[
            [
              'Song',
              asText(song.title)
                ? `Probably: ${asText(song.title)}${asText(song.artist) ? ` by ${asText(song.artist)}` : ''} (AI-found, not confirmed: a lyrics page has the heard line)`
                : song.status === 'Not found'
                  ? 'Not found from the sung words.'
                  : null,
            ],
            ['Music', [asText(music.genre), asText(music.mood), asText(music.tempo), asText(music.vocals) ? `vocals: ${asText(music.vocals)}` : null].filter(Boolean).join(' · ') || null],
            ['Energy', asText(music.energyArc)],
            ['Meaning', asText(sound.meaning)],
            ['The TikTok sound’s trend', asText(trend.meaning) ?? (trend.status === 'Not found' ? 'The web search found nothing reliable.' : null)],
            ['Sync', asText(sound.sync)],
            ['Mix', asText(sound.mix)],
            ['Voiceover', asText(sound.voiceover)],
            ['Sound effects', asStrings(sound.effects).join(', ') || null],
          ]}
        />
        <Sources sources={[...sourcesOf(song.sources), ...sourcesOf(trend.sources)]} />
      </Group>

      <Group title="What was said">
        {transcript.length === 0 ? (
          <p className="text-sm text-muted-foreground">No words heard.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="deep-transcript">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1 pr-2 font-normal">Time</th>
                  <th className="py-1 pr-2 font-normal">Who</th>
                  <th className="py-1 pr-2 font-normal">Words</th>
                  <th className="py-1 font-normal">Job</th>
                </tr>
              </thead>
              <tbody>
                {transcript.map((t, i) => {
                  const off = t.job === 'not relevant'
                  return (
                    <tr key={i} className={cn('border-t align-top', off && 'text-muted-foreground')}>
                      <td className="py-1 pr-2 tabular-nums whitespace-nowrap">{sec(t.startSec)}</td>
                      <td className="py-1 pr-2 whitespace-nowrap">
                        {asText(t.speaker)}
                        <span className="block text-xs text-muted-foreground">
                          {asText(t.role)}
                          {t.layer !== 'spoken' && asText(t.layer) ? ` · ${asText(t.layer)}` : ''}
                        </span>
                      </td>
                      <td className="py-1 pr-2">{asText(t.text)}</td>
                      <td className="py-1">
                        {asText(t.job)}
                        {asStrings(t.flags).length > 0 && <span className="block text-xs text-destructive">{asStrings(t.flags).join(', ')}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Group>

      <p className="text-xs text-muted-foreground">
        Each judgement has a confidence (0–1) and a why. References and songs come from a web search: check the sources before relying on
        them.{row.costUsd != null ? ` This breakdown cost $${row.costUsd.toFixed(3)}.` : ''}
      </p>
    </div>
  )
}

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { CopyableBadge, ScoreBadge, fmtCount, fmtRate } from '@/components/mission-control/ads/AdBits'
import { loadAdBreakdown, loadAdLibrary, signAdFiles, type AdBreakdown } from '@/lib/ads/ad-library-data'
import { scoreAdLibrary } from '@/lib/ads/ad-library-score'
import { AD_MEDIA_LABELS, AD_SOURCE_LABELS } from '@/lib/ads/ad-library-view'
import { cn } from '@/lib/utils'
import { requireStaff } from '../require-staff'

/**
 * `/mission-control/ads/[adId]` — ENG-1883, staff only and read-only: one competitor ad. The stored
 * video or images play through signed links that expire within an hour, made here on the server with
 * the service role; the bucket stays private. Shows the detector labels, the score's signals, the
 * "can we make it?" checks and the ENG-1881 recipe when there is one.
 */
export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const asText = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const asList = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object') : []
const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const sec = (v: unknown) => (typeof v === 'number' ? `${v}s` : '')

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

function Facts({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-foreground break-words">{v ?? '–'}</dd>
        </div>
      ))}
    </dl>
  )
}

function Recipe({ breakdown }: { breakdown: AdBreakdown | null }) {
  if (!breakdown) {
    return <p className="text-sm text-muted-foreground">No recipe yet.</p>
  }
  const r = breakdown.recipe
  const template = asObj(r.template)
  const structure = asObj(r.structure)
  const ours = asObj(r.ourVersion)
  const shots = asList(r.shots)
  const frames = asList(r.frames)
  const transcript = asList(r.transcript)
  const howToMake = new Map(asList(r.howToMake).map((h) => [h.n, asText(h.with)]))
  return (
    <div className="space-y-4 text-sm">
      <Facts
        items={[
          [
            'Template match',
            asText(template.name)
              ? `${template.name} (${breakdown.templateConfidence?.toFixed(2) ?? '?'})${asText(template.why) ? ` — ${template.why}` : ''}`
              : 'No template matched',
          ],
          ['Copy check', breakdown.copyCheckPassed ? 'Passed' : 'Some lines were removed'],
          ['Hook', asText(asObj(structure.hook).what)],
          ['Offer', asText(asObj(structure.offer).what)],
          ['CTA', asText(asObj(structure.cta).what)],
        ]}
      />
      {shots.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium text-foreground">Shots</h3>
          <ol className="space-y-1">
            {shots.map((s, i) => (
              <li key={i} className="text-foreground">
                <span className="tabular-nums text-muted-foreground">
                  {String(s.n ?? i + 1)}. {sec(s.startSec)}–{sec(s.endSec)}
                </span>{' '}
                {asText(s.shows)}
                {asText(s.camera) ? ` · ${s.camera}` : ''}
                {howToMake.get(s.n) ? <span className="text-muted-foreground"> → {howToMake.get(s.n)}</span> : null}
              </li>
            ))}
          </ol>
        </div>
      )}
      {frames.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium text-foreground">Images</h3>
          <ol className="space-y-1">
            {frames.map((f, i) => (
              <li key={i}>
                {String(f.n ?? i + 1)}. {asText(f.layout)}
              </li>
            ))}
          </ol>
        </div>
      )}
      {transcript.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium text-foreground">Transcript</h3>
          <ul className="space-y-1">
            {transcript.map((t, i) => (
              <li key={i}>
                <span className="tabular-nums text-muted-foreground">{sec(t.startSec)}</span> {asText(t.text)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="space-y-1">
        <h3 className="font-medium text-foreground">Our version</h3>
        {asText(ours.oneLiner) && <p>{asText(ours.oneLiner)}</p>}
        {asList(ours.script).length > 0 && (
          <ul className="space-y-1">
            {asList(ours.script).map((l, i) => (
              <li key={i}>
                <span className="tabular-nums text-muted-foreground">{sec(l.startSec)}</span> {asText(l.line)}
              </li>
            ))}
          </ul>
        )}
        {asText(ours.cta) && <p className="text-muted-foreground">CTA: {asText(ours.cta)}</p>}
      </div>
      <details>
        <summary className="cursor-pointer text-muted-foreground">Full summary</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm text-foreground">{breakdown.summary}</pre>
      </details>
    </div>
  )
}

export default async function MissionControlAdDetailPage({ params }: { params: Promise<{ adId: string }> }) {
  await requireStaff('mission-control/ads/detail')

  const { adId } = await params
  if (!UUID_RE.test(adId)) notFound()

  const service = await createServiceClient()
  const [rows, breakdown] = await Promise.all([loadAdLibrary(service), loadAdBreakdown(service, adId)])
  const row = rows.find((r) => r.id === adId)
  if (!row) notFound()

  // Medians come from the whole library, so the detail shows the same score as the list.
  const score = scoreAdLibrary(rows).get(row.id)!
  const urls = await signAdFiles(service, row.storagePaths)
  const files = row.storagePaths.map((p) => ({ path: p, url: urls.get(p) ?? null }))
  const isVideo = row.mediaType === 'VIDEO'
  const labels = row.labels ?? {}
  const hook = asObj(labels.hook)

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <Link
          href="/mission-control/ads"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Ad library
        </Link>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="type-heading-sm lg:type-heading-md text-foreground break-words">{row.advertiser ?? 'Unknown advertiser'}</h1>
            <p className="text-sm text-muted-foreground mt-1">
              {row.category} · {AD_SOURCE_LABELS[row.source] ?? row.source} · {AD_MEDIA_LABELS[row.mediaType ?? ''] ?? 'Unknown'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <CopyableBadge result={score.copyable.result} />
            <ScoreBadge score={score.score} />
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-3">
            {row.unreadableReason && <p className="text-sm text-destructive">{row.unreadableReason}</p>}
            {files.length === 0 && !row.unreadableReason && (
              <p className="text-sm text-muted-foreground">No stored file for this ad.</p>
            )}
            {files.map(({ path, url }, i) =>
              !url ? (
                <p key={path} className="text-sm text-destructive">
                  This file couldn&apos;t be loaded.
                </p>
              ) : isVideo && /\.(mp4|mov|webm)$/i.test(path) ? (
                <video
                  key={path}
                  src={url}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-[70vh] rounded-sm bg-muted"
                  aria-label={`${row.advertiser ?? 'Ad'} video`}
                />
              ) : (
                // Signed links to a private bucket: next/image would cache them past their expiry.
                // eslint-disable-next-line @next/next/no-img-element
                <img key={path} src={url} alt={`${row.advertiser ?? 'Ad'} image ${i + 1}`} className="w-full rounded-sm bg-muted" />
              ),
            )}
            {files.length > 0 && (
              <p className="text-xs text-muted-foreground">Links to the files expire within an hour. Reload the page for new ones.</p>
            )}
            {row.link && (
              <a
                href={row.link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              >
                Open the original <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            )}
          </div>

          <div className="space-y-6">
            <Section title="AI breakdown">
              <Facts
                items={[
                  ['Hook', asText(hook.description) ? `${hook.description} (${asText(hook.type) ?? 'other'})` : null],
                  ['Format', `${asText(labels.format) ?? '–'}${asText(labels.templateId) ? ` · template ${labels.templateId}` : ''}`],
                  ['Pace', asText(labels.pace)],
                  ['Offer', asText(labels.offer)],
                  ['Trend', asText(labels.trend)],
                  ['Length', row.lengthSeconds != null ? `${row.lengthSeconds} s` : null],
                ]}
              />
            </Section>

            <Section title="Signals">
              {score.signals.length === 0 ? (
                <p className="text-sm text-muted-foreground">No signals measured for this ad.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {score.signals.map((s) => (
                    <li key={s.key} className="flex justify-between gap-3">
                      <span className="text-muted-foreground">{s.label}</span>
                      <span className={cn('tabular-nums text-right', s.strong ? 'font-semibold text-primary' : 'text-foreground')}>
                        {s.value}
                        {s.strong ? ' · strong' : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground tabular-nums">
                Plays {fmtCount(row.plays)} · Likes {fmtCount(row.likes)} · Comments {fmtCount(row.comments)} · Shares{' '}
                {fmtCount(row.shares)} · Saves {fmtCount(row.saves)} · Engagement {fmtRate(row.engagementRate)}
              </p>
            </Section>

            <Section title="Can we make it?">
              <ul className="space-y-1 text-sm">
                {score.copyable.checks.map((c) => (
                  <li key={c.key} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-foreground">{c.label}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">{c.detail}</span>
                      <CopyableBadge result={c.result} />
                    </span>
                  </li>
                ))}
              </ul>
            </Section>

            {row.text && (
              <Section title="Ad text">
                <p className="whitespace-pre-wrap break-words text-sm text-foreground">{row.text}</p>
                {row.cta && <p className="text-sm text-muted-foreground">CTA: {row.cta}</p>}
              </Section>
            )}
          </div>
        </div>

        <Section title="Production recipe">
          <Recipe breakdown={breakdown} />
        </Section>
      </div>
    </div>
  )
}

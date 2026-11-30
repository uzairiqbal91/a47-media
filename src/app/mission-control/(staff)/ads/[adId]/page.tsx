import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { AdTags, ScoreBadge, fmtCount, fmtRate } from '@/components/mission-control/ads/AdBits'
import { loadAdBreakdown, loadAdLibrary, loadAdSoundStats, signAdFiles, type AdBreakdown } from '@/lib/ads/ad-library-data'
import { approvedBrief, loadRecipeReviews, signRecipeFrames } from '@/lib/ads/ad-library-recipe-data'
import { approvalOf, type RecipeApproval } from '@/lib/ads/ad-library-recipe-review'
import { BeatTable, RecipeApprovalBadge, RecipeTimeline, ShotStrip } from '@/components/mission-control/ads/RecipeBits'
import { DeepBreakdown } from '@/components/mission-control/ads/DeepBreakdown'
import { asStrings, loadAdDeepBreakdown } from '@/lib/ads/ad-deep-breakdown'
import { adKindOf, scoreAdLibrary } from '@/lib/ads/ad-library-score'
import { AD_MEDIA_LABELS, AD_PAID_METRICS_NOTE, AD_SOURCE_LABELS } from '@/lib/ads/ad-library-view'
import { AD_ANGLE_LABELS, AD_TONE_LABELS, adAngleToneOf, fmtAdLabel } from '@/lib/ads/ad-angle-tone'
import { AD_SOUND_HELP, adRowSound, fmtSongName, fmtSoundGrowth, fmtSoundVideos, tiktokMusicUrl, type AdRowSound } from '@/lib/ads/ad-sound'
import { cn } from '@/lib/utils'
import { requireStaff } from '../require-staff'

/**
 * `/mission-control/ads/[adId]` — ENG-1883, staff only and read-only: one competitor ad. The stored
 * video or images play through signed links that expire within an hour, made here on the server with
 * the service role; the bucket stays private. Shows the detector labels, the score's signals
 * and the ENG-1881 recipe when there is one.
 * ENG-2480: a Sound section — the TikTok song, how many videos use it, whether it is trending, and
 * what the recipe heard.
 * ENG-2480 parts 5–6: the Deep breakdown section (the video, references with web sources, visuals,
 * sound, what was said, why it works and what to keep).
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

/**
 * ENG-1942 — only a kept recipe goes to the ad planner. A recipe that isn't kept says so and offers
 * no brief; a kept one shows the plan_ad brief rebuilt from the approved lines.
 */
function PlannerBrief({ adId, approval, brief }: { adId: string; approval: RecipeApproval; brief: Record<string, unknown> | null }) {
  const review = (
    <Link href={`/mission-control/ads/review/recipes/${adId}`} className="text-primary underline-offset-4 hover:underline">
      Recipe check
    </Link>
  )
  if (approval !== 'kept') {
    return (
      <div className="space-y-1 rounded-sm border border-dashed p-3 text-sm" data-testid="planner-brief-blocked">
        <div className="flex flex-wrap items-center gap-2">
          <RecipeApprovalBadge approval={approval} />
          <span className="font-medium text-foreground">Not approved for the ad planner</span>
        </div>
        <p className="text-muted-foreground">
          {approval === 'drop'
            ? 'This recipe was dropped. Don’t make an ad from it.'
            : approval === 'stale'
              ? 'The recipe was rebuilt after it was kept. Check it again in '
              : 'Keep it in '}
          {approval !== 'drop' && <>{review} before making an ad from it.</>}
        </p>
      </div>
    )
  }
  return (
    <div className="space-y-2 text-sm" data-testid="planner-brief">
      <div className="flex flex-wrap items-center gap-2">
        <RecipeApprovalBadge approval={approval} />
        <span className="text-muted-foreground">Approved in {review}. This is what the ad planner (plan_ad) gets.</span>
      </div>
      {brief ? (
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-muted p-3 font-mono text-xs text-foreground">
          {JSON.stringify(brief, null, 2)}
        </pre>
      ) : (
        <p className="text-muted-foreground">This recipe has no brief for the ad planner (a still, or no close template).</p>
      )}
    </div>
  )
}

/** The summary without its plan_ad lines (always last), for a recipe that isn't kept. */
function withoutPlannerBrief(summary: string): string {
  const at = summary.indexOf('\nplan_ad:')
  return at === -1 ? summary : `${summary.slice(0, at)}\nplan_ad: shown once the recipe is kept.`
}

function Recipe({ breakdown, frameUrls, kept }: { breakdown: AdBreakdown | null; frameUrls: Map<string, string>; kept: boolean }) {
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
          ['Hook', asText(asObj(structure.hook).what)],
          ['Offer', asText(asObj(structure.offer).what)],
          ['CTA', asText(asObj(structure.cta).what)],
        ]}
      />
      {(shots.length > 0 || frames.length > 0) && (
        <div className="space-y-1">
          <h3 className="font-medium text-foreground">{shots.length > 0 ? 'Shots' : 'Images'}</h3>
          <ShotStrip recipe={r} urls={frameUrls} />
        </div>
      )}
      {r.kind === 'video' && (
        <div className="space-y-1">
          <h3 className="font-medium text-foreground">Timeline</h3>
          <RecipeTimeline recipe={r} />
        </div>
      )}
      <div className="space-y-1">
        <h3 className="font-medium text-foreground">Story beats</h3>
        <BeatTable recipe={r} />
      </div>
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
        <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm text-foreground">
          {kept ? breakdown.summary : withoutPlannerBrief(breakdown.summary)}
        </pre>
      </details>
    </div>
  )
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** ENG-2480 — the ad's sound. TikTok names songs for TikTok posts only; the recipe's ear covers the rest. */
function SoundSection({ sound, recipeSound }: { sound: AdRowSound | null; recipeSound: Record<string, unknown> }) {
  const meta = sound?.meta ?? null
  const stats = sound?.stats ?? null
  const music = asText(recipeSound.music)
  const energy = asText(recipeSound.energy)
  return (
    <Section title="Sound">
      {meta ? (
        <Facts
          items={[
            [
              'Song',
              <a key="song" href={tiktokMusicUrl(meta)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
                {fmtSongName(meta)} <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>,
            ],
            ['Kind', meta.original === false ? 'Licensed music (TikTok library)' : meta.original ? "Original sound (the poster's own)" : null],
            [
              'Videos using it',
              stats?.videoCount != null
                ? `${fmtSoundVideos(stats)}${stats.checkedAt ? ` (checked ${dateFmt.format(new Date(stats.checkedAt))})` : ''}`
                : 'Not checked yet. The weekly check fills this in.',
            ],
            ['This week', fmtSoundGrowth(sound?.growth ?? null) ?? 'Shown after the second weekly check.'],
            ['Trending', sound?.trending ? 'Yes' : 'No'],
            ['What the recipe heard', [asText(recipeSound.source), music, energy].filter(Boolean).join(' · ') || null],
          ]}
        />
      ) : (
        <Facts
          items={[
            ['Song', 'TikTok names songs for TikTok posts only, so this ad has no song name.'],
            ['What the recipe heard', [asText(recipeSound.source), music, energy].filter(Boolean).join(' · ') || 'Nothing yet: this ad has no recipe.'],
          ]}
        />
      )}
      <p className="text-xs text-muted-foreground" data-testid="ad-sound-help">
        {AD_SOUND_HELP}
      </p>
    </Section>
  )
}

export default async function MissionControlAdDetailPage({ params }: { params: Promise<{ adId: string }> }) {
  await requireStaff('mission-control/ads/detail')

  const { adId } = await params
  if (!UUID_RE.test(adId)) notFound()

  const service = await createServiceClient()
  const [rows, breakdown, { reviews }, soundStats, deep] = await Promise.all([
    loadAdLibrary(service),
    loadAdBreakdown(service, adId),
    loadRecipeReviews(service, adId),
    loadAdSoundStats(service),
    loadAdDeepBreakdown(service, adId),
  ])
  const row = rows.find((r) => r.id === adId)
  if (!row) notFound()
  const latestReview = reviews[0] ?? null
  const approval = approvalOf(latestReview, breakdown?.updatedAt ?? null)
  const deepKeep = deep ? { whatToKeep: asStrings(deep.breakdown.whatToKeep), updatedAt: deep.updatedAt } : null
  const brief = breakdown ? approvedBrief(breakdown.recipe, latestReview, breakdown.updatedAt, deepKeep) : null
  const frameUrls = breakdown ? await signRecipeFrames(service, breakdown.recipe) : new Map<string, string>()

  // Medians come from the whole library, so the detail shows the same score as the list.
  const score = scoreAdLibrary(rows).get(row.id)!
  const kind = adKindOf(row.labels)
  const urls = await signAdFiles(service, row.storagePaths)
  const files = row.storagePaths.map((p) => ({ path: p, url: urls.get(p) ?? null }))
  const isVideo = row.mediaType === 'VIDEO'
  const labels = row.labels ?? {}
  const hook = asObj(labels.hook)
  const { angle, tone } = adAngleToneOf(row.labels)
  const paidNote = AD_PAID_METRICS_NOTE[row.source] ?? null
  const recipeSound = asObj(breakdown?.recipe.sound)
  const sound = adRowSound(
    row.music ?? null,
    row.music ? soundStats.get(row.music.musicId) ?? null : null,
    asText(recipeSound.source),
    new Date(),
  )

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
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <AdTags source={row.source} labels={row.labels} />
            </div>
            {kind.reason && (
              <p className="text-sm text-muted-foreground mt-2">
                {kind.isAd === false ? 'Not an ad: ' : 'Ad: '}
                {kind.reason}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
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
                  ['Angle', angle ? `${fmtAdLabel(angle, AD_ANGLE_LABELS)}${angle.why ? ` — ${angle.why}` : ''}` : 'Not labelled yet'],
                  ['Tone', tone ? `${fmtAdLabel(tone, AD_TONE_LABELS)}${tone.why ? ` — ${tone.why}` : ''}` : 'Not labelled yet'],
                  ['Hook', asText(hook.description) ? `${hook.description} (${asText(hook.type) ?? 'other'})` : null],
                  ['Format', `${asText(labels.format) ?? '–'}${asText(labels.templateId) ? ` · template ${labels.templateId}` : ''}`],
                  ['Pace', asText(labels.pace)],
                  ['Offer', asText(labels.offer)],
                  ['Trend', asText(labels.trend)],
                  ['Length', row.lengthSeconds != null ? `${row.lengthSeconds} s` : null],
                ]}
              />
            </Section>

            <SoundSection sound={sound} recipeSound={recipeSound} />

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
              {row.source === 'meta_ad_library' ? (
                <p className="text-xs text-muted-foreground tabular-nums">
                  Days running {row.daysRunning ?? '–'} · Versions {row.versions ?? '–'}
                </p>
              ) : row.source === 'tiktok_creative_center' ? (
                <p className="text-xs text-muted-foreground tabular-nums">
                  Likes {fmtCount(row.likes)} · CTR {fmtRate(row.ctr ?? null)}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground tabular-nums">
                  Plays {fmtCount(row.plays)} · Likes {fmtCount(row.likes)} · Comments {fmtCount(row.comments)} · Shares{' '}
                  {fmtCount(row.shares)} · Saves {fmtCount(row.saves)} · Engagement {fmtRate(row.engagementRate)} · Days{' '}
                  {row.daysRunning ?? '–'}
                </p>
              )}
              {paidNote && (
                <p className="text-xs text-muted-foreground" data-testid="paid-metrics-note">
                  {paidNote}
                </p>
              )}
            </Section>

            {row.text && (
              <Section title="Ad text">
                <p className="whitespace-pre-wrap break-words text-sm text-foreground">{row.text}</p>
                {row.cta && <p className="text-sm text-muted-foreground">CTA: {row.cta}</p>}
              </Section>
            )}
          </div>
        </div>

        <Section title="Deep breakdown">
          <DeepBreakdown row={deep} />
        </Section>

        {breakdown && (
          <Section title="Ad planner brief">
            <PlannerBrief adId={row.id} approval={approval} brief={brief} />
          </Section>
        )}

        <Section title="Production recipe">
          <Recipe breakdown={breakdown} frameUrls={frameUrls} kept={approval === 'kept'} />
        </Section>
      </div>
    </div>
  )
}

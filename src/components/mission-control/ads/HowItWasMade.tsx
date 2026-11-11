import { ImageOff } from 'lucide-react'
import { fmtCents, fmtSec, type HowItWasMade as Made, type MadeTimed } from '@/lib/ads/ad-review-made'
import { fmtUsd } from '@/lib/ads/ad-review-view'
import { MadePrompt } from './MadePrompt'

/**
 * ENG-1959 — "How it was made" on one Ad review video. Server component: the reference thumbnails
 * are signed, expiring links made on the server. The prompt block is the only client part.
 */

const when = (t: MadeTimed) => `${Math.round(t.fromSec * 10) / 10}–${fmtSec(t.toSec)}`

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </div>
  )
}

function Rows({ rows, label }: { rows: Array<[string, string]>; label: string }) {
  return (
    <dl aria-label={label} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-words text-foreground tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

const empty = <p className="text-sm text-muted-foreground">Not recorded.</p>

export function HowItWasMade({ made }: { made: Made }) {
  const c = made.cost
  return (
    <div className="space-y-6 rounded-sm border p-4" data-testid="how-it-was-made">
      <p className="text-xs text-muted-foreground">
        {made.source === 'clean clip'
          ? 'Prompt, settings and references come from the clean clip, before the captions were added.'
          : made.source === 'this file'
            ? 'Prompt, settings and references come from this video file.'
            : 'The video model record for this file could not be found.'}
        {made.parentMissing ? ' Its clean clip could not be found, so this file is shown instead.' : ''}
      </p>

      <MadePrompt sent={made.promptSent} plan={made.planPrompt} />

      <div className="grid gap-6 md:grid-cols-2">
        <Part title="Settings">
          <Rows label="Settings" rows={made.settings.map((s) => [s.label, s.value])} />
        </Part>

        <Part title="Cost">
          <Rows
            label="Cost"
            rows={[
              ['Quote (usage)', fmtCents(c.quoteCents)],
              ['Actual usage', fmtCents(c.usageCents)],
              [`Vendor cost, video${c.vendorProvider ? ` (${c.vendorProvider})` : ''}`, c.vendorUsd == null ? 'Not recorded' : fmtUsd(c.vendorUsd)],
              ['Vendor cost, AI check', c.checkUsd == null ? 'Not recorded' : fmtUsd(c.checkUsd)],
              ['Vendor cost, captions', c.captionsUsd == null ? 'Not recorded' : fmtUsd(c.captionsUsd)],
            ]}
          />
        </Part>
      </div>

      <Part title="Reference images">
        {made.references.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <ul role="list" aria-label="Reference images" className="flex flex-wrap gap-3">
            {made.references.map((r) => (
              <li key={r.label} className="w-28 space-y-1 text-xs">
                <div className="aspect-square overflow-hidden rounded-sm border bg-muted">
                  {r.url ? (
                    // Signed links to a private bucket: next/image would cache them past their expiry.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.url} alt={`${r.label}, ${r.role}`} loading="lazy" className="size-full object-cover" />
                  ) : (
                    <div className="flex size-full items-center justify-center text-muted-foreground" title="This image can't be shown here.">
                      <ImageOff className="size-5" aria-label="Can't be shown" />
                    </div>
                  )}
                </div>
                <p className="font-medium text-foreground">{r.label}</p>
                <p className="text-muted-foreground">{r.role}</p>
              </li>
            ))}
          </ul>
        )}
      </Part>

      <Part title={`Shots${made.shots.length ? ` (${made.shots.length})` : ''}`}>
        {made.shots.length === 0 ? (
          empty
        ) : (
          <ol aria-label="Shots" className="space-y-2 text-sm">
            {made.shots.map((s, i) => (
              <li key={i} className="grid grid-cols-[5.75rem_1fr] gap-x-3">
                <span className="whitespace-nowrap text-muted-foreground tabular-nums">{when(s)}</span>
                <span className="break-words text-foreground">
                  {s.camera ? <span className="text-muted-foreground">{s.camera}. </span> : null}
                  {s.action}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Part>

      <Part title={`Captions${made.captionsSource === 'burned in' ? ' (burned in)' : made.captionsSource === 'plan' ? ' (from the plan)' : ''}`}>
        {made.captions.length === 0 ? (
          empty
        ) : (
          <ol aria-label="Captions" className="space-y-1 text-sm">
            {made.captions.map((cap, i) => (
              <li key={i} className="grid grid-cols-[5.75rem_1fr] gap-x-3">
                <span className="whitespace-nowrap text-muted-foreground tabular-nums">{when(cap)}</span>
                <span className="break-words text-foreground">{cap.text}</span>
              </li>
            ))}
          </ol>
        )}
      </Part>

      <div className="grid gap-6 md:grid-cols-2">
        <Part title="Spoken lines">
          {made.spokenLines.length === 0 ? (
            empty
          ) : (
            <ol aria-label="Spoken lines" className="space-y-1 text-sm">
              {made.spokenLines.map((l, i) => (
                <li key={i} className="grid grid-cols-[5.75rem_1fr] gap-x-3">
                  <span className="whitespace-nowrap text-muted-foreground tabular-nums">{when(l)}</span>
                  <span className="break-words text-foreground">&ldquo;{l.line}&rdquo;</span>
                </li>
              ))}
            </ol>
          )}
        </Part>

        <Part title="Offer and call to action">
          <Rows
            label="Offer and call to action"
            rows={[
              ['Offer', made.offer ?? 'None'],
              ['Call to action', made.cta ?? 'None'],
              ...(made.endCard ? ([['End card', when(made.endCard)]] as Array<[string, string]>) : []),
            ]}
          />
        </Part>
      </div>
    </div>
  )
}

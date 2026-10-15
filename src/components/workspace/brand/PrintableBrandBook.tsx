'use client'

import { useEffect } from 'react'

import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { AutoPrint } from '@/components/clients/AutoPrint'
import { CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import type { BrandBookData } from '@/lib/clients/brand-book'
import type { BrandStylesSummary } from '@/lib/clients/brand-setup-summary'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

import './print.css'

/**
 * ENG-421 U9 (R25; KD8, KTD8) — the Brand Book as a document you can hand someone.
 *
 * ─── The print pipeline, and why it is not a PDF library ───
 *
 * `window.print()` against a designed page, exactly like the three lens print routes already in
 * this codebase. That gets a real, paginated, selectable PDF for the cost of a stylesheet.
 *
 * The alternative — server-side rendering to PDF — is first-in-repo infrastructure: this repo
 * explicitly refuses headless Chromium in production (`src/lib/ingest/website.ts`'s docblock) and
 * `puppeteer` is a dev dependency. A PDF service for a four-chapter document is a lot of moving
 * parts bought to avoid a print dialog, so it is deferred until the print export is shown to be
 * insufficient rather than assumed to be.
 *
 * ─── Every chapter appears, including the empty ones ───
 *
 * A chapter with no data prints its empty-state line. A brand book that silently omits its Look
 * chapter reads as a brand book with no Look chapter — the client cannot tell "we have not read
 * their site yet" from "this document does not cover that".
 *
 * ─── The cover ───
 *
 * Name, logo, languages, regulator. The logo is the one U1 persists (AE7), and it is the only
 * remote asset on the page: a failure to load it leaves the alt text, never a broken layout.
 */

export interface PrintableBrandBookProps {
  data: BrandBookData
  /** ENG-1332 — the narrator's name; null for the stock voice, undefined when it could not be read. */
  narrator?: string | null
  /** ENG-1332 — the styles in use; null when they could not be read. */
  styles?: BrandStylesSummary | null
  /** Set from `?print=1` — opens the browser dialog on load, no extra click. */
  autoPrint: boolean
  generatedAt: string
}

export function PrintableBrandBook({ data, narrator, styles = null, autoPrint, generatedAt }: PrintableBrandBookProps) {
  // The workspace layout clips at the viewport (`h-screen overflow-hidden`), which at print time
  // captures one screen instead of flowing the document. The same body modifier the lens print
  // routes use releases it — see `print.css`.
  useEffect(() => {
    document.body.classList.add('brand-book-print-mode')
    return () => document.body.classList.remove('brand-book-print-mode')
  }, [])

  const languages = (data.contentLanguages ?? []).map((c) => CONTENT_LANGUAGE_NAMES[c] ?? c)

  return (
    <div className="printable-brand-book min-h-screen bg-white text-black">
      {autoPrint && <AutoPrint />}

      <article className="printable-content mx-auto max-w-3xl px-8 py-10">
        {/* ─── Cover ─── */}
        <header className="brand-book-cover mb-10 border-b border-black/15 pb-8">
          {data.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.logoUrl}
              alt={`${data.workspaceName} logo`}
              data-testid="print-logo"
              className="mb-6 h-20 w-20 object-contain"
            />
          )}
          <h1 className="font-display text-4xl font-semibold">{data.workspaceName}</h1>
          <p className="mt-2 text-lg">Brand Book</p>
          <dl className="mt-6 space-y-1 text-sm">
            <CoverFact label="Languages" value={languages.join(' · ') || 'Not set'} />
            <CoverFact label="Website" value={data.websiteUrl ?? 'None'} />
            <CoverFact
              label="Regulator"
              value={
                data.regulated ? (data.regulatorName ?? data.jurisdiction ?? 'Regulated') : 'Not regulated'
              }
            />
            <CoverFact label="Prepared" value={new Date(generatedAt).toLocaleDateString()} />
          </dl>
        </header>

        <PrintChapter title="Voice" number={1}>
          {data.masterLens ? (
            <>
              {/* ENG-481 round 2 — on a live client the current version can be a draft held for
                  review. A printed document that did not say so would hand a client words the
                  writer is not using. */}
              {data.live && !data.masterLens.isDefinitive && (
                <p className="mb-4 font-sans text-sm text-neutral-600">
                  Draft — version {data.masterLens.versionNumber}, not yet in use.
                  {data.masterLens.definitiveVersionNumber !== null
                    ? ` The writer is on version ${data.masterLens.definitiveVersionNumber}.`
                    : ''}
                </p>
              )}
              <GuideRenderer markdown={data.masterLens.markdown} />
            </>
          ) : (
            <EmptyLine>No voice guide has been built for this client yet.</EmptyLine>
          )}
        </PrintChapter>

        <PrintChapter title="Rules" number={2}>
          <RulesChapter data={data} />
        </PrintChapter>

        <PrintChapter title="Identity" number={3}>
          <LookChapter data={data} />
          <p className="mt-4">
            <strong>Narrator:</strong>{' '}
            {narrator === undefined ? 'could not be read just now.' : `${narrator ?? 'the stock voice'}. It reads AI videos and audio pieces.`}
          </p>
        </PrintChapter>

        <PrintChapter title="Styles" number={4}>
          {styles ? (
            <div className="space-y-2">
              <p><strong>Carousels:</strong> {styles.carousel ?? 'the house layout, in the brand colours'}</p>
              <p><strong>Reels:</strong> {styles.reel}</p>
              <p><strong>Video carousels:</strong> {styles.videoCarousel}</p>
            </div>
          ) : (
            <EmptyLine>The styles in use could not be read just now.</EmptyLine>
          )}
        </PrintChapter>

        <footer className="print-footer mt-10 border-t border-black/15 pt-4 text-xs">
          {data.workspaceName} · Brand Book · prepared {new Date(generatedAt).toLocaleDateString()}
        </footer>
      </article>
    </div>
  )
}

function RulesChapter({ data }: { data: BrandBookData }) {
  const payload = data.guidelineVersion?.json_payload as unknown as
    | EditorialGuidelinePayload
    | undefined

  if (!payload) {
    return <EmptyLine>No editorial rules have been written for this client yet.</EmptyLine>
  }

  let markdown = ''
  try {
    markdown = renderGuidelineMarkdown(payload)
  } catch {
    // A render that throws must not take the whole book down — the other three chapters are
    // unaffected and still worth printing.
    return <EmptyLine>These rules could not be rendered for print.</EmptyLine>
  }

  return markdown.trim() ? (
    <GuideRenderer markdown={markdown} />
  ) : (
    <EmptyLine>The rules are written but currently state nothing.</EmptyLine>
  )
}

function LookChapter({ data }: { data: BrandBookData }) {
  const visual = data.visualIdentity
  const fonts = visual?.website_signal?.fonts ?? []
  const palette = visual?.palette ?? []
  const hasAnything =
    Boolean(data.logoUrl) ||
    palette.length > 0 ||
    fonts.length > 0 ||
    Boolean(visual?.typography || visual?.mood || visual?.photography_style)

  if (!hasAnything) {
    return <EmptyLine>Nothing has been read from this client&apos;s own channels yet.</EmptyLine>
  }

  return (
    <div className="space-y-4">
      {palette.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">Colours</h3>
          <div className="mt-2 flex flex-wrap gap-3">
            {palette.map((hex) => (
              <div key={hex} className="flex items-center gap-1.5">
                <span
                  className="h-8 w-8 rounded border border-black/20 print:border-black"
                  style={{ backgroundColor: hex }}
                />
                <span className="font-mono text-xs">{hex}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {fonts.length > 0 && (
        <p>
          <strong>Typefaces:</strong> {fonts.join(', ')}
        </p>
      )}
      {visual?.typography && (
        <p>
          <strong>Type character:</strong> {visual.typography}
        </p>
      )}
      {visual?.mood && (
        <p>
          <strong>Mood:</strong> {visual.mood}
        </p>
      )}
      {visual?.photography_style && (
        <p>
          <strong>Photography:</strong> {visual.photography_style}
        </p>
      )}
    </div>
  )
}

function PrintChapter({
  title,
  number,
  children,
}: {
  title: string
  number: number
  children: React.ReactNode
}) {
  return (
    <section className="brand-book-chapter mb-10">
      <h2 className="font-display text-2xl font-semibold">
        {number}. {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  )
}

function CoverFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-28 shrink-0 font-medium">{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

/** Always a sentence, never a blank chapter. Same rule as the on-screen Book. */
function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="italic">{children}</p>
}

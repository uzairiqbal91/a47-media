import type { ReactNode } from 'react'

/**
 * ENG-477 U2 (R17; KD11) — the editorial register, as a small shared vocabulary.
 *
 * ─── Why a vocabulary rather than a restyle ───
 *
 * Onboarding is the one product surface an outside customer looks at (KD1), so it is drawn in the
 * EDITORIAL register rather than the dense operator one every other screen uses. Nothing here is
 * new: Fraunces at 500–600 and Inter for body (`src/app/fonts.ts`), the eyebrow kicker, hairline
 * rules, and the `--editorial-*` tokens (`src/app/globals.css`). This file just stops five chapters
 * from each inventing their own version of the same three things.
 *
 * That register used to be specified in a root `DESIGN.md`, which PR #718 purged. The tokens and
 * the font exports named above are the live definition now — a comment pointing at a deleted
 * document is worse than one pointing at the code, because it reads as authority that no longer
 * exists.
 *
 * The alternative — restyling each surface in place — was rejected because U4 and U5 rebuild two of
 * those surfaces anyway. Establishing the vocabulary first means those units consume it instead of
 * repainting work that was about to be replaced.
 *
 * ─── The rules that are easy to get wrong ───
 *
 * - **Sentence case everywhere** (§4.5). Only the eyebrow is uppercase, and it carries
 *   `tracking-[0.2em]` — that letter-spacing is the single strongest signal of the register, and an
 *   uppercase label without it just reads as shouting.
 * - **Fraunces at 500, never 700.** It is metrically wide and a heavy serif reads wrong.
 * - **Body measure 60–75 characters.** `max-w-prose` is the token for it; a full-width paragraph in
 *   this type size is the fastest way to make an editorial page look like a settings screen again.
 * - **Rust is the only saturated colour**, and here it earns its place on exactly two things: the
 *   eyebrow, and the rule above a chapter.
 */

/**
 * The label above a chapter heading — "THE VERDICT", "THE READ".
 *
 * Structural, never decorative (§4.4): it names which chapter you are in, which is information a
 * client watching over a screen-share genuinely needs.
 */
export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.2em] text-editorial-rust">
      {children}
    </p>
  )
}

export interface ChapterHeaderProps {
  /** The eyebrow. Omitted only where the surrounding page already names the chapter. */
  kicker?: string
  title: string
  /** One or two sentences. Kept to a readable measure by `max-w-prose`. */
  lede?: ReactNode
  /** Actions that belong beside the title rather than under the content. */
  actions?: ReactNode
}

/**
 * A chapter's opening: kicker, headline, lede.
 *
 * Two-beat declarative headlines (§4.5) — "Here is what we know about them." — not
 * "Client Brand Profile Summary".
 */
export function ChapterHeader({ kicker, title, lede, actions }: ChapterHeaderProps) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pb-6">
      <div className="space-y-3">
        {kicker ? <Eyebrow>{kicker}</Eyebrow> : null}
        <h1 className="max-w-[18ch] font-display text-3xl font-medium leading-[1.15] tracking-[-0.02em] text-editorial-ink lg:text-4xl">
          {title}
        </h1>
        {lede ? (
          <div className="max-w-prose font-sans text-[15px] leading-relaxed text-editorial-muted">
            {lede}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </header>
  )
}

/**
 * A section inside a chapter: a hairline rule, a small heading, then content.
 *
 * The rule above rather than a card around it — an editorial page is divided by lines, not boxed
 * into tiles. Boxes are the operator register's device and they make a page read as configuration.
 */
export function JourneySection({
  title,
  hint,
  children,
}: {
  title: string
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="border-t border-editorial-rule pt-6">
      <div className="space-y-1.5 pb-4">
        <h2 className="font-display text-xl font-medium leading-tight text-editorial-ink">
          {title}
        </h2>
        {hint ? (
          <p className="max-w-prose font-sans text-sm leading-relaxed text-editorial-muted">
            {hint}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  )
}

/** Vertical rhythm for a chapter's body. One place, so five chapters cannot drift apart. */
export const CHAPTER_BODY_CLASS = 'space-y-10'

/**
 * A definition row — label left, value right, on a hairline.
 *
 * The receipt's summary and the brief's standing panel are the same shape, and both are read aloud
 * to a client, so the label is set in the kicker treatment rather than as bold body text.
 */
export function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-editorial-rule/60 py-3 last:border-b-0 sm:grid-cols-[11rem_1fr] sm:gap-6">
      <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.16em] text-editorial-muted">
        {label}
      </dt>
      <dd className="font-sans text-[15px] leading-relaxed text-editorial-ink">{children}</dd>
    </div>
  )
}

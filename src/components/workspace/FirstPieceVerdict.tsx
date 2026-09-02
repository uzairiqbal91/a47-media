'use client'

import Link from 'next/link'

import { Button } from '@/components/ui/button'

/**
 * ENG-477 U8 (R12; KD8) — "does this sound like them?", on the first article.
 *
 * ─── The criterion this satisfies ───
 *
 * ENG-477: *"From that screen there is a 'this doesn't sound like them' path that goes back to the
 * voice inputs and regenerates, without leaving onboarding."* Without this bar the draft is
 * decoration — something to look at, with no way to act on being wrong about it. The correction
 * loop is what makes it PROOF.
 *
 * ─── Why it goes to the Brand Book rather than offering reasons ───
 *
 * Andre chose the direct route over a "what's wrong?" reasons picker (2026-09-01). The reasons
 * version is friendlier and would have to map each reason onto a lens edit — inventing a second,
 * lossy way to change a voice alongside the editors that already exist. The Brand Book IS the voice
 * inputs, it is where every post-live adjustment already happens (ENG-421 R22), and its editors are
 * the same components onboarding mounts. One editor, one save path.
 *
 * ─── Why regenerating is just asking again ───
 *
 * No new endpoint. The writer reads the CURRENT SAVED editorial guideline, not the last approved
 * one (ENG-404), so an edit in the Brand Book takes effect on the very next turn with no approval
 * step in between. "Regenerate" is therefore the operator asking for the piece again in chat, which
 * is also the path every later article takes. Anything bespoke here would be a parallel generator,
 * which this codebase has repeatedly paid for.
 *
 * ⚠ Any edit made through those editors saves a lens version, and a master-lens save must carry all
 * fifteen writer-constraint columns forward (ENG-404 / KD19). That happens inside
 * `save_master_lens_version`'s body, which is why it is safe here: this component links to the
 * editors rather than writing anything itself. It must stay that way.
 */

export interface FirstPieceVerdictProps {
  workspaceId: string
  workspaceName: string
  /** Hidden while the turn is still running — a verdict on a half-written article is noise. */
  visible: boolean
}

export function FirstPieceVerdict({
  workspaceId,
  workspaceName,
  visible,
}: FirstPieceVerdictProps) {
  if (!visible) return null

  return (
    <aside
      data-testid="first-piece-verdict"
      className="mx-3 mb-3 flex flex-wrap items-center gap-3 border border-editorial-rule bg-editorial-callout px-4 py-3"
    >
      <p className="mr-auto font-display text-sm font-medium text-editorial-ink">
        Does this sound like {workspaceName}?
      </p>

      {/*
        "Yes" is not a button. There is nothing to record — the piece is already saved, the
        workspace is already live, and a confirmation control would imply an approval step that
        does not exist. Dismissing the question is the whole action.
      */}
      <Button asChild variant="outline" size="sm">
        <Link href={`/w/${workspaceId}/brand?screen=voice`}>No — fix their voice</Link>
      </Button>
    </aside>
  )
}

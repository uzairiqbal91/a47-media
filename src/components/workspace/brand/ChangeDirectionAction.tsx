'use client'

import { useState } from 'react'
import { Compass } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ChangeDirectionDialog } from '@/components/workspace/brand/ChangeDirectionDialog'
import type { BrandBookData } from '@/lib/clients/brand-book'

/**
 * ENG-562 — the "Changed direction" button, and the client boundary around it.
 *
 * ─── Why this is its own file ───
 *
 * The dialog needs `useState`, and `BrandSetupOverview` is a SERVER component that reads the
 * master lens version, the guideline version, the compliance posture and the confirmed writing
 * limits from one consistent snapshot. Marking that whole page `'use client'` to reach one piece
 * of button state would push the entire overview into the browser bundle and give up the single
 * server-side read its docblock exists to protect. One small client island instead.
 *
 * ─── The summary is built here, not in the dialog ───
 *
 * Its only other job is turning what the page already loaded into three plain-English "here is
 * what they have now" lines. Deriving that inside the dialog would mean a second derivation, free
 * to disagree with the cards rendered directly behind it — the same drift `deriveBrandSetupStatus`
 * exists to prevent for the status pills.
 *
 * ─── The dialog is MOUNTED only once opened ───
 *
 * Not a micro-optimisation. The dialog calls `useRouter` (it refreshes the server component after
 * a rebuild), and a component that calls it renders only under an app-router context. Mounting it
 * closed on every Brand Setup page load put that hook on a page that otherwise needs no router —
 * which broke all ten of `BrandSetupOverview`'s existing tests with "invariant expected app router
 * to be mounted". Mounting on open is both cheaper and the honest shape: nothing about a closed
 * dialog needs to exist.
 */
export function ChangeDirectionAction({ data }: { data: BrandBookData }) {
  const [open, setOpen] = useState(false)

  const paletteCount = data.visualIdentity?.palette?.length ?? 0
  const currentState = {
    // The DEFINITIVE version, not the current draft — it is the one the writer actually reads, and
    // on a live workspace with a held draft the two differ. Naming the draft here would tell an
    // operator they are replacing something that is not in front of the writer yet.
    voice: data.masterLens
      ? `voice guide v${data.masterLens.definitiveVersionNumber ?? data.masterLens.versionNumber}`
      : 'no voice guide yet',
    rules: data.guidelineVersion
      ? `rules v${data.guidelineVersion.version_number}`
      : 'no rules yet',
    look:
      paletteCount > 0
        ? `${paletteCount} brand colour${paletteCount === 1 ? '' : 's'}${data.logoUrl ? ' and a logo' : ''}`
        : 'no brand kit read yet',
  }

  return (
    <>
      <Button variant="outline" className="gap-2 print:hidden" onClick={() => setOpen(true)}>
        <Compass className="h-4 w-4" aria-hidden="true" />
        Changed direction
      </Button>
      {open && (
        <ChangeDirectionDialog
          workspaceId={data.workspaceId}
          clientName={data.workspaceName}
          currentState={currentState}
          open
          onOpenChange={setOpen}
        />
      )}
    </>
  )
}

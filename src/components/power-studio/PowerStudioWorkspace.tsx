'use client'

import dynamic from 'next/dynamic'

const PowerStudioCanvas = dynamic(
  () => import('./PowerStudioCanvas').then(module => module.PowerStudioCanvas),
  { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Opening the canvas…</p> },
)

export function PowerStudioWorkspace() {
  return (
    <section aria-label="Power Studio canvas" className="flex min-h-0 flex-1 flex-col gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Canvas</p>
        <h1 className="text-xl font-semibold tracking-[-0.02em] text-foreground">Power Studio</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Wire prompt, upload, image, and video nodes. Run and save come in the next steps.
        </p>
      </div>
      <PowerStudioCanvas />
    </section>
  )
}

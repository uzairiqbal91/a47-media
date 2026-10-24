'use client'

/** ENG-1249 — opens a new canvas with the Reframe board (Upload video → Reframe) and goes to it. */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { REFRAME_TEMPLATE_ID, REFRAME_TEMPLATE_NAME } from '@/lib/power-studio/reframe-graph'

export function PowerStudioReframeEntry() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      const res = await fetch('/api/power-studio/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: REFRAME_TEMPLATE_ID, name: REFRAME_TEMPLATE_NAME }),
      }).catch(() => null)
      if (!res?.ok) {
        const body = (await res?.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'Could not open Reframe')
        return
      }
      const body = (await res.json()) as { project: { id: string } }
      router.replace(`/dashboard/power-studio/${body.project.id}`)
    })()
  }, [router])

  return (
    <div className="theme-creator theme-a47 stage-surface flex flex-1 items-center justify-center p-8 text-stage-foreground">
      {error ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Link href="/dashboard/power-studio" className="text-sm text-stage-accent underline">
            Back to Power Studio
          </Link>
        </div>
      ) : (
        <p className="inline-flex items-center gap-2 text-sm text-stage-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Opening Reframe…
        </p>
      )}
    </div>
  )
}

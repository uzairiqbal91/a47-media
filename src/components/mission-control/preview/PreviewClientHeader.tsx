import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import type { PreviewClient } from '@/lib/mission-control/preview/types'

export function PreviewClientHeader({ client }: { client: PreviewClient }) {
  return (
    <header>
      <Link href="/mission-control/preview" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All clients
      </Link>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">{client.name}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{client.industry}</p>
        </div>
        <span className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground">{client.health}</span>
      </div>
    </header>
  )
}

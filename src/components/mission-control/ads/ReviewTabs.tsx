import Link from 'next/link'
import { cn } from '@/lib/utils'

/** ENG-1942 — the Ad review page's two tabs: our test videos, and competitor recipes to approve. */
const TABS = [
  { id: 'videos', label: 'Test videos', href: '/mission-control/ads/review' },
  { id: 'recipes', label: 'Recipes', href: '/mission-control/ads/review/recipes' },
] as const

export function ReviewTabs({ current }: { current: (typeof TABS)[number]['id'] }) {
  return (
    <nav aria-label="Ad review" className="flex gap-1 border-b">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.id === current ? 'page' : undefined}
          className={cn(
            '-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9',
            t.id === current ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

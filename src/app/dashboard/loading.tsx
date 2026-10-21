import { Skeleton } from '@/components/ui/skeleton'

/**
 * Route fallback for every /dashboard page. It renders inside the shell's <main> before the page's
 * own wrapper exists, so it carries the page container itself: on bleed routes (Home, the studios,
 * Library) <main> has no padding at lg, and without this the bars sat flush against the edge (ENG-1444).
 */
export default function DashboardLoading() {
  return (
    <div aria-busy="true" className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 py-8 sm:px-6">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-8 w-48 max-w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  )
}

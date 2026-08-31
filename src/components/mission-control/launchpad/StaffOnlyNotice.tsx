import Link from 'next/link'

/**
 * What a non-staff visitor sees at `/mission-control`.
 *
 * The gate itself is unchanged and always was correct — the page fetched nothing for them. What was
 * wrong was the RENDER: they got the ordinary empty state, complete with a working-looking "Add
 * client" button that 403s. An invitation to do something impossible reads as a broken product; a
 * plain sentence reads as a door that is not theirs.
 */
export function StaffOnlyNotice() {
  return (
    <div className="rounded-lg border border-border bg-card p-8">
      <h1 className="font-display text-lg font-semibold text-foreground">
        Mission Control is for A47 staff
      </h1>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        This is the internal cockpit for the team that runs client workspaces. Your own work lives on
        your dashboard.
      </p>
      <Link
        href="/dashboard"
        className="mt-4 inline-block text-sm text-primary underline underline-offset-4 hover:text-primary/80"
      >
        Go to your dashboard
      </Link>
    </div>
  )
}

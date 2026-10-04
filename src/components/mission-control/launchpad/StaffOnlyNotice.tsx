import Link from 'next/link'

/** ENG-930 — external user with no staff→workspace allowlist mapping yet. */
export function McUnmappedExternalNotice() {
  return (
    <div className="rounded-lg border border-border bg-card p-8">
      <h1 className="font-display text-lg font-semibold text-foreground">
        Nothing here for your account yet
      </h1>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        Mission Control is ready, but A47 has not linked your login to a client workspace. Ask the team
        to map your email in the allowlist, then refresh this page.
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

/** @deprecated Use {@link McUnmappedExternalNotice} — kept for existing imports. */
export const StaffOnlyNotice = McUnmappedExternalNotice

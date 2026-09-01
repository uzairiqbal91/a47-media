import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Clock3, LifeBuoy, Mail } from 'lucide-react'
import { HelpSearch } from '@/components/help/HelpSearch'

export const metadata = {
  title: 'Help & docs | A47 Media Workbench',
}

export default async function HelpPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  return (
    <div className="mx-auto max-w-6xl pb-12">
      <header className="mb-8 max-w-2xl pt-1 sm:mb-10">
        <span className="mb-4 flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <LifeBuoy className="size-5" aria-hidden="true" />
        </span>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">Help &amp; docs</h1>
        <p className="mt-3 text-base leading-7 text-muted-foreground">
          Find practical guidance for creating media, managing your library, and understanding credits.
        </p>
      </header>

      <HelpSearch />

      <section aria-labelledby="contact-support" className="mt-12 rounded-2xl border border-border bg-card p-5 sm:flex sm:items-center sm:justify-between sm:gap-8 sm:p-6">
        <div className="max-w-2xl">
          <h2 id="contact-support" className="text-xl font-semibold tracking-tight text-foreground">Still need help?</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Tell us what you were trying to create and what happened. Include the creation ID or a screenshot when possible.
          </p>
          <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Clock3 className="size-4" aria-hidden="true" />
            Usually replies within one business day
          </p>
        </div>
        <a
          href="mailto:support@a47media.com"
          className="mt-5 inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:mt-0"
        >
          <Mail className="size-4" aria-hidden="true" />
          Email support
        </a>
      </section>
    </div>
  )
}

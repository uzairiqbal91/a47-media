import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Clock3, Mail } from 'lucide-react'
import { HelpSearch } from '@/components/help/HelpSearch'
import { CreatorPageHeader } from '@/components/dashboard/CreatorPageHeader'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

export const metadata = {
  title: 'Help Center | A47 Media Workbench',
}

export default async function HelpPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  // Creator New Direction (H1): a light page in the app shell. Same search, topics, answers and mailto.
  // The status line stays out until there's a real status source (never a guessed status).
  if (isCreatorNewDirectionEnabled()) {
    return (
      <div className="theme-creator theme-a47 min-h-full bg-background">
        <div className="mx-auto flex max-w-5xl flex-col gap-10 px-2 py-6 lg:px-6 lg:py-10">
          <header className="flex flex-col gap-2">
            <h1 className="type-display-lg text-foreground">How can we help?</h1>
            <p className="type-body-lg text-muted-foreground">Guidance for creating media, building Power Studio workflows, connecting AI tools with MCP, and managing your usage.</p>
          </header>
          <HelpSearch appearance="new-direction" />
          <section aria-labelledby="contact-support" className="flex flex-col gap-4 rounded-card border border-border bg-card p-6 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
            <div className="max-w-2xl">
              <h2 id="contact-support" className="type-heading-md text-foreground">Still need help?</h2>
              <p className="type-body-md mt-2 text-muted-foreground">
                Tell us what you were trying to create and what happened. Include the creation ID or a screenshot when possible.
              </p>
              <p className="type-body-sm mt-3 flex items-center gap-2 text-muted-foreground">
                <Clock3 className="size-4" aria-hidden="true" />
                Usually replies within one business day
              </p>
            </div>
            <a
              href="mailto:shiwei@a47.ae"
              className="a47-press type-label-md inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-control bg-primary-dark px-5 text-primary-foreground hover-fine:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Mail className="size-4" aria-hidden="true" />
              Contact support
            </a>
          </section>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-6xl pb-12">
      <CreatorPageHeader
        title="Help Center"
        description="Find practical guidance for creating media, building Power Studio workflows, connecting AI tools with MCP, and managing your usage."
      />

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
          href="mailto:shiwei@a47.ae"
          className="mt-5 inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:mt-0"
        >
          <Mail className="size-4" aria-hidden="true" />
          Email support
        </a>
      </section>
    </div>
  )
}

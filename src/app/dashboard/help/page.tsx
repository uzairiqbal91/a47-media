import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Clock3, ExternalLink, Mail } from 'lucide-react'
import { FAQChatWidget } from '@/components/help/FAQChatWidget'
import { HelpSearch } from '@/components/help/HelpSearch'

export default async function HelpPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  return (
    <>
      <main className="mx-auto max-w-5xl pb-12">
        <header className="mb-10 border-b pb-6">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary">Creator support</p>
          <h1 className="font-display text-3xl font-semibold text-foreground lg:text-5xl">Help &amp; support</h1>
        </header>

        <section aria-labelledby="help-heading" className="mb-12">
          <h2 id="help-heading" className="mb-5 font-display text-3xl font-medium text-foreground">How can we help?</h2>
          <HelpSearch />
        </section>

        <section aria-labelledby="contact-support" className="border-t pt-7">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-start">
            <div>
              <h2 id="contact-support" className="font-display text-2xl font-medium text-foreground">Still need help?</h2>
              <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                Send us a message and include the asset or generation you need help with.
              </p>
            </div>
            <div className="space-y-3">
              <a href="mailto:support@a47media.com" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                <Mail className="size-4" aria-hidden="true" />
                Contact support
              </a>
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><Clock3 className="size-4" aria-hidden="true" />Usually replies within one business day</p>
            </div>
            <a href="https://status.openai.com/" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-editorial-teal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
              Check system status <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </div>
        </section>
      </main>
      <FAQChatWidget />
    </>
  )
}

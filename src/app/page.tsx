import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default function HomePage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100 text-gray-900">
      {/* Navigation */}
      <nav className="fixed top-0 w-full z-50 py-6 px-6 md:px-12 bg-card backdrop-blur-md border-b border-gray-200/50">
        <div className="max-w-[1200px] mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-primary flex items-center justify-center">
              <span className="text-white font-bold text-sm">A47</span>
            </div>
            <span className="font-semibold text-lg tracking-tight">Media Workbench</span>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/auth/login">
              <Button variant="ghost" size="sm">
                Sign In
              </Button>
            </Link>
            <Link href="/auth/sign-up">
              <Button size="sm">
                Get Started
              </Button>
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="pt-36 pb-24 px-6 md:px-12">
        <div className="max-w-[1200px] mx-auto">
          <div className="text-center max-w-3xl mx-auto">
            <h1 className="text-4xl md:text-6xl font-light tracking-tight leading-[1.1] mb-6 text-foreground">
              Transform news into{' '}
              <span className="font-medium text-primary">your</span>{' '}
              content
            </h1>
            <p className="text-lg md:text-xl text-muted-foreground font-normal leading-relaxed mb-10 max-w-2xl mx-auto">
              A calm, focused workspace that converts verified news into publish-ready
              video, audio, text, and graphics—all in your authentic brand voice.
            </p>
            <div className="flex items-center justify-center gap-4">
              <Link href="/auth/sign-up">
                <Button size="lg">
                  Start Creating
                </Button>
              </Link>
              <Link href="/dashboard">
                <Button variant="outline" size="lg">
                  View Dashboard
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Trust Statement */}
      <section className="py-16 px-6 md:px-12">
        <div className="max-w-[1200px] mx-auto">
          <div className="rounded-lg border bg-card p-8 md:p-12 text-center">
            <p className="text-lg md:text-xl text-muted-foreground font-normal leading-relaxed max-w-2xl mx-auto">
              "True simplicity is derived from so much more than just the absence of clutter.
              It's about bringing order to complexity."
            </p>
            <p className="text-sm text-muted-foreground/60 mt-4">Our design philosophy</p>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="py-20 px-6 md:px-12">
        <div className="max-w-[1200px] mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-4xl font-light tracking-tight mb-4">
              A focused workflow
            </h2>
            <p className="text-lg text-muted-foreground max-w-xl mx-auto">
              From source to published content, every step is intentional
            </p>
          </div>

          <div className="grid md:grid-cols-4 gap-6">
            {/* Step 1 */}
            <div className="text-center">
              <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
                <span className="text-primary font-semibold">1</span>
              </div>
              <h3 className="font-semibold text-foreground mb-2">Define Your Lens</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Capture your brand voice, audience, and editorial perspective
              </p>
            </div>

            {/* Step 2 */}
            <div className="text-center">
              <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
                <span className="text-primary font-semibold">2</span>
              </div>
              <h3 className="font-semibold text-foreground mb-2">Choose a Source</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Browse trending news and select what matters to your audience
              </p>
            </div>

            {/* Step 3 */}
            <div className="text-center">
              <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
                <span className="text-primary font-semibold">3</span>
              </div>
              <h3 className="font-semibold text-foreground mb-2">Shape the Story</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                AI generates angles and styles that match your unique perspective
              </p>
            </div>

            {/* Step 4 */}
            <div className="text-center">
              <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
                <span className="text-primary font-semibold">4</span>
              </div>
              <h3 className="font-semibold text-foreground mb-2">Publish</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Get production-ready video, audio, text, or graphics
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="py-20 px-6 md:px-12 bg-card">
        <div className="max-w-[1200px] mx-auto">
          <div className="grid md:grid-cols-2 gap-12 items-center">
            {/* Left: Feature List */}
            <div>
              <h2 className="text-3xl md:text-4xl font-light tracking-tight mb-8">
                Built for publishers who value clarity
              </h2>

              <div className="space-y-6">
                <div className="flex gap-4">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-semibold text-foreground mb-1">House Lens System</h3>
                    <p className="text-muted-foreground text-sm leading-relaxed">
                      Your brand voice, target audience, tone, and editorial perspective—captured once, applied everywhere.
                    </p>
                  </div>
                </div>

                <div className="flex gap-4">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-semibold text-foreground mb-1">Unified Library</h3>
                    <p className="text-muted-foreground text-sm leading-relaxed">
                      Sources and generated content in one place. No hunting through separate tabs.
                    </p>
                  </div>
                </div>

                <div className="flex gap-4">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-semibold text-foreground mb-1">Multi-Format Output</h3>
                    <p className="text-muted-foreground text-sm leading-relaxed">
                      Video scripts, podcast outlines, articles, and carousel graphics—from a single source.
                    </p>
                  </div>
                </div>

                <div className="flex gap-4">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-semibold text-foreground mb-1">Your Pipeline, Visible</h3>
                    <p className="text-muted-foreground text-sm leading-relaxed">
                      See what's in progress and what's complete. Always know where you left off.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Visual */}
            <div className="rounded-lg border bg-card p-8 shadow-lg">
              <div className="space-y-4">
                <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                  <div className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">Tech layoffs reshape AI hiring landscape</p>
                    <p className="text-xs text-muted-foreground">Step 5 of 7: Selecting Style</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                  <div className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">Central banks signal policy shift</p>
                    <p className="text-xs text-muted-foreground">Step 6 of 7: Reviewing Storyboard</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                  <div className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center">
                    <svg className="w-3 h-3 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">Climate summit outcomes analysis</p>
                    <p className="text-xs text-muted-foreground">Video Script • Completed</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                  <div className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center">
                    <svg className="w-3 h-3 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">Startup funding trends Q4 2024</p>
                    <p className="text-xs text-muted-foreground">Instagram Carousel • Completed</p>
                  </div>
                </div>
              </div>
              <p className="text-xs text-muted-foreground/60 text-center mt-6">Your content pipeline at a glance</p>
            </div>
          </div>
        </div>
      </section>

      {/* Simplicity Statement */}
      <section className="py-24 px-6 md:px-12">
        <div className="max-w-[800px] mx-auto text-center">
          <h2 className="text-3xl md:text-4xl font-light tracking-tight mb-6 text-foreground">
            Five navigation items. Not ten.
          </h2>
          <p className="text-lg text-muted-foreground leading-relaxed mb-8">
            Home. Create. Library. House Lens. Settings.<br />
            Everything you need. Nothing you don't.
          </p>
          <div className="flex items-center justify-center gap-6 text-sm text-muted-foreground/60">
            <span className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-primary" />
              Focused
            </span>
            <span className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-primary" />
              Intentional
            </span>
            <span className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-primary" />
              Calm
            </span>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-20 px-6 md:px-12 bg-neutral-900 text-white">
        <div className="max-w-[800px] mx-auto text-center">
          <h2 className="text-3xl md:text-4xl font-light tracking-tight mb-4">
            Ready to work with clarity?
          </h2>
          <p className="text-lg text-muted-foreground/60 mb-10">
            Join publishers who've simplified their content workflow
          </p>
          <Link href="/auth/sign-up">
            <Button size="lg">
              Get Started
            </Button>
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="py-10 px-6 md:px-12 bg-neutral-950 text-white">
        <div className="max-w-[1200px] mx-auto">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center">
                <span className="text-white font-bold text-xs">A47</span>
              </div>
              <span className="font-semibold">Media Workbench</span>
            </div>
            <p className="text-sm text-muted-foreground">
              © 2025 A47 Media Workbench. All rights reserved.
            </p>
          </div>
        </div>
      </footer>
    </div>
  )
}

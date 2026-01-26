import Link from 'next/link'
import { Button } from '@/components/ui/Button'

export default function HomePage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100 text-gray-900">
      {/* Navigation */}
      <nav className="fixed top-0 w-full z-50 py-6 px-6 md:px-12 bg-white/80 backdrop-blur-md border-b border-gray-200">
        <div className="max-w-[1400px] mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-brand flex items-center justify-center">
              <span className="text-white font-bold text-sm">PL</span>
            </div>
            <span className="font-bold text-lg">Publisher Lens</span>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/auth/login">
              <Button variant="ghost" size="sm">
                Login
              </Button>
            </Link>
            <Link href="/auth/sign-up">
              <Button variant="secondary" size="sm">
                Get Started
              </Button>
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="pt-32 pb-24 px-6 md:px-12">
        <div className="max-w-[1400px] mx-auto">
          <div className="text-center max-w-4xl mx-auto">
            <div className="text-[10px] font-black uppercase tracking-[0.2em] text-neutral-400 mb-6">
              AI-Powered Newsroom Platform
            </div>
            <h1 className="text-5xl md:text-7xl font-bold tracking-tighter leading-[0.9] mb-8">
              Transform News Into{' '}
              <span className="italic text-brand">Your</span>{' '}
              Content
            </h1>
            <p className="text-xl text-neutral-500 font-medium leading-relaxed mb-12">
              AI-powered platform that converts verified news into publish-ready
              content across video, audio, text, and graphics—all in your unique brand voice.
            </p>
            <div className="flex items-center justify-center gap-4">
              <Link href="/auth/sign-up">
                <Button variant="secondary" size="lg">
                  Start Creating Content
                </Button>
              </Link>
              <Link href="/dashboard">
                <Button variant="outline" size="lg">
                  Go to Dashboard
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Grid */}
      <section className="py-24 px-6 md:px-12">
        <div className="max-w-[1400px] mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold tracking-tight mb-6">
              Your Complete Content Pipeline
            </h2>
            <p className="text-xl text-neutral-500 max-w-2xl mx-auto">
              From trending news to published content in minutes, not hours
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            {/* House Lens */}
            <div className="bg-white/40 backdrop-blur-xl rounded-3xl border border-white/80 p-8 shadow-xl shadow-black/5">
              <div className="w-12 h-12 rounded-2xl bg-brand/10 flex items-center justify-center mb-6">
                <svg className="w-6 h-6 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                </svg>
              </div>
              <h3 className="text-2xl font-bold mb-4">House Lens</h3>
              <p className="text-neutral-500 leading-relaxed">
                Your unique brand voice, editorial perspective, and content patterns captured by AI
              </p>
            </div>

            {/* 7-Step Pipeline */}
            <div className="bg-white/40 backdrop-blur-xl rounded-3xl border border-white/80 p-8 shadow-xl shadow-black/5">
              <div className="w-12 h-12 rounded-2xl bg-brand/10 flex items-center justify-center mb-6">
                <svg className="w-6 h-6 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
              </div>
              <h3 className="text-2xl font-bold mb-4">7-Step Wizard</h3>
              <p className="text-neutral-500 leading-relaxed">
                Article → Lens → Format → Angles → Style → Storyboard → Content
              </p>
            </div>

            {/* Multi-Format */}
            <div className="bg-white/40 backdrop-blur-xl rounded-3xl border border-white/80 p-8 shadow-xl shadow-black/5">
              <div className="w-12 h-12 rounded-2xl bg-brand/10 flex items-center justify-center mb-6">
                <svg className="w-6 h-6 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                </svg>
              </div>
              <h3 className="text-2xl font-bold mb-4">Multi-Format</h3>
              <p className="text-neutral-500 leading-relaxed">
                Video, audio, text, and graphics - all from a single news source
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-24 px-6 md:px-12 bg-neutral-900 text-white">
        <div className="max-w-[1400px] mx-auto text-center">
          <h2 className="text-4xl md:text-5xl font-bold tracking-tight mb-6">
            Ready to Transform Your Newsroom?
          </h2>
          <p className="text-xl text-neutral-400 mb-12 max-w-2xl mx-auto">
            Join publishers who are creating content 10x faster while maintaining their unique voice
          </p>
          <Link href="/auth/sign-up">
            <Button variant="secondary" size="lg">
              Get Started Free
            </Button>
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="py-12 px-6 md:px-12 bg-neutral-950 text-white">
        <div className="max-w-[1400px] mx-auto">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-brand flex items-center justify-center">
                <span className="text-white font-bold text-sm">PL</span>
              </div>
              <span className="font-bold">Publisher Lens</span>
            </div>
            <p className="text-sm text-neutral-400">
              © 2025 Publisher Lens. All rights reserved.
            </p>
          </div>
        </div>
      </footer>
    </div>
  )
}
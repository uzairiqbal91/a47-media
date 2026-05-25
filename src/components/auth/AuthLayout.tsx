import Image from 'next/image'
import Link from 'next/link'
import { LoopingVideo } from '@/components/marketing/LoopingVideo'

interface AuthLayoutProps {
  children: React.ReactNode
  /** Caption rendered beneath the pipeline plate on the brand panel. State-reactive
   *  (e.g. "Check your inbox."); falls back to the on-voice default. */
  tagline?: string
}

export function AuthLayout({
  children,
  tagline = 'Your masthead’s voice, every format. No editors in the loop.',
}: AuthLayoutProps) {
  return (
    <div className="flex min-h-screen">
      {/* Left brand panel — hidden on mobile */}
      <div className="relative hidden flex-col items-center justify-center bg-secondary lg:flex lg:w-[480px] xl:w-[560px]">
        <div className="flex w-full max-w-[480px] flex-col items-center px-10">
          <Image
            src="/a47-logo.png"
            alt="A47 Media"
            width={200}
            height={51}
            priority
            className="brightness-0 invert"
          />

          {/* Framed pipeline plate — the six agents running a story, source to published */}
          <div className="mt-12 w-full overflow-hidden rounded-sm border border-white/15 bg-editorial-bg">
            <div className="aspect-[1600/540]">
              <LoopingVideo
                src="/marketing/agentic-newstoom/six-agent-pipeline.mp4"
                poster="/marketing/agentic-newstoom/six-agent-pipeline-poster.jpg"
              />
            </div>
          </div>

          {/* Kicker — rust on ink, mirrors the sidebar active state */}
          <p className="mt-10 font-sans text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            The agentic newsroom
          </p>

          {/* Caption — state-reactive on-voice line */}
          <p className="mt-3 text-center font-display text-lg font-medium leading-snug text-white/90">
            {tagline}
          </p>
        </div>
      </div>

      {/* Right form panel */}
      <div className="flex flex-1 flex-col">
        {/* Mobile logo bar */}
        <div className="flex items-center justify-center py-8 lg:hidden">
          <Link href="/" className="transition-opacity hover:opacity-80">
            <Image
              src="/a47-logo.png"
              alt="A47 Media"
              width={140}
              height={36}
              priority
            />
          </Link>
        </div>

        {/* Form area — vertically centered */}
        <div className="flex flex-1 items-center justify-center px-5 pb-12 sm:px-8 lg:px-16 lg:pb-0">
          <div className="w-full max-w-[440px]">{children}</div>
        </div>
      </div>
    </div>
  )
}

import Image from 'next/image'
import Link from 'next/link'

interface AuthLayoutProps {
  children: React.ReactNode
  /** Tagline displayed below the logo on the brand panel */
  tagline?: string
}

export function AuthLayout({ children, tagline = 'AI-powered content at scale.' }: AuthLayoutProps) {
  return (
    <div className="flex min-h-screen">
      {/* Left brand panel — hidden on mobile */}
      <div className="relative hidden lg:flex lg:w-[480px] xl:w-[560px] flex-col items-center justify-center bg-secondary overflow-hidden">
        {/* Subtle diagonal accent lines */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              'repeating-linear-gradient(135deg, transparent, transparent 60px, rgba(255,255,255,1) 60px, rgba(255,255,255,1) 61px)',
          }}
        />

        {/* Subtle radial glow behind logo */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse at 50% 45%, rgba(237,39,64,0.06) 0%, transparent 70%)',
          }}
        />

        <div className="relative z-10 flex flex-col items-center px-12">
          <Image
            src="/a47-logo.png"
            alt="A47 Media"
            width={220}
            height={56}
            priority
            className="brightness-0 invert"
          />
          <p className="mt-6 text-center font-sans text-base font-medium tracking-wide text-white/50">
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

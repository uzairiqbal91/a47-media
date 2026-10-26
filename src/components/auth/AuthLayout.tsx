import Image from 'next/image'
import Link from 'next/link'
import { AuthMosaic } from './AuthMosaic'
import { useNewDirection } from '@/lib/dashboard/new-direction-context'
import { NewDirectionAuthLayout } from './NewDirectionAuthLayout'

interface AuthLayoutProps {
  children: React.ReactNode
  /** Retained for success states so the auth contract stays stable. */
  tagline?: string
}

export function AuthLayout({
  children,
  tagline,
}: AuthLayoutProps) {
  const newDirection = useNewDirection()
  if (newDirection) return <NewDirectionAuthLayout tagline={tagline}>{children}</NewDirectionAuthLayout>
  return (
    <div className="theme-creator flex min-h-screen bg-background">
      <AuthMosaic />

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
        <footer className="px-5 pb-6 text-center text-xs text-muted-foreground sm:px-8 lg:px-16">
          {tagline && <p className="mb-3">{tagline}</p>}
          Need help?{' '}
          <a href="https://docs.a47media.com/" className="font-semibold text-foreground underline underline-offset-4 hover:text-primary">
            Help Center
          </a>
        </footer>
      </div>
    </div>
  )
}

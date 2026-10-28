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
  return <NewDirectionAuthLayout tagline={tagline}>{children}</NewDirectionAuthLayout>
}

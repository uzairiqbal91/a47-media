'use client'

import { useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { Fingerprint, KeyRound, Mail, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ChangePasswordModal } from './ChangePasswordModal'

function providerName(provider: string) {
  if (provider === 'email') return 'Email and password'
  if (provider === 'github') return 'GitHub'
  return provider.charAt(0).toUpperCase() + provider.slice(1)
}

export function AccountSecurityTab({ user, hasPassword }: { user: User; hasPassword: boolean | null }) {
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [passwordAdded, setPasswordAdded] = useState(false)
  const providers = Array.from(new Set((user.identities ?? []).map((identity) => identity.provider).filter(Boolean)))
  const passwordIsConfigured = hasPassword || passwordAdded
  const passwordStatusUnavailable = hasPassword === null && !passwordAdded
  const passwordMode = passwordIsConfigured ? 'change' : 'add'
  return (
    <div className="max-w-2xl space-y-4">
      <section aria-labelledby="sign-in-heading" className="rounded-lg border border-border bg-card p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <Fingerprint className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" />
          <div>
            <h3 id="sign-in-heading" className="font-display text-xl font-medium">Sign-in methods</h3>
            <p className="mt-1 text-sm text-muted-foreground">These methods come directly from your account identity.</p>
          </div>
        </div>
        <dl className="mt-5 divide-y divide-border">
          <div className="flex flex-wrap items-center justify-between gap-2 py-4 first:pt-0">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <dt className="text-sm font-medium text-foreground">Email</dt>
            </div>
            <dd className="break-all text-sm text-muted-foreground">{user.email ?? 'No email address available'}</dd>
          </div>
          {providers.length > 0 ? providers.map((provider) => (
            <div key={provider} className="flex items-center justify-between gap-4 py-4 last:pb-0">
              <div className="flex items-center gap-2">
                {provider === 'google' ? (
                  <span
                    data-testid="google-g-mark"
                    className="inline-flex h-5 w-5 items-center justify-center bg-[conic-gradient(from_45deg,#4285f4_0_25%,#34a853_25%_50%,#fbbc05_50%_75%,#ea4335_75%_100%)] bg-clip-text text-base font-bold leading-none text-transparent"
                    aria-hidden="true"
                  >
                    G
                  </span>
                ) : provider === 'email' ? (
                  <Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                ) : null}
                <dt className="text-sm font-medium text-foreground">{providerName(provider)}</dt>
              </div>
              <dd className="text-sm text-muted-foreground">Connected</dd>
            </div>
          )) : (
            <div className="py-4 text-sm text-muted-foreground">No sign-in providers are available to display.</div>
          )}
        </dl>
      </section>

      <section aria-labelledby="password-heading" className="rounded-lg border border-border bg-card p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <KeyRound className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" />
          <div>
            <h3 id="password-heading" className="font-display text-xl font-medium">Password</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {passwordStatusUnavailable
                ? 'Password status is temporarily unavailable.'
                : passwordIsConfigured
                ? 'Use a unique password with at least eight characters.'
                : 'Google will remain connected as a sign-in method.'}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          className="mt-5"
          disabled={passwordStatusUnavailable}
          onClick={() => setPasswordOpen(true)}
        >
          {passwordStatusUnavailable ? 'Password status unavailable' : passwordIsConfigured ? 'Change password' : 'Add password'}
        </Button>
      </section>

      <section aria-labelledby="security-note-heading" className="flex gap-3 rounded-lg border border-primary/15 bg-primary/5 p-5">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div>
          <h3 id="security-note-heading" className="text-sm font-medium text-foreground">Account security</h3>
          <p className="mt-1 text-sm text-muted-foreground">A47 shows only the sign-in methods supplied by your account. Device and session controls are managed by your identity provider.</p>
        </div>
      </section>

      <ChangePasswordModal
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        mode={passwordMode}
        userEmail={user.email ?? ''}
        onPasswordUpdated={() => setPasswordAdded(true)}
      />
    </div>
  )
}

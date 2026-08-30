'use client'

import { useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { KeyRound, Mail, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ChangePasswordModal } from './ChangePasswordModal'

function providerName(provider: string) { if (provider === 'email') return 'Email and password'; return provider === 'github' ? 'GitHub' : provider.charAt(0).toUpperCase() + provider.slice(1) }

export function AccountSecurityTab({ user }: { user: User }) {
  const [passwordOpen, setPasswordOpen] = useState(false)
  const providers = Array.from(new Set((user.identities ?? []).map((identity) => identity.provider).filter(Boolean)))
  const hasEmailIdentity = providers.includes('email')
  return <div className="max-w-2xl space-y-8">
    <section aria-labelledby="sign-in-heading" className="border-b border-border pb-8"><div className="flex items-start gap-3"><Mail className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" /><div><h3 id="sign-in-heading" className="font-display text-xl font-medium">Sign-in methods</h3><p className="mt-1 text-sm text-muted-foreground">These methods come directly from your account identity.</p></div></div><dl className="mt-6 divide-y divide-border border-y border-border"><div className="flex items-center justify-between gap-4 py-4"><dt className="text-sm font-medium text-foreground">Email</dt><dd className="text-sm text-muted-foreground">{user.email ?? 'No email address available'}</dd></div>{providers.length > 0 ? providers.map((provider) => <div key={provider} className="flex items-center justify-between gap-4 py-4"><dt className="text-sm font-medium text-foreground">{providerName(provider)}</dt><dd className="text-sm text-muted-foreground">Connected</dd></div>) : <div className="py-4 text-sm text-muted-foreground">No sign-in providers are available to display.</div>}</dl></section>
    {hasEmailIdentity && <section aria-labelledby="password-heading" className="border-b border-border pb-8"><div className="flex items-start gap-3"><KeyRound className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" /><div><h3 id="password-heading" className="font-display text-xl font-medium">Password</h3><p className="mt-1 text-sm text-muted-foreground">Use a unique password with at least eight characters.</p></div></div><Button type="button" variant="outline" className="mt-5" onClick={() => setPasswordOpen(true)}>Change password</Button></section>}
    <section aria-labelledby="security-note-heading" className="flex gap-3 bg-accent p-4"><ShieldCheck className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" /><div><h3 id="security-note-heading" className="text-sm font-medium text-foreground">Account security</h3><p className="mt-1 text-sm text-muted-foreground">A47 shows only the sign-in methods supplied by your account. Device and session controls are managed by your identity provider.</p></div></section>
    <ChangePasswordModal open={passwordOpen} onOpenChange={setPasswordOpen} />
  </div>
}

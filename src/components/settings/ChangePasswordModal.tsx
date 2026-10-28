'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { TurnstileChallenge, useAuthChallenge } from '@/components/auth/TurnstileChallenge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AlertCircle, CheckCircle, Eye, EyeOff, Lock } from 'lucide-react'
import { PlainButton } from '@/components/ui/plain-button'

interface ChangePasswordModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'add' | 'change'
  userEmail: string
  onPasswordUpdated: () => void
}

export function ChangePasswordModal({ open, onOpenChange, mode, userEmail, onPasswordUpdated }: ChangePasswordModalProps) {
  const challenge = useAuthChallenge()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [verificationCode, setVerificationCode] = useState('')
  const [verificationSent, setVerificationSent] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setMessage(null)

    if (newPassword.length < 8) {
      setMessage({ type: 'error', text: 'Password must be at least 8 characters' })
      return
    }

    if (newPassword !== confirmPassword) {
      setMessage({ type: 'error', text: 'Passwords do not match' })
      return
    }

    setIsLoading(true)
    try {
      const supabase = createClient()

      if (mode === 'add' && !verificationSent) {
        const { error } = await supabase.auth.reauthenticate()
        if (error) {
          setMessage({ type: 'error', text: 'Failed to send verification code' })
          return
        }
        setVerificationSent(true)
        return
      }

      if (mode === 'change') {
        if (!challenge.ready) {
          setMessage({ type: 'error', text: 'Please wait for verification, or retry it below.' })
          return
        }
        if (!userEmail || !currentPassword) {
          setMessage({ type: 'error', text: 'Current password is required' })
          return
        }
        const { error } = await supabase.auth.signInWithPassword({
          email: userEmail,
          password: currentPassword,
          ...(challenge.options.captchaToken ? { options: challenge.options } : {}),
        })
        if (error) {
          setMessage({ type: 'error', text: error.code === 'invalid_credentials'
            ? 'Current password is incorrect'
            : 'Password verification failed. Retry verification and try again.' })
          return
        }
      }

      if (mode === 'add' && !verificationCode.trim()) {
        setMessage({ type: 'error', text: 'Verification code is required' })
        return
      }

      const attributes = mode === 'add'
        ? { password: newPassword, nonce: verificationCode.trim() }
        : { password: newPassword }
      const { error } = await supabase.auth.updateUser(attributes)
      if (error) {
        setMessage({
          type: 'error',
          text: mode === 'add'
            ? 'Verification code is invalid or expired'
            : 'Failed to change password',
        })
        return
      }

      setMessage({
        type: 'success',
        text: mode === 'add' ? 'Password added successfully' : 'Password changed successfully',
      })
      onPasswordUpdated()
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setVerificationCode('')
      setVerificationSent(false)
      setShowCurrentPassword(false)
      setShowNewPassword(false)
      setShowConfirmPassword(false)
      setTimeout(() => onOpenChange(false), 1500)
    } catch (error) {
      console.error('[ChangePasswordModal] Error:', error)
      setMessage({ type: 'error', text: 'Unable to update password' })
    } finally {
      setIsLoading(false)
      challenge.reset()
    }
  }

  const handleClose = (open: boolean) => {
    if (!open) {
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setVerificationCode('')
      setVerificationSent(false)
      setShowCurrentPassword(false)
      setShowNewPassword(false)
      setShowConfirmPassword(false)
      setMessage(null)
    }
    onOpenChange(open)
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent kind="form" className="theme-creator">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-sans text-xl font-semibold">
            <Lock className="h-5 w-5" />
            {mode === 'add' ? 'Add password' : 'Change password'}
          </DialogTitle>
          <DialogDescription>
            {mode === 'add'
              ? 'Add password authentication without disconnecting your existing sign-in methods.'
              : 'Choose a new password for your account.'}
          </DialogDescription>
        </DialogHeader>

        {message && (
          <div className={`p-3 rounded-lg text-sm flex items-center gap-2 ${
            message.type === 'success'
              ? 'bg-success/[0.08] border border-success/30 text-success'
              : 'bg-destructive/5 border border-destructive/20 text-destructive'
          }`} role="alert">
            {message.type === 'success' ? <CheckCircle className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            {message.text}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'change' && (
            <div className="space-y-2">
              <Label htmlFor="current-password" className="font-sans text-xs font-semibold uppercase text-muted-foreground">
                Current password
              </Label>
              <div className="relative">
                <Input
                  id="current-password"
                  type={showCurrentPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="h-11 rounded-lg pr-11"
                  autoComplete="current-password"
                />
                <PlainButton
                  type="button"
                  onClick={() => setShowCurrentPassword((visible) => !visible)}
                  aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                  className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showCurrentPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </PlainButton>
              </div>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="new-password" className="font-sans font-semibold text-xs uppercase text-muted-foreground">
              New password
            </Label>
            <div className="relative">
              <Input
                id="new-password"
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="h-11 rounded-lg pr-11"
                autoComplete="new-password"
              />
              <PlainButton
                type="button"
                onClick={() => setShowNewPassword((visible) => !visible)}
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showNewPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </PlainButton>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm-password" className="font-sans font-semibold text-xs uppercase text-muted-foreground">
              Confirm password
            </Label>
            <div className="relative">
              <Input
                id="confirm-password"
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="h-11 rounded-lg pr-11"
                autoComplete="new-password"
              />
              <PlainButton
                type="button"
                onClick={() => setShowConfirmPassword((visible) => !visible)}
                aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showConfirmPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </PlainButton>
            </div>
          </div>
          {mode === 'add' && verificationSent && (
            <div className="space-y-2">
              <Label htmlFor="verification-code" className="font-sans text-xs font-semibold uppercase text-muted-foreground">
                Verification code
              </Label>
              <Input
                id="verification-code"
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                className="h-11 rounded-lg"
              />
              <p className="text-xs text-muted-foreground">Enter the code sent to your email.</p>
            </div>
          )}
          {open && mode === 'change' && <TurnstileChallenge action="password_change" onToken={challenge.setToken} resetKey={challenge.resetKey} />}
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" className="rounded-lg" onClick={() => handleClose(false)} disabled={isLoading}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                isLoading
                || !newPassword
                || !confirmPassword
                || (mode === 'change' && !currentPassword)
                || (mode === 'change' && !challenge.ready)
                || (mode === 'add' && verificationSent && !verificationCode.trim())
              }
              className="rounded-lg font-sans"
            >
              {isLoading
                ? mode === 'add' && !verificationSent ? 'Sending...' : 'Saving...'
                : mode === 'add' && !verificationSent ? 'Send verification code'
                : mode === 'add' ? 'Add password'
                : 'Change password'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

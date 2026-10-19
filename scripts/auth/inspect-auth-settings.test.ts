// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { publicAuthSettings } from './inspect-auth-settings'

describe('redacted auth settings', () => {
  it('reports protection status and native limits without leaking credentials', () => {
    const result = publicAuthSettings({
      security_captcha_enabled: true, security_captcha_provider: 'turnstile', security_captcha_secret: 'secret-captcha',
      hook_before_user_created_enabled: true, hook_before_user_created_uri: 'https://hook.test?secret=private', hook_before_user_created_secrets: 'secret-hook',
      smtp_host: 'mail.test', smtp_pass: 'secret-password', smtp_max_frequency: 60, mailer_autoconfirm: false,
      rate_limit_otp: 30, rate_limit_token_refresh: 1800, rate_limit_unknown_secret: 'secret-rate',
    })
    expect(result).toMatchObject({ security_captcha_enabled: true, hook_before_user_created_enabled: true, smtp_max_frequency: 60, rate_limit_otp: 30, mailer_autoconfirm: false })
    expect(JSON.stringify(result)).not.toMatch(/secret|private|mail\.test/)
  })
})

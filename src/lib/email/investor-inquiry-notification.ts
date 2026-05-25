import { Resend } from 'resend'

/**
 * Sends the internal "new investor inquiry" notification when the public
 * /investors form is submitted. This runs *after* the row is written to
 * `investor_inquiries`, so the database is always the source of truth — email
 * is a best-effort notification on top. It never throws: a send failure is
 * logged and swallowed so the visitor still sees a success state and we never
 * lose the inquiry.
 *
 * Routing is env-driven. Each recipient var accepts a single address or a
 * comma-separated list:
 *   INVESTOR_NOTIFY_TO   default andre@a47.ae, ali@a47.ae
 *   INVESTOR_NOTIFY_FROM default A47 Media <investors@mail.a47media.com>
 *                        (domain must be verified in Resend, or the send is
 *                        rejected — mail.a47media.com is the verified sender)
 *
 * If RESEND_API_KEY is unset the send is skipped entirely (no-op) — useful for
 * local dev and preview builds without credentials.
 */

export type InvestorInquiryNotification = {
  name: string
  email: string
  firm?: string | null
  role?: string | null
  message?: string | null
}

const DEFAULT_TO = 'andre@a47.ae, ali@a47.ae'
const DEFAULT_FROM = 'A47 Media <investors@mail.a47media.com>'

/** Split a comma-separated env value into a clean address list. */
function parseAddresses(value: string | undefined, fallback: string): string[] {
  const raw = value ?? fallback
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function row(label: string, value?: string | null): string {
  if (!value) return ''
  const safe = escapeHtml(value).replace(/\n/g, '<br />')
  return `
    <tr>
      <td style="padding:6px 16px 6px 0;vertical-align:top;color:#8a8578;font:600 11px/1.4 Helvetica,Arial,sans-serif;text-transform:uppercase;letter-spacing:1.4px;white-space:nowrap;">${escapeHtml(label)}</td>
      <td style="padding:6px 0;vertical-align:top;color:#1a1814;font:400 15px/1.55 Helvetica,Arial,sans-serif;">${safe}</td>
    </tr>`
}

function buildHtml(inquiry: InvestorInquiryNotification): string {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f9fafb;padding:32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #e3ddcf;">
            <tr>
              <td style="padding:32px 32px 8px;border-top:2px solid #b8451e;">
                <p style="margin:0 0 4px;color:#8a8578;font:600 11px/1 Helvetica,Arial,sans-serif;text-transform:uppercase;letter-spacing:2px;">A47 Media · New investor inquiry</p>
                <h1 style="margin:0;color:#1a1a1a;font:500 26px/1.2 Georgia,'Times New Roman',serif;">${escapeHtml(inquiry.name)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 32px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  ${row('Email', inquiry.email)}
                  ${row('Firm', inquiry.firm)}
                  ${row('Role', inquiry.role)}
                  ${row('Message', inquiry.message)}
                </table>
                <p style="margin:28px 0 0;color:#8a8578;font:400 12px/1.5 Helvetica,Arial,sans-serif;">
                  Reply directly to this email to respond to ${escapeHtml(inquiry.name)}.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

function buildText(inquiry: InvestorInquiryNotification): string {
  const lines = [
    'A47 Media — New investor inquiry',
    '',
    `Name:    ${inquiry.name}`,
    `Email:   ${inquiry.email}`,
  ]
  if (inquiry.firm) lines.push(`Firm:    ${inquiry.firm}`)
  if (inquiry.role) lines.push(`Role:    ${inquiry.role}`)
  if (inquiry.message) lines.push('', 'Message:', inquiry.message)
  lines.push('', `Reply directly to this email to respond to ${inquiry.name}.`)
  return lines.join('\n')
}

export async function sendInvestorInquiryNotification(
  inquiry: InvestorInquiryNotification,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    console.info(
      '[sendInvestorInquiryNotification] RESEND_API_KEY not set — skipping email notification.',
    )
    return
  }

  try {
    const resend = new Resend(apiKey)
    const subject = inquiry.firm
      ? `New investor inquiry — ${inquiry.name} · ${inquiry.firm}`
      : `New investor inquiry — ${inquiry.name}`

    const { error } = await resend.emails.send({
      from: process.env.INVESTOR_NOTIFY_FROM || DEFAULT_FROM,
      to: parseAddresses(process.env.INVESTOR_NOTIFY_TO, DEFAULT_TO),
      replyTo: inquiry.email,
      subject,
      html: buildHtml(inquiry),
      text: buildText(inquiry),
    })

    if (error) {
      console.error('[sendInvestorInquiryNotification] Resend returned an error:', error)
    }
  } catch (err) {
    console.error('[sendInvestorInquiryNotification] unexpected error:', err)
  }
}

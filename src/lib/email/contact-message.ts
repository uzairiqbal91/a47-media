import { Resend } from 'resend'

/**
 * Sends a message written on the public /contact page (ENG-1186) to the team inbox. Unlike the
 * investors form there is no database row behind it, so the email IS the record: the caller
 * must tell the visitor when the send fails, never swallow it.
 *
 * Routing is env-driven (comma-separated lists allowed):
 *   CONTACT_NOTIFY_TO   default andre@a47.ae (Fish, 13 Oct; was ali@a47.ae)
 *   CONTACT_NOTIFY_FROM default A47 Media <contact@mail.a47media.com>
 *                       (mail.a47media.com is the domain verified in Resend)
 * Reply-To is the visitor, so answering the email answers them.
 *
 * Without RESEND_API_KEY nothing is sent and the result is 'skipped' (local dev, previews).
 */

export type ContactMessage = { email: string; about: string; message: string }
export type ContactSendResult = 'sent' | 'skipped' | 'failed'

const DEFAULT_TO = 'andre@a47.ae'
const DEFAULT_FROM = 'A47 Media <contact@mail.a47media.com>'

function parseAddresses(value: string | undefined, fallback: string): string[] {
  return (value ?? fallback)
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

export function contactSubject(msg: ContactMessage): string {
  return msg.about ? `Contact form: ${msg.about}` : `Contact form: message from ${msg.email}`
}

function buildHtml(msg: ContactMessage): string {
  const body = escapeHtml(msg.message).replace(/\n/g, '<br />')
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f7f8f9;padding:32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f8f9;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #e2e5e9;">
            <tr>
              <td style="padding:28px 32px 8px;border-top:2px solid #973126;">
                <p style="margin:0 0 6px;color:#5f6368;font:600 11px/1 Helvetica,Arial,sans-serif;text-transform:uppercase;letter-spacing:1.6px;">a47media.com · Contact form</p>
                <h1 style="margin:0;color:#242424;font:500 22px/1.3 Georgia,'Times New Roman',serif;">${escapeHtml(msg.about || 'New message')}</h1>
                <p style="margin:8px 0 0;color:#5f6368;font:400 14px/1.4 Helvetica,Arial,sans-serif;">From ${escapeHtml(msg.email)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 32px;color:#242424;font:400 15px/1.6 Helvetica,Arial,sans-serif;">
                ${body}
                <p style="margin:28px 0 0;color:#5f6368;font:400 12px/1.5 Helvetica,Arial,sans-serif;">Reply to this email to answer ${escapeHtml(msg.email)}.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

function buildText(msg: ContactMessage): string {
  return [
    'a47media.com contact form',
    '',
    `From:  ${msg.email}`,
    `About: ${msg.about || '(no subject)'}`,
    '',
    msg.message,
    '',
    `Reply to this email to answer ${msg.email}.`,
  ].join('\n')
}

export async function sendContactMessage(msg: ContactMessage): Promise<ContactSendResult> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    console.info('[sendContactMessage] RESEND_API_KEY not set, skipping send.')
    return 'skipped'
  }
  try {
    const resend = new Resend(apiKey)
    const { error } = await resend.emails.send({
      from: process.env.CONTACT_NOTIFY_FROM || DEFAULT_FROM,
      to: parseAddresses(process.env.CONTACT_NOTIFY_TO, DEFAULT_TO),
      replyTo: msg.email,
      subject: contactSubject(msg),
      html: buildHtml(msg),
      text: buildText(msg),
    })
    if (error) {
      console.error('[sendContactMessage] Resend returned an error:', error)
      return 'failed'
    }
    return 'sent'
  } catch (err) {
    console.error('[sendContactMessage] unexpected error:', err)
    return 'failed'
  }
}

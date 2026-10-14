import type { Metadata } from 'next'
import { CAL_BOOKING_URL } from '@/components/marketing/editorial/constants'
import { ContactForm } from '@/components/site/ContactForm'
import { LocalTime } from '@/components/site/LocalTime'

export const metadata: Metadata = {
  title: 'Contact',
  description:
    'Write to the A47 Media team from this page, book a call about Mission Control, or find our Dubai and Kuala Lumpur offices.',
  alternates: { canonical: '/contact' },
}

const OFFICES = [
  {
    city: 'Dubai',
    role: 'Headquarters',
    timeZone: 'Asia/Dubai',
    lines: ['A47 Media Inc.', 'Building 3, Dubai Media City', 'Dubai, United Arab Emirates'],
  },
  {
    city: 'Kuala Lumpur',
    role: 'Engineering',
    timeZone: 'Asia/Kuala_Lumpur',
    lines: ['Level 8, Bangunan AICB', '10 Jalan Dato Onn', 'Kuala Lumpur 50480, Malaysia'],
  },
]

// Fish's pick E (Claude Design canvas, 11 Oct): a mail window to Andre (was Ali until 13 Oct), centred under the heading,
// then Mission Control and the two offices in one row.
export default function ContactPage() {
  return (
    <div className="wrap page contact">
      <header className="page-head centered">
        <h1>Contact us</h1>
        <p className="lede">Drop us a note below, our team will get back to you in time.</p>
      </header>

      <ContactForm />

      <section className="contact-more" aria-label="More ways to reach us">
        <div className="more">
          <h2>Mission Control for your brand</h2>
          <p>We plan and draft your Instagram posts. You approve each one.</p>
          <a className="textlink" href={CAL_BOOKING_URL} target="_blank" rel="noopener noreferrer">
            Book a 30-minute call<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
        {OFFICES.map((o) => (
          <div className="more" key={o.city}>
            <h3>{o.city}</h3>
            <p className="meta">{o.role} · <LocalTime timeZone={o.timeZone} /> local</p>
            <address>
              {o.lines.map((l) => <span key={l}>{l}</span>)}
            </address>
          </div>
        ))}
      </section>
    </div>
  )
}

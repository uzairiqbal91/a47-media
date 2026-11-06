import type { Metadata } from 'next'
import { SITE_OG_IMAGE } from '@/lib/seo/site'
import Image from 'next/image'
import { ContactForm } from '@/components/site/ContactForm'
import { ShowcaseGallery } from '@/components/showcase/ShowcaseGallery'
import { listPortfolioPieces } from '@/lib/portfolio/store'
import { startIndex } from '@/lib/portfolio/pieces'
import '@/components/showcase/showcase.css'

const title = 'Showcase'
const description = 'Brand films, ads, animation and launches made by A47: on our AI media platform and in our studio.'

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/showcase' },
  openGraph: { title: `${title} | A47 Media`, description, url: '/showcase', images: [SITE_OG_IMAGE] },
}

// Staff changes refresh it at once (revalidatePath in the staff actions and the upload route).
export const revalidate = 300

async function visiblePieces() {
  try {
    return await listPortfolioPieces({ visibleOnly: true })
  } catch (err) {
    // A build that runs before the portfolio migration (or a database hiccup) shows the empty
    // gallery instead of failing the deployment; the next refresh tries again.
    console.error('[showcase] pieces unavailable', err instanceof Error ? err.message : err)
    return []
  }
}

/** ENG-1783 — the A47 showcase: the curved wall of pieces, then a way to get in touch. */
export default async function ShowcasePage() {
  const pieces = await visiblePieces()
  return (
    <div className="sc">
      <ShowcaseGallery pieces={pieces} start={startIndex(pieces)} />

      <section className="sc-contact wrap" aria-labelledby="sc-contact-title">
        <div className="sc-contact-art">
          <Image src="/showcase/bust-camera.webp" alt="A white marble bust looking through a carved film camera" width={960} height={960} sizes="(max-width: 900px) 100vw, 40vw" />
        </div>
        <div className="sc-contact-text">
          <p className="eyebrow">Work with us</p>
          <h2 id="sc-contact-title">Like what you see? Let’s make yours.</h2>
          <p className="lede">Tell us what you are launching or selling, and we will come back with ideas.</p>
          <ContactForm />
        </div>
      </section>
    </div>
  )
}

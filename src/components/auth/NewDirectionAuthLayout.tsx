import Image from 'next/image'
import Link from 'next/link'
import type { ReactNode } from 'react'

/**
 * A47 New Direction · auth split layout (Figma A1–A6, 90:454…). Look only.
 * Goes to: src/components/auth/NewDirectionAuthLayout.tsx (AuthLayout renders it when the flag is on).
 *
 * Left (≥1024): the charcoal stage with a wall of real A47 outputs (decorative: aria-hidden, alt="";
 *   public/studio/outputs, from the landing's real examples: no stock, no brand-book photos) and one
 *   line of copy on a raised card. Right: the white form panel, logo top-left, "Need help?" top-right,
 *   form centred at 400 wide. Phone: the wall is hidden (phone layouts are ENG-879).
 */

const WALL = [
  ['knafeh', 'rooftop', 'necklace'],
  ['dune', 'perfume', 'run'],
  ['car', 'kitchen', 'flatlay', 'sneakerbox'],
] as const

export function NewDirectionAuthLayout({ children, tagline }: { children: ReactNode; tagline?: string }) {
  return (
    <div className="theme-creator theme-a47 flex min-h-screen bg-card">
      <aside aria-hidden="true" className="stage-surface relative hidden w-1/2 max-w-[720px] shrink-0 overflow-hidden lg:block">
        <div className="absolute inset-0 grid grid-cols-3 gap-2 p-2">
          {WALL.map((column, index) => (
            <div key={index} className={index === 1 ? '-mt-16 flex flex-col gap-2' : 'flex flex-col gap-2'}>
              {column.map((name) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={name} src={`/studio/outputs/${name}.jpg`} alt="" className="w-full rounded-card object-cover" />
              ))}
            </div>
          ))}
        </div>
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-stage via-stage/70 to-transparent" />
        <div className="absolute bottom-8 left-8 right-8 flex flex-col gap-2 rounded-card bg-card p-6">
          <p className="type-heading-md text-foreground">Your next post starts here</p>
          <p className="type-body-sm text-muted-foreground">Video, images and voice, made from one sentence. Every example here was made in A47.</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between px-6 py-6 lg:px-12">
          <Link href="/" className="rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Image src="/brand/a47-media-horizontal-two-tone.svg" alt="A47 Media" width={132} height={28} priority />
          </Link>
          <p className="type-body-sm text-muted-foreground">
            Need help?{' '}
            <a href="mailto:shiwei@a47.ae" className="type-label-md text-primary underline-offset-4 hover:underline">
              Contact us
            </a>
          </p>
        </header>
        <main className="flex flex-1 items-center justify-center px-6 pb-12 lg:px-12">
          <div className="w-full max-w-[400px]">{children}</div>
        </main>
        {tagline && <p className="type-body-sm px-6 pb-6 text-center text-muted-foreground lg:px-12">{tagline}</p>}
      </div>
    </div>
  )
}

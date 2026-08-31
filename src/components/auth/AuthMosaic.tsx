import Image from 'next/image'

const inspiration = [
  {
    src: '/inspiration/images/monumental-gateway.webp',
    className: 'col-start-1 col-end-8 row-start-1 row-end-6',
  },
  {
    src: '/inspiration/images/floral-portrait.webp',
    className: 'col-start-8 col-end-13 row-start-1 row-end-4',
  },
  {
    src: '/inspiration/images/fuzzy-skater.webp',
    className: 'col-start-8 col-end-13 row-start-4 row-end-9',
  },
  {
    src: '/inspiration/images/pink-building.webp',
    className: 'col-start-1 col-end-5 row-start-9 row-end-11',
  },
  {
    src: '/inspiration/images/sea-turtle.webp',
    className: 'col-start-5 col-end-13 row-start-9 row-end-11',
  },
  {
    src: '/inspiration/images/retro-diver.webp',
    className: 'col-start-1 col-end-5 row-start-11 row-end-13',
  },
  {
    src: '/inspiration/images/sunlit-interior.webp',
    className: 'col-start-5 col-end-9 row-start-11 row-end-13',
  },
  {
    src: '/inspiration/images/pink-cloud.webp',
    className: 'col-start-9 col-end-13 row-start-11 row-end-13',
  },
]

export function AuthMosaic() {
  return (
    <aside
      aria-hidden="true"
      className="relative hidden min-h-screen overflow-hidden bg-background p-2 lg:flex lg:w-[52%]"
    >
      <span className="absolute left-10 top-8 z-10 text-3xl font-black tracking-[-0.08em] text-primary">
        A47
      </span>
      <div className="grid h-[calc(100vh-1rem)] min-h-[704px] w-full grid-cols-12 grid-rows-12 gap-2">
        {inspiration.slice(0, 3).map((item) => <MosaicImage key={item.src} {...item} />)}

        <div className="relative col-start-1 col-end-8 row-start-6 row-end-9 flex flex-col justify-center bg-background px-8 xl:px-12">
          <h2 className="max-w-sm text-4xl font-semibold leading-[1.08] tracking-[-0.04em] text-foreground xl:text-5xl">
            Make what you imagine.
          </h2>
          <p className="mt-3 max-w-sm text-base leading-relaxed text-muted-foreground xl:text-lg">
            Create images, videos, and voice in one place.
          </p>
        </div>

        {inspiration.slice(3).map((item) => <MosaicImage key={item.src} {...item} />)}
      </div>
    </aside>
  )
}

function MosaicImage({ src, className }: { src: string; className: string }) {
  return (
    <div className={`relative overflow-hidden rounded-xl bg-muted ${className}`}>
      <Image
        src={src}
        alt=""
        fill
        sizes="(min-width: 1024px) 26vw, 0px"
        className="object-cover"
      />
    </div>
  )
}

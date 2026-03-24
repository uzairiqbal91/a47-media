import Image from 'next/image'

interface FeatureRowProps {
  title: string
  description: string
  imageSrc: string
  imageAlt: string
  imagePosition?: 'left' | 'right'
  bgColor?: string
  /** Use 'contain' for illustrations, 'cover' for photos */
  objectFit?: 'contain' | 'cover'
  /** Optional link */
  link?: { text: string; href: string }
}

export function FeatureRow({
  title,
  description,
  imageSrc,
  imageAlt,
  imagePosition = 'right',
  bgColor = '#F4EDFF',
  objectFit = 'contain',
  link,
}: FeatureRowProps) {
  const textBlock = (
    <div className="w-full lg:w-[655.5px] lg:shrink-0">
      <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-black md:text-[48px] lg:text-[64px] lg:leading-[67px]">
        {title}
      </h2>
      <p className="mt-[24px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[23px] text-black md:text-[16px]">
        {description}
      </p>
      {link && (
        <a
          href={link.href}
          className="mt-[24px] inline-flex items-center gap-[12px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E] transition hover:opacity-70"
        >
          {link.text}
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path d="M5 12H19M19 12L12 5M19 12L12 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      )}
    </div>
  )

  const imageBlock = (
    <div
      className="relative h-[300px] w-full overflow-hidden rounded-[10px] md:h-[400px] lg:w-[655.5px] lg:shrink-0"
      style={{ backgroundColor: bgColor }}
    >
      <Image
        src={imageSrc}
        alt={imageAlt}
        fill
        sizes="(max-width: 1024px) 100vw, 655px"
        className={objectFit === 'contain' ? 'object-contain' : 'object-cover'}
      />
    </div>
  )

  return (
    <section className="mx-auto max-w-[1571px] px-6 py-[60px] md:px-[100px] lg:py-[90px]">
      <div className={`flex flex-col gap-[40px] lg:flex-row lg:items-center lg:gap-[60px] ${imagePosition === 'left' ? 'lg:flex-row-reverse' : ''}`}>
        {imagePosition === 'right' ? (
          <>
            {textBlock}
            {imageBlock}
          </>
        ) : (
          <>
            {imageBlock}
            {textBlock}
          </>
        )}
      </div>
    </section>
  )
}

function Label({ x, y, width, icon, title, detail }: {
  x: number
  y: number
  width: number
  icon: string
  title: string
  detail: string
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="0.375" y="0.375" width={width - 0.75} height="43.75" fill="#fff" fillOpacity="0.92" stroke="#e3e0dc" strokeWidth="0.75" />
      <rect x="9" y="10.75" width="23" height="23" fill="#f7efeb" />
      <path d={icon} transform="translate(9 9)" stroke="#973126" strokeWidth="1.4" fill="none" />
      <text x="40" y="18.5" fontSize="10.5" fontWeight="600" fill="#242424">{title}</text>
      <text x="40" y="32" fontSize="9" fill="#6c6d6e">{detail}</text>
    </g>
  )
}

type AboutIllustrationKind = 'reporting' | 'judgement' | 'learning'

export function AboutIllustration({ kind, label }: { kind: AboutIllustrationKind; label: string }) {
  return (
    <svg className="about-illustration" viewBox="0 0 384 250" role="img" aria-label={label}>
      {kind === 'reporting' && (
        <>
          <circle cx="225" cy="93" r="83" fill="#d85626" />
          <image href="/about/illustrations/slab.webp" x="78" y="77" width="43" height="112" preserveAspectRatio="xMidYMid meet" />
          <image href="/about/illustrations/bust.webp" x="120" y="8" width="146" height="190" preserveAspectRatio="xMidYMid meet" />
          <path d="M304 20H315V31 M29 164V175H40" fill="none" stroke="#973126" />
          <Label x={16} y={22} width={145} icon="M6 6H17M6 10H17M6 14H13" title="Published source" detail="Real reporting" />
          <Label x={226} y={143} width={142} icon="M6 11L10 15L17 7" title="Facts checked" detail="Before we draft" />
        </>
      )}
      {kind === 'judgement' && (
        <>
          <circle cx="227" cy="93" r="79" fill="#d85626" />
          <path d="M37 78H118 M48 89H105 M25 100H88 M305 22H316V33 M27 164V175H38" fill="none" stroke="#973126" />
          <image href="/about/illustrations/arm.webp" x="42" y="51" width="257" height="166" preserveAspectRatio="xMidYMid meet" />
          <Label x={16} y={18} width={170} icon="M7 16L8 12L15 5L18 8L11 15Z" title="Human direction" detail="Research · Write · Design" />
          <Label x={220} y={143} width={151} icon="M6 11L10 15L17 7" title="Editor approved" detail="Ready for your review" />
        </>
      )}
      {kind === 'learning' && (
        <>
          <circle cx="244" cy="92" r="76" fill="#d85626" />
          <image href="/about/illustrations/pillar.webp" x="88" y="9" width="180" height="187" preserveAspectRatio="xMidYMid meet" />
          <path d="M46 82V113H71 M318 92V64H295 M64 107L71 113L64 119 M302 58L295 64L302 70" fill="none" stroke="#973126" />
          <Label x={16} y={24} width={163} icon="M5 6H18V15H11L7 18V15H5Z" title="Your feedback" detail="A reason for each change" />
          <Label x={222} y={143} width={152} icon="M6 11L10 15L17 7" title="House rule saved" detail="More like your brand" />
        </>
      )}
    </svg>
  )
}

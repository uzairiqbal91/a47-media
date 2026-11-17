// Marks for /mcp, drawn as the launch film draws them (a47-launch-film/comp/v6.html).

/** Claude's spark, in Claude's own orange. */
export function ClaudeSpark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="-18 -18 36 36" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} x="-2.3" y="-16" width="4.6" height={i % 2 ? 11 : 14} rx="2.3" fill="#d97757" transform={`rotate(${i * 45})`} />
      ))}
    </svg>
  )
}

/** The A47 mark in A47 red, as on the tool chips in the film. */
export function A47Mark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 55 21" fill="none" aria-hidden="true">
      <path d="M36.2204 8.69958H32.3181V12.9301H24.9939L35.3891 0H30.9419L19.9045 13.5302V16.2309H32.1887V21H36.2204V16.2309H40.1873V12.9301H36.2204V8.69958Z" fill="#FF3C51" />
      <path d="M37.5966 0V6.86964H41.4665V3.30077H50.269L41.8523 21H46.2995L55 2.60963V0H37.5966Z" fill="#FF3C51" />
      <path d="M10.0767 0L0 21H4.28801L6.52534 16.2456L6.53281 16.2284H13.2398V20.9975H17.6473V0H10.0767ZM8.08575 12.9301L13.2398 1.98243V12.9301H8.08575Z" fill="#FF3C51" />
    </svg>
  )
}

/** OpenAI's blossom, for ChatGPT. Drawn in currentColor. */
export function OpenAiBlossom({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z"
      />
    </svg>
  )
}

/** Lumastride, the launch film's demo brand: a skewed neon block and an expanded italic name. */
export function LumastrideLogo({ className }: { className?: string }) {
  return <span className={`lumalogo${className ? ` ${className}` : ''}`}>LUMASTRIDE</span>
}

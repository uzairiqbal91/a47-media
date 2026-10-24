import { cn } from '@/lib/utils'

const PROVIDER_MARKS = {
  byteplus: { label: 'BytePlus', src: '/provider-marks/byteplus.svg' },
  openai: { label: 'OpenAI', src: '/provider-marks/openai.svg' },
  google: { label: 'Google', src: '/provider-marks/gemini.svg' },
  anthropic: { label: 'Anthropic', src: '/provider-marks/anthropic.svg' },
  dashscope: { label: 'DashScope', src: '/provider-marks/dashscope.svg' },
  qwen: { label: 'Qwen', src: '/provider-marks/qwen.svg' },
  kling: { label: 'Kling', src: '/provider-marks/kling.svg' },
  minimax: { label: 'MiniMax', src: '/provider-marks/minimax.svg' },
  ilmu: { label: 'ILMU', src: '/provider-marks/ilmu.svg' },
  higgsfield: { label: 'Higgsfield', src: '/provider-marks/higgsfield.svg' },
  // LobeHub icons-static-svg 1.95.1 `topazlabs.svg`, same monochrome set as the marks above.
  topaz: { label: 'Topaz Labs', src: '/provider-marks/topaz.svg' },
  // LobeHub icons-static-svg 1.95.1 `luma.svg` (ENG-1249 Reframe AI fill).
  luma: { label: 'Luma AI', src: '/provider-marks/luma.svg' },
} as const

export type ProviderMarkId = keyof typeof PROVIDER_MARKS

const PROVIDER_ALIASES: Record<string, ProviderMarkId> = {
  byteplus: 'byteplus',
  openai: 'openai',
  google: 'google',
  gemini: 'google',
  anthropic: 'anthropic',
  claude: 'anthropic',
  dashscope: 'dashscope',
  qwen: 'qwen',
  kling: 'kling',
  minimax: 'minimax',
  ilmu: 'ilmu',
  higgsfield: 'higgsfield',
  genjutsu: 'higgsfield',
  topaz: 'topaz',
  luma: 'luma',
}

interface ProviderMarkProps {
  provider: string
  className?: string
}

export function ProviderMark({ provider, className }: ProviderMarkProps) {
  const id = PROVIDER_ALIASES[provider.toLowerCase()]
  if (!id) return null

  const mark = PROVIDER_MARKS[id]

  return (
    <span
      aria-hidden="true"
      title={mark.label}
      className={cn(
        'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-border bg-card',
        className,
      )}
    >
      {/* Brand marks are intentionally monochrome so the selector stays inside A47's palette. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt=""
        src={mark.src}
        className={cn(
          'h-4 w-4 object-contain',
          id !== 'higgsfield' && 'grayscale',
          id === 'ilmu' && 'h-auto w-6 brightness-0',
        )}
      />
    </span>
  )
}

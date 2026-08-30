import { InspirationPlaceholder } from '@/components/dashboard/InspirationPlaceholder'

const inspiration = [
  { type: 'image' as const, title: 'Jungle gateway' },
  { type: 'video' as const, title: 'Ocean current' },
  { type: 'image' as const, title: 'City after rain' },
  { type: 'video' as const, title: 'A story in motion' },
]

export function AuthMosaic() {
  return (
    <aside aria-hidden="true" className="relative hidden min-h-screen flex-col bg-secondary p-10 text-secondary-foreground lg:flex lg:w-[46%]">
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center">
        <p className="font-sans text-xs font-semibold uppercase tracking-[0.2em] text-primary">Create with A47</p>
        <h2 className="mt-4 max-w-md font-display text-4xl font-medium leading-tight tracking-tight text-secondary-foreground">
          Stories that move at the speed of your ideas.
        </h2>
        <div className="mt-10 grid grid-cols-2 gap-3">
          {inspiration.map((item) => (
            <InspirationPlaceholder key={item.title} {...item} />
          ))}
        </div>
      </div>
    </aside>
  )
}

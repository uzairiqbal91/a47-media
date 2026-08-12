import Link from 'next/link'
import { SEEDANCE_SERIES_GUIDE_URL } from '@/lib/ai/video-prompt-guides'

export const metadata = {
  title: 'Seedance 2.5 Prompt Guide | A47 Media Workbench',
}

export default function Seedance25PromptGuidePage() {
  return (
    <article className="mx-auto max-w-3xl rounded-xl border border-border bg-card p-6 sm:p-8">
      <Link href="/dashboard/ai-videos" className="text-sm text-primary hover:underline">
        ← Back to AI Videos
      </Link>

      <h1 className="mt-5 text-3xl font-semibold text-foreground">Seedance 2.5 prompt guide</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Use clear instructions, identify every reference by its numbered token, and describe what
        Seedance should borrow from each asset. A47 supports Seedance 2.5 at 720p with native audio
        and multimodal image, video, and audio references.
      </p>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-foreground">Recommended structure</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>Define the subject, setting, visual style, lighting, and intended mood.</li>
          <li>Describe actions in chronological order, using one clear camera movement per shot.</li>
          <li>Add dialogue, ambience, sound effects, or music only when output sound is enabled.</li>
          <li>Finish with essential quality and anti-distortion constraints; avoid adjective-heavy padding.</li>
        </ol>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-foreground">Using references</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li><code className="rounded bg-muted px-1.5 py-0.5 text-foreground">@Image 1 (subject)</code> — define identity, wardrobe, composition, or a visual style.</li>
          <li><code className="rounded bg-muted px-1.5 py-0.5 text-foreground">@Video 1 (motion reference)</code> — state whether to borrow motion, camera behavior, timing, or style.</li>
          <li><code className="rounded bg-muted px-1.5 py-0.5 text-foreground">@Audio 1 (sound reference)</code> — state whether it supplies music, ambience, rhythm, or another sound cue.</li>
        </ul>
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-relaxed text-foreground">
          A reference video&apos;s uploaded duration does not set the output duration. Choose the output
          duration in the generator and describe only what should be borrowed from the reference.
        </p>
      </section>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold text-foreground">Example</h2>
        <div className="rounded-lg bg-muted p-4 text-sm leading-relaxed text-foreground">
          @Image 1 (the runner) crosses a rain-soaked neon street at night. Match the steady lateral
          tracking motion and measured pace from @Video 1 (camera reference), while preserving the
          runner&apos;s clothing and facial features. Reflections shimmer on the pavement; distant traffic
          creates soft red and cyan bokeh. Natural footfalls and light city ambience. Stable anatomy,
          clear facial details, no duplicated limbs or clipping.
        </div>
      </section>

      <section className="mt-8 border-t border-border pt-5">
        <p className="text-xs leading-relaxed text-muted-foreground">
          This A47 guide applies our supported Seedance 2.5 workflow. The shared reference syntax and
          general multimodal prompting principles come from BytePlus&apos;s official{' '}
          <a href={SEEDANCE_SERIES_GUIDE_URL} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
            Seedance 2.0 series prompt guide ↗
          </a>.
        </p>
      </section>
    </article>
  )
}

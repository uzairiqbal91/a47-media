import { toast } from 'sonner'

// Shown after a reference image is regenerated: the shots that already consumed
// the OLD image are now marked "outdated" and need their keyframes re-generated.
// Persistent (regen is slow → an auto-dismissing toast is easy to miss) and
// deduped per reference. Shared by both surfaces (Wizard + Canvas) so the two
// don't drift; `inStoryboardStep` adds the wizard-only navigation hint.
export function toastReferenceStale(
  referenceId: string,
  count: number,
  opts?: { inStoryboardStep?: boolean },
) {
  const where = opts?.inStoryboardStep ? ' in the Storyboard step' : ''
  toast.warning(
    `${count} shot${count === 1 ? '' : 's'} use this reference — now marked "outdated". Regenerate their keyframes${where} to apply the new image.`,
    { duration: Infinity, closeButton: true, id: `ref-stale-${referenceId}` },
  )
}

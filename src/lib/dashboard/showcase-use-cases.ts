/**
 * ENG-1316: the four use-case labels a Showcase post can carry, in Home order.
 * Section titles and lines are Fish's (15 Oct). The database check in
 * `supabase/migrations/20261126_02_showcase_use_case.sql` lists the same keys.
 */
export const SHOWCASE_USE_CASES = [
  { key: 'ugc', label: 'UGC', title: 'UGC', detail: 'Engaging brand content created by real people.' },
  { key: 'product', label: 'Product showcase', title: 'Product showcases', detail: 'Turntables, pours and close-ups, without booking a studio.' },
  { key: 'fashion', label: 'Fashion & lifestyle', title: 'Fashion & lifestyle', detail: 'Outfits, cafés and everyday moments that fit your feed.' },
  { key: 'cinematic', label: 'Cinematic storytelling', title: 'Cinematic storytelling', detail: 'A few seconds that open like a film. Good for b-roll and intros.' },
] as const

export type ShowcaseUseCase = (typeof SHOWCASE_USE_CASES)[number]['key']

/** Videos with no label (Andre, 26 Nov). */
export const UNLABELLED_SECTION = {
  key: 'more',
  title: 'More from A47',
  detail: 'Explore videos made with A47.',
} as const

const KEYS = new Set<string>(SHOWCASE_USE_CASES.map((useCase) => useCase.key))

export function isShowcaseUseCase(value: unknown): value is ShowcaseUseCase {
  return typeof value === 'string' && KEYS.has(value)
}

/** A form or row value as a label, or null for "no label". Anything unknown reads as no label. */
export function parseShowcaseUseCase(value: unknown): ShowcaseUseCase | null {
  return isShowcaseUseCase(value) ? value : null
}

export function showcaseUseCaseLabel(value: ShowcaseUseCase | null | undefined): string {
  return SHOWCASE_USE_CASES.find((useCase) => useCase.key === value)?.label ?? 'No label'
}

export type UseCaseGroup<T> = {
  key: string
  title: string
  detail: string
  items: T[]
}

/**
 * Home's labelled sections in the fixed order, then one "More from A47" row for the rest.
 * `lead` puts hand-picked clips at the front of a section (Ken's clips lead, Fish 15 Oct).
 * Empty sections are left out.
 */
export function groupByUseCase<T extends { useCase?: ShowcaseUseCase | null }>(
  cards: readonly T[],
  lead: Partial<Record<ShowcaseUseCase, readonly T[]>> = {},
): UseCaseGroup<T>[] {
  const groups: UseCaseGroup<T>[] = SHOWCASE_USE_CASES.map((useCase) => ({
    key: useCase.key,
    title: useCase.title,
    detail: useCase.detail,
    items: [...(lead[useCase.key] ?? []), ...cards.filter((card) => card.useCase === useCase.key)],
  }))
  groups.push({
    ...UNLABELLED_SECTION,
    items: cards.filter((card) => !isShowcaseUseCase(card.useCase)),
  })
  return groups.filter((group) => group.items.length > 0)
}

type DbError = { code?: string; message?: string } | null

/**
 * The database hasn't had the ENG-1316 migration yet. A read answers 42703 (no such column), a
 * write answers PGRST204 (not in the schema cache).
 */
export function missingUseCaseColumn(error: DbError): boolean {
  return (error?.code === '42703' || error?.code === 'PGRST204') && /use_case/.test(error.message ?? '')
}

/**
 * Write a row with its `use_case`, and once more without it while the migration isn't applied,
 * so publishing never fails on the label alone.
 */
export async function writeWithUseCase<R extends { error: DbError }>(
  row: Record<string, unknown> & { use_case?: ShowcaseUseCase | null },
  write: (row: Record<string, unknown>) => PromiseLike<R>,
): Promise<R> {
  if (row.use_case == null) {
    const { use_case: _unused, ...rest } = row
    return write(rest)
  }
  const first = await write(row)
  if (!missingUseCaseColumn(first.error)) return first
  console.warn('[showcase] use_case column missing; saved without the label (ENG-1316 migration)')
  const { use_case: _dropped, ...rest } = row
  return write(rest)
}

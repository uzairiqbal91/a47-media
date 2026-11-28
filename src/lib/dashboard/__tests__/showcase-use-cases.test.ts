import { describe, expect, it, vi } from 'vitest'
import {
  SHOWCASE_USE_CASES,
  groupByUseCase,
  missingUseCaseColumn,
  parseShowcaseUseCase,
  writeWithUseCase,
} from '@/lib/dashboard/showcase-use-cases'

describe('showcase use cases (ENG-1316)', () => {
  it('lists the four labels in Home order', () => {
    expect(SHOWCASE_USE_CASES.map((useCase) => useCase.label)).toEqual([
      'UGC', 'Product showcase', 'Fashion & lifestyle', 'Cinematic storytelling',
    ])
  })

  it('reads anything that is not a known label as no label', () => {
    expect(parseShowcaseUseCase('ugc')).toBe('ugc')
    expect(parseShowcaseUseCase('')).toBeNull()
    expect(parseShowcaseUseCase('Ugc')).toBeNull()
    expect(parseShowcaseUseCase(null)).toBeNull()
  })

  it('groups in the fixed order, puts lead clips first, and sends unlabelled cards to More from A47', () => {
    const groups = groupByUseCase(
      [
        { id: 'c', useCase: 'cinematic' as const },
        { id: 'n' },
        { id: 'u', useCase: 'ugc' as const },
        { id: 'x', useCase: null },
      ],
      { ugc: [{ id: 'lead' }] },
    )
    expect(groups.map((group) => [group.key, group.items.map((item) => item.id)])).toEqual([
      ['ugc', ['lead', 'u']],
      ['cinematic', ['c']],
      ['more', ['n', 'x']],
    ])
    expect(groups.at(-1)?.title).toBe('More from A47')
  })

  it('knows both answers for a missing column', () => {
    expect(missingUseCaseColumn({ code: '42703', message: 'column showcase_intake.use_case does not exist' })).toBe(true)
    expect(missingUseCaseColumn({ code: 'PGRST204', message: "Could not find the 'use_case' column" })).toBe(true)
    expect(missingUseCaseColumn({ code: '42703', message: 'column title does not exist' })).toBe(false)
    expect(missingUseCaseColumn(null)).toBe(false)
  })

  it('writes without the label when the column is missing, and leaves it out when there is none', async () => {
    const write = vi.fn()
      .mockResolvedValueOnce({ error: { code: 'PGRST204', message: "Could not find the 'use_case' column" } })
      .mockResolvedValueOnce({ error: null })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(writeWithUseCase({ id: '1', use_case: 'ugc' }, write)).resolves.toEqual({ error: null })
    expect(write).toHaveBeenNthCalledWith(1, { id: '1', use_case: 'ugc' })
    expect(write).toHaveBeenNthCalledWith(2, { id: '1' })

    const plain = vi.fn().mockResolvedValue({ error: null })
    await writeWithUseCase({ id: '2', use_case: null }, plain)
    expect(plain).toHaveBeenCalledWith({ id: '2' })
  })
})

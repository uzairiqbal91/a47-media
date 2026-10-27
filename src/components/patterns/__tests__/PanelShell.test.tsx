import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { cn } from '@/lib/utils'
import { PanelShell, panelShellClassName } from '../PanelShell'

/** The create-panel frame moved out of shell/studio-shell.tsx (staging f40ceb57e); same classes. */
const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const old = (responsive: boolean) =>
  cn('flex shrink-0 flex-col gap-6 overflow-y-auto bg-card p-6', responsive ? 'max-h-[70vh] w-full lg:h-full lg:max-h-none lg:w-[432px]' : 'w-[432px]')

describe('PanelShell = the studio shell\'s create panel', () => {
  it.each([false, true])('responsive=%s', (responsive) => {
    expect(classSet(panelShellClassName({ responsive }))).toEqual(classSet(old(responsive)))
  })
  it('renders a labelled section', () => {
    render(<PanelShell label="Image creation controls">controls</PanelShell>)
    expect(screen.getByRole('region', { name: 'Image creation controls' })).toHaveTextContent('controls')
  })
})

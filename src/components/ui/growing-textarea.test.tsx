import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { GrowingTextarea } from './growing-textarea'

/**
 * jsdom does no layout: `scrollHeight` is a hardcoded 0 and every textarea would
 * measure identically, so the resize can only ever be observed against a stand-in
 * for layout. This one is the real relationship in miniature — content height is
 * `LINE_HEIGHT` per wrapped line — which is what the component's arithmetic is
 * actually claiming. Widths and word wrap are not modelled; a line is a newline.
 */
const LINE_HEIGHT = 20
const PADDING_Y = 8

let restoreScrollHeight: (() => void) | undefined

beforeAll(() => {
  const original = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollHeight',
  )
  Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLTextAreaElement) {
      const lines = this.value.length === 0 ? 1 : this.value.split('\n').length
      return lines * LINE_HEIGHT + PADDING_Y
    },
  })

  // jsdom's getComputedStyle returns '' for lineHeight, which would send the
  // component down its fontSize fallback and decouple the test from the mock.
  const realGetComputedStyle = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation(((
    el: Element,
    pseudo?: string | null,
  ) => {
    const style = realGetComputedStyle(el, pseudo)
    if (el instanceof HTMLTextAreaElement) {
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'lineHeight') return `${LINE_HEIGHT}px`
          if (prop === 'paddingTop' || prop === 'paddingBottom')
            return `${PADDING_Y / 2}px`
          if (prop === 'borderTopWidth' || prop === 'borderBottomWidth')
            return '0px'
          if (prop === 'boxSizing') return 'border-box'
          const value = Reflect.get(target, prop)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    }
    return style
  }) as typeof window.getComputedStyle)

  restoreScrollHeight = () => {
    if (original) {
      Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', original)
    } else {
      // @ts-expect-error — removing the stand-in accessor we installed
      delete HTMLTextAreaElement.prototype.scrollHeight
    }
  }
})

afterAll(() => {
  restoreScrollHeight?.()
  vi.restoreAllMocks()
})

function lines(n: number) {
  return Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')
}

function heightOf(el: HTMLElement) {
  return parseFloat(el.style.height)
}

/** Mirrors a real caller: parent owns the value, the box only reports changes. */
function Controlled({
  initial = '',
  minRows = 2,
  maxRows = 6,
  ...rest
}: {
  initial?: string
  minRows?: number
  maxRows?: number
  expandable?: boolean
}) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <GrowingTextarea
        aria-label="composer"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        minRows={minRows}
        maxRows={maxRows}
        expandLabel="Edit prompt"
        {...rest}
      />
      <button onClick={() => setValue(lines(30))}>enhance</button>
      <button onClick={() => setValue('')}>send</button>
      <output data-testid="mirror">{value}</output>
    </>
  )
}

describe('GrowingTextarea', () => {
  it('starts at minRows when empty', () => {
    render(<Controlled minRows={3} maxRows={6} />)
    const box = screen.getByLabelText('composer')
    expect(heightOf(box)).toBe(3 * LINE_HEIGHT + PADDING_Y)
  })

  it('grows with typed content', async () => {
    const user = userEvent.setup()
    render(<Controlled minRows={1} maxRows={6} />)
    const box = screen.getByLabelText('composer')
    const before = heightOf(box)

    await user.type(box, 'a{Enter}b{Enter}c')

    expect(heightOf(box)).toBeGreaterThan(before)
    expect(heightOf(box)).toBe(3 * LINE_HEIGHT + PADDING_Y)
  })

  it('stops growing at maxRows and scrolls instead', () => {
    render(<Controlled initial={lines(40)} minRows={2} maxRows={6} />)
    const box = screen.getByLabelText('composer')

    expect(heightOf(box)).toBe(6 * LINE_HEIGHT + PADDING_Y)
    expect(box.style.overflowY).toBe('auto')
  })

  it('hides the expand button until the content overflows', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Controlled initial="short" minRows={1} maxRows={6} />)
    expect(screen.queryByLabelText('Open in a larger editor')).toBeNull()

    // `enhance` pushes the value past maxRows — the same path a real caller
    // takes, and the only one that moves an already-mounted box into overflow.
    await user.click(screen.getByText('enhance'))
    expect(screen.getByLabelText('Open in a larger editor')).toBeTruthy()

    await user.click(screen.getByText('send'))
    expect(screen.queryByLabelText('Open in a larger editor')).toBeNull()
    unmount()
  })

  it('honours expandable={false} even when overflowing', () => {
    render(<Controlled initial={lines(40)} maxRows={6} expandable={false} />)
    expect(screen.queryByLabelText('Open in a larger editor')).toBeNull()
  })

  // The regression this component exists to prevent: "Enhance prompt" and
  // "send" both move the value without a keystroke, so a resize wired only to
  // onChange leaves the box at the wrong height.
  it('re-measures when the value changes without a keystroke', async () => {
    const user = userEvent.setup()
    render(<Controlled initial="one line" minRows={1} maxRows={6} />)
    const box = screen.getByLabelText('composer')
    expect(heightOf(box)).toBe(1 * LINE_HEIGHT + PADDING_Y)

    await user.click(screen.getByText('enhance'))
    expect(heightOf(box)).toBe(6 * LINE_HEIGHT + PADDING_Y)

    await user.click(screen.getByText('send'))
    expect(heightOf(box)).toBe(1 * LINE_HEIGHT + PADDING_Y)
  })

  it('commits the expanded editor through the caller onChange, and Cancel discards', async () => {
    const user = userEvent.setup()
    render(<Controlled initial={lines(40)} minRows={2} maxRows={6} />)

    await user.click(screen.getByLabelText('Open in a larger editor'))
    const editor = screen.getByRole('textbox', { name: '' }) as HTMLTextAreaElement
    expect(editor.value).toBe(lines(40))

    await user.clear(editor)
    await user.type(editor, 'rewritten')
    await user.click(screen.getByText('Cancel'))
    expect(screen.getByTestId('mirror').textContent).toBe(lines(40))

    await user.click(screen.getByLabelText('Open in a larger editor'))
    const reopened = screen.getByRole('textbox', { name: '' }) as HTMLTextAreaElement
    await user.clear(reopened)
    await user.type(reopened, 'rewritten')
    await user.click(screen.getByText('Done'))

    await act(async () => {})
    expect(screen.getByTestId('mirror').textContent).toBe('rewritten')
  })

  // The five caption editors (LinkedIn, X, Instagram, YouTube, Unified) are
  // already inside a Dialog, so ⤢ opens one Radix dialog on top of another.
  it('opens the expanded editor from inside an already-open dialog', async () => {
    const user = userEvent.setup()

    function InModal() {
      const [value, setValue] = useState(lines(40))
      return (
        <Dialog open onOpenChange={() => {}}>
          <DialogContent>
            <DialogTitle>Post to LinkedIn</DialogTitle>
            <GrowingTextarea
              aria-label="caption"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              minRows={5}
              maxRows={12}
              expandLabel="Edit post"
            />
            <output data-testid="mirror">{value}</output>
          </DialogContent>
        </Dialog>
      )
    }

    render(<InModal />)
    await user.click(screen.getByLabelText('Open in a larger editor'))

    // Both dialogs are present; the inner one owns the interaction.
    expect(screen.getByText('Edit post')).toBeTruthy()
    expect(screen.getByText('Post to LinkedIn')).toBeTruthy()

    const editors = screen.getAllByRole('textbox')
    const expanded = editors.find(
      (el) => el.getAttribute('aria-label') !== 'caption',
    ) as HTMLTextAreaElement
    await user.clear(expanded)
    await user.type(expanded, 'a shorter caption')
    await user.click(screen.getByText('Done'))
    await act(async () => {})

    expect(screen.getByTestId('mirror').textContent).toBe('a shorter caption')
    // The outer dialog survives the inner one closing.
    expect(screen.getByText('Post to LinkedIn')).toBeTruthy()
  })

  // The studio sidebars cap in viewport units, because `maxRows` cannot know
  // how tall the screen is — a 14-row prompt on a short laptop left the aspect
  // ratio and duration controls beneath it with almost no room.
  it('lets a CSS max-height cap the growth below maxRows', async () => {
    const user = userEvent.setup()
    render(<Controlled initial="one line" minRows={1} maxRows={20} />)
    const box = screen.getByLabelText('composer') as HTMLTextAreaElement

    // Three lines' worth — well under the 20-row ceiling.
    box.style.maxHeight = `${3 * LINE_HEIGHT + PADDING_Y}px`
    await user.click(screen.getByText('enhance')) // 30 lines of content

    expect(heightOf(box)).toBe(3 * LINE_HEIGHT + PADDING_Y)
    expect(box.style.overflowY).toBe('auto')
    expect(screen.getByLabelText('Open in a larger editor')).toBeTruthy()
  })

  it('ignores an absent max-height and still honours maxRows', async () => {
    const user = userEvent.setup()
    render(<Controlled initial="one line" minRows={1} maxRows={6} />)
    const box = screen.getByLabelText('composer')

    await user.click(screen.getByText('enhance'))
    expect(heightOf(box)).toBe(6 * LINE_HEIGHT + PADDING_Y)
  })

  it('forwards the ref to the real textarea', () => {
    let node: HTMLTextAreaElement | null = null
    render(
      <GrowingTextarea
        aria-label="composer"
        ref={(el) => {
          node = el
        }}
        defaultValue=""
      />,
    )
    expect(node).toBe(screen.getByLabelText('composer'))
  })
})

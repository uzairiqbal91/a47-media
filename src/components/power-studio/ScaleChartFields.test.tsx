import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import React, { useState } from 'react'
import { ScaleChartFields } from './ScaleChartFields'
import type { PowerNodeOptionValue } from './power-studio-graph'

type Options = Record<string, PowerNodeOptionValue>

function Harness({ start, product, seen }: { start: Options; product?: Options; seen: Options[] }) {
  const [options, setOptions] = useState(start)
  return (
    <ScaleChartFields
      options={options}
      productOptions={product}
      onChange={next => {
        seen.push(next)
        setOptions(next)
      }}
    />
  )
}

describe('ScaleChartFields', () => {
  it('keeps a decimal point while typing a size', () => {
    const seen: Options[] = []
    render(<Harness start={{}} seen={seen} />)
    const height = screen.getByLabelText('Product height in cm') as HTMLInputElement
    for (const text of ['7', '7.', '7.3']) fireEvent.change(height, { target: { value: text } })
    expect(height.value).toBe('7.3')
    expect(seen.at(-1)).toMatchObject({ heightCm: 7.3, sizeSource: 'user' })
  })

  it('shows the size read from the product link, and the pose it picks', () => {
    render(<Harness start={{ productName: 'backpack' }} product={{ heightCm: 46.5, widthCm: 29, sizeSource: 'text' }} seen={[]} />)
    expect((screen.getByLabelText('Product height in cm') as HTMLInputElement).value).toBe('46.5')
    expect(screen.getByText(/Read from the product link/)).toBeTruthy()
    expect(screen.getByRole('option', { name: /Auto \(Worn/ })).toBeTruthy()
  })

  it('picks worn from the wired product name when the chart name is still empty', () => {
    render(<Harness start={{}} product={{ productName: 'backpack', heightCm: 46.5, sizeSource: 'text' }} seen={[]} />)
    expect(screen.getByRole('option', { name: /Auto \(Worn/ })).toBeTruthy()
  })
})

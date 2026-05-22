import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { WorldReachMap, type GeoMarker } from '@/components/marketing/editorial/WorldReachMap'

const HUBS: GeoMarker[] = [
  { label: 'Dubai', lon: 55.27, lat: 25.2 },
  { label: 'Kuala Lumpur', lon: 101.69, lat: 3.14 },
]
const CUSTOMERS: GeoMarker[] = [
  { label: 'United States', lon: -98, lat: 39 },
  { label: 'United Kingdom', lon: -1.5, lat: 52 },
]

describe('WorldReachMap', () => {
  beforeEach(() => cleanup())

  it('names every hub and customer in the role=img aria-label', () => {
    render(<WorldReachMap hubs={HUBS} customers={CUSTOMERS} />)
    const label = screen.getByRole('img').getAttribute('aria-label') ?? ''
    for (const m of [...HUBS, ...CUSTOMERS]) {
      expect(label).toContain(m.label)
    }
  })

  it('projects a corner lon/lat (lonMin, latMax) to 0%, 0%', () => {
    // WORLD_BOUNDS = lon[-140,165], lat[-55,75]; the NW corner maps to the origin.
    const corner: GeoMarker = { label: 'Corner', lon: -140, lat: 75 }
    // showLegend={false} so 'Corner' appears only as the map marker, not also in the legend.
    render(<WorldReachMap hubs={[corner]} customers={[]} showLegend={false} />)
    const positioned = screen.getByText('Corner').parentElement as HTMLElement
    expect(positioned.style.left).toBe('0%')
    expect(positioned.style.top).toBe('0%')
  })

  it('lets legendCustomerNames override the listed customer labels', () => {
    const { container } = render(
      <WorldReachMap
        hubs={HUBS}
        customers={CUSTOMERS}
        legendCustomerNames={['Pakistan', 'Singapore']}
      />,
    )
    expect(container.textContent).toContain('Pakistan · Singapore')
    expect(container.textContent).not.toContain('United States · United Kingdom')
  })

  it('omits the legend when showLegend is false', () => {
    const { container } = render(
      <WorldReachMap hubs={HUBS} customers={CUSTOMERS} showLegend={false} />,
    )
    expect(container.querySelector('figcaption')).toBeNull()
  })

  it('renders without crashing and draws no arcs when there are no hubs', () => {
    const { container } = render(<WorldReachMap hubs={[]} customers={CUSTOMERS} />)
    expect(container.querySelector('[role="img"]')).not.toBeNull()
    expect(container.querySelectorAll('path').length).toBe(0)
  })
})

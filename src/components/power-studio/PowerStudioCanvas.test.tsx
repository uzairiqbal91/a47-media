import { useEffect } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

type MockNode = { id: string; type: string; selected?: boolean; data: Record<string, unknown> }
type MockEdge = { id: string; source: string; target: string }
type MockChange = { type?: string; id?: string; selected?: boolean }

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    nodes,
    edges = [],
    nodeTypes,
    onNodeClick,
    onNodesChange,
    onEdgesChange,
    onSelectionChange,
    deleteKeyCode,
  }: {
    nodes: MockNode[]
    edges?: MockEdge[]
    nodeTypes: Record<string, (props: { id: string; data: Record<string, unknown>; selected?: boolean }) => unknown>
    onNodeClick?: (_: unknown, node: { id: string }) => void
    onNodesChange?: (changes: MockChange[]) => void
    onEdgesChange?: (changes: MockChange[]) => void
    onSelectionChange?: (selection: { nodes: Array<{ id: string }> }) => void
    deleteKeyCode?: string | string[] | null
  }) => {
    useEffect(() => {
      function onKey(event: KeyboardEvent) {
        const codes = Array.isArray(deleteKeyCode) ? deleteKeyCode : deleteKeyCode ? [deleteKeyCode] : []
        if (!codes.includes(event.key)) return
        const target = event.target
        if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
        const selected = nodes.filter(node => node.selected)
        if (selected.length === 0) return
        onNodesChange?.(selected.map(node => ({ id: node.id, type: 'remove' })))
        const ids = new Set(selected.map(node => node.id))
        onEdgesChange?.(edges
          .filter(edge => ids.has(edge.source) || ids.has(edge.target))
          .map(edge => ({ id: edge.id, type: 'remove' })))
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [nodes, edges, deleteKeyCode, onNodesChange, onEdgesChange])

    return (
      <div>
        {edges.map(edge => <span key={edge.id} data-edge-id={edge.id} />)}
        {nodes.map(node => {
          const Card = nodeTypes[node.type]
          return (
            <button
              key={node.id}
              type="button"
              data-node-id={node.id}
              data-selected={node.selected ? 'true' : 'false'}
              onClick={() => {
                onNodesChange?.(nodes.map(item => ({ id: item.id, type: 'select', selected: item.id === node.id })))
                onSelectionChange?.({ nodes: [{ id: node.id }] })
                onNodeClick?.(null, { id: node.id })
              }}
            >
              <Card id={node.id} data={node.data} selected={Boolean(node.selected)} />
            </button>
          )
        })}
      </div>
    )
  },
  Background: () => null,
  Controls: () => null,
  Handle: ({
    'aria-label': label,
    style,
  }: {
    'aria-label'?: string
    style?: { top?: string }
  }) => <span data-handle={label} style={style}>{label}</span>,
  Position: { Left: 'left', Right: 'right' },
  addEdge: (edge: unknown, edges: unknown[]) => [...edges, edge],
  applyNodeChanges: (changes: MockChange[], nodes: MockNode[]) => {
    const removed = new Set(changes.filter(change => change.type === 'remove').map(change => change.id))
    return nodes
      .filter(node => !removed.has(node.id))
      .map(node => {
        const select = [...changes].reverse().find(change => change.type === 'select' && change.id === node.id)
        return select ? { ...node, selected: Boolean(select.selected) } : node
      })
  },
  applyEdgeChanges: (changes: MockChange[], edges: MockEdge[]) => {
    const removed = new Set(changes.filter(change => change.type === 'remove').map(change => change.id))
    return edges.filter(edge => !removed.has(edge.id))
  },
  BackgroundVariant: { Dots: 'dots' },
  useUpdateNodeInternals: () => () => {},
}))

vi.mock('@xyflow/react/dist/style.css', () => ({}))

import { PowerStudioCanvas } from './PowerStudioCanvas'
import { isValidPowerConnection } from './power-studio-graph'

describe('isValidPowerConnection', () => {
  it('allows prompt text into image gen text', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'a',
        targetId: 'b',
        sourceKind: 'prompt',
        targetKind: 'imageGen',
        targetHandle: 'text',
      }),
    ).toBe(true)
  })

  it('blocks video output into prompt', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'a',
        targetId: 'b',
        sourceKind: 'videoGen',
        targetKind: 'prompt',
        targetHandle: null,
      }),
    ).toBe(false)
  })

  it('blocks self-loops', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'a',
        targetId: 'a',
        sourceKind: 'prompt',
        targetKind: 'imageGen',
        targetHandle: 'text',
      }),
    ).toBe(false)
  })
})

describe('Power Studio canvas', () => {
  it('shows typed starter nodes and edits the selected node in the inspector', () => {
    render(<PowerStudioCanvas />)

    expect(screen.getByRole('button', { name: 'Add prompt' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add upload image' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add image gen' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add video gen' })).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'Node inspector' })).toBeInTheDocument()

    fireEvent.click(screen.getAllByText('Prompt')[0]!.closest('button')!)
    const label = screen.getByLabelText('Node label') as HTMLInputElement
    fireEvent.change(label, { target: { value: 'Hook line' } })
    expect(label.value).toBe('Hook line')

    const text = screen.getByLabelText('Node text') as HTMLTextAreaElement
    fireEvent.change(text, { target: { value: 'A cedar soap close-up' } })
    expect(text.value).toBe('A cedar soap close-up')
  })

  it('adds a second prompt node instead of reusing the starter id', () => {
    const { container } = render(<PowerStudioCanvas />)

    fireEvent.click(screen.getByRole('button', { name: 'Add prompt' }))

    const ids = [...container.querySelectorAll('[data-node-id]')].map(node => node.getAttribute('data-node-id'))
    expect(ids.filter(id => id?.startsWith('prompt-'))).toHaveLength(2)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('deletes the prompt Add just selected, and leaves the starter wire', () => {
    const { container } = render(<PowerStudioCanvas />)

    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
    fireEvent.click(screen.getByRole('button', { name: 'Add prompt' }))

    const added = [...container.querySelectorAll('[data-node-id]')].find(node => {
      const id = node.getAttribute('data-node-id')
      return id !== 'prompt-1' && id?.startsWith('prompt-')
    })
    const addedId = added?.getAttribute('data-node-id')
    expect(added?.getAttribute('data-selected')).toBe('true')
    expect(container.querySelector('[data-node-id="prompt-1"]')?.getAttribute('data-selected')).toBe('false')

    fireEvent.keyDown(screen.getByRole('button', { name: 'Add prompt' }), { key: 'Delete' })

    expect(container.querySelector('[data-node-id="prompt-1"]')).toBeTruthy()
    expect(container.querySelector('[data-edge-id="e-prompt-image"]')).toBeTruthy()
    expect(addedId ? container.querySelector(`[data-node-id="${addedId}"]`) : null).toBeNull()
  })

  it('places video gen text and image inputs at different heights', () => {
    const { container } = render(<PowerStudioCanvas />)
    const video = container.querySelector('[data-node-id="videoGen-1"]')
    const inputs = ['target text', 'target image'].map(label => {
      const handle = video?.querySelector(`[data-handle="${label}"]`) as HTMLElement | null
      return handle?.style.top ?? ''
    })
    expect(inputs[0]).not.toBe('')
    expect(inputs[1]).not.toBe('')
    expect(inputs[0]).not.toBe(inputs[1])
    expect(inputs).not.toContain('50%')
  })
})

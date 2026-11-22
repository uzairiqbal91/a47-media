import { useEffect, type ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const { creditState } = vi.hoisted(() => ({ creditState: { balance: 20 as number | null } }))

vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: creditState.balance, refresh: async () => {} }),
}))

type MockNode = { id: string; type: string; selected?: boolean; data: Record<string, unknown> }
type MockEdge = {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  reconnectable?: boolean | 'source' | 'target'
  zIndex?: number
}
type MockConnection = { source: string; target: string; sourceHandle: string | null; targetHandle: string | null }
type MockChange = { type?: string; id?: string; selected?: boolean }

let mockFlowNodes: MockNode[] = []
let lastConnectEnd:
  | ((event: MouseEvent | TouchEvent, state: { fromHandle: unknown; toHandle: unknown }) => void)
  | undefined
let lastReconnect: ((oldEdge: MockEdge, connection: MockConnection) => void) | undefined
let lastReconnectStart: ((event: unknown, edge: MockEdge) => void) | undefined
let lastReconnectEnd: (() => void) | undefined

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    nodes,
    edges = [],
    nodeTypes,
    onNodeClick,
    onNodesChange,
    onEdgesChange,
    onSelectionChange,
    onConnectEnd,
    onReconnect,
    onReconnectStart,
    onReconnectEnd,
    deleteKeyCode,
    children,
  }: {
    nodes: MockNode[]
    edges?: MockEdge[]
    nodeTypes: Record<string, (props: { id: string; data: Record<string, unknown>; selected?: boolean }) => ReactNode>
    onNodeClick?: (_: unknown, node: { id: string }) => void
    onNodesChange?: (changes: MockChange[]) => void
    onEdgesChange?: (changes: MockChange[]) => void
    onSelectionChange?: (selection: { nodes: Array<{ id: string }> }) => void
    onConnectEnd?: (
      event: MouseEvent | TouchEvent,
      state: { fromHandle: unknown; toHandle: unknown },
    ) => void
    onReconnect?: (oldEdge: MockEdge, connection: MockConnection) => void
    onReconnectStart?: (event: unknown, edge: MockEdge) => void
    onReconnectEnd?: () => void
    deleteKeyCode?: string | string[] | null
    children?: ReactNode
  }) => {
    mockFlowNodes = nodes
    lastConnectEnd = onConnectEnd
    lastReconnect = onReconnect
    lastReconnectStart = onReconnectStart
    lastReconnectEnd = onReconnectEnd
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
        onEdgesChange?.(
          edges
            .filter(edge => ids.has(edge.source) || ids.has(edge.target))
            .map(edge => ({ id: edge.id, type: 'remove' })),
        )
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [nodes, edges, deleteKeyCode, onNodesChange, onEdgesChange])

    return (
      <div>
        {edges.map(edge => (
          <span
            key={edge.id}
            data-edge-id={edge.id}
            data-reconnectable={edge.reconnectable || undefined}
            data-z-index={edge.zIndex}
          />
        ))}
        {nodes.map(node => {
          const Card = nodeTypes[node.type]
          return (
            <div
              key={node.id}
              role="group"
              data-node-id={node.id}
              data-selected={node.selected ? 'true' : 'false'}
              onClick={() => {
                onNodesChange?.(
                  nodes.map(item => ({ id: item.id, type: 'select', selected: item.id === node.id })),
                )
                onSelectionChange?.({ nodes: [{ id: node.id }] })
                onNodeClick?.(null, { id: node.id })
              }}
            >
              <Card id={node.id} data={node.data} selected={Boolean(node.selected)} />
            </div>
          )
        })}
        {children}
      </div>
    )
  },
  Background: () => null,
  Controls: () => null,
  Handle: ({
    'aria-label': label,
    className,
    'data-connected': connected,
    'data-moving': moving,
    style,
    tabIndex,
    onClick,
    onMouseEnter,
    onMouseLeave,
    onFocus,
    onBlur,
  }: {
    'aria-label'?: string
    className?: string
    'data-connected'?: boolean
    'data-moving'?: boolean
    tabIndex?: number
    style?: { top?: string; backgroundColor?: string; borderColor?: string }
    onClick?: (event: {
      clientX: number
      clientY: number
      altKey: boolean
      stopPropagation: () => void
      preventDefault: () => void
    }) => void
    onMouseEnter?: (event: { currentTarget: EventTarget }) => void
    onMouseLeave?: (event: { currentTarget: EventTarget }) => void
    onFocus?: (event: { currentTarget: EventTarget }) => void
    onBlur?: (event: { currentTarget: EventTarget }) => void
  }) => (
    <button
      type="button"
      aria-label={label}
      data-handle={label}
      data-connected={connected || undefined}
      data-moving={moving || undefined}
      className={className}
      tabIndex={tabIndex}
      style={style}
      onMouseEnter={event => onMouseEnter?.(event)}
      onMouseLeave={event => onMouseLeave?.(event)}
      onFocus={event => onFocus?.(event)}
      onBlur={event => onBlur?.(event)}
      onClick={event => {
        onClick?.({
          clientX: event.clientX,
          clientY: event.clientY,
          altKey: event.altKey,
          stopPropagation: () => event.stopPropagation(),
          preventDefault: () => event.preventDefault(),
        })
      }}
    >
      {label}
    </button>
  ),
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
  useEdges: () => [
    { id: 'e-prompt-image', source: 'prompt-1', target: 'imageGen-1', sourceHandle: 'text', targetHandle: 'text' },
  ],
  useNodes: () => mockFlowNodes,
  // Measuring never finishes in jsdom, so the overlap tidy-up stays out of the way.
  useNodesInitialized: () => false,
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  ViewportPortal: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
  useReactFlow: () => ({
    screenToFlowPosition: (point: { x: number; y: number }) => point,
  }),
}))

vi.mock('@xyflow/react/dist/style.css', () => ({}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn() },
}))

import { deserializeGraphState } from '@/lib/power-studio/graph-state'
import { UGC_AD_GRAPH_STATE } from '@/lib/power-studio/templates/ugc-ad'
import { GENJUTSU_RESTYLE_STYLES } from '@/lib/ai/genjutsu-restyle-styles'
import {
  getPowerStudioCatalog,
  catalogByCategory,
  createDataFromCatalogEntry,
  CYBER_CASTING_PROMPT,
  defaultOptionsForModel,
  findCatalogEntry,
  SEEDANCE_25_REFERENCE_CATALOG_ID,
} from './power-studio-catalog'
import { PowerStudioCanvas, portMenuFromConnectEnd, switchRemoveBgKind } from './PowerStudioCanvas'
import { createPowerNodeData, type PowerNodeData } from './power-studio-graph'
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

describe('power studio catalog', () => {
  it('adds Cyber casting as a Seedance 2.5 Reference block with the casting script (ENG-1166)', () => {
    const entry = findCatalogEntry('tool-cyber-casting')!
    expect(entry.category).toBe('tools')
    const data = createDataFromCatalogEntry(entry)
    expect(data).toMatchObject({
      kind: 'videoGen',
      label: 'Cyber casting',
      text: CYBER_CASTING_PROMPT,
      modelId: 'seedance-2-5',
      catalogId: SEEDANCE_25_REFERENCE_CATALOG_ID,
      referenceSlotCount: 1,
    })
    expect(data.options).toMatchObject({ duration: 6, generateAudio: false, resolution: '480p' })
  })

  it('lists tools, all image models, and all visible video products', () => {
    const catalog = getPowerStudioCatalog()
    expect(catalogByCategory('tools').map(e => e.boxKind)).toEqual([
      'prompt',
      'uploadImage',
      'uploadVideo',
      'videoGen',
    ])
    // Seven image models (ENG-2140 adds Seedream 5.5) plus the Scale chart (ENG-1191) and the
    // Character lock (ENG-1190).
    expect(catalogByCategory('image')).toHaveLength(9)
    expect(catalogByCategory('image').some(e => e.modelId === 'gpt-image-2.5-flare')).toBe(true)
    // ENG-1138 — GPT Image 2 is retired and is not offered as a new box.
    expect(catalogByCategory('image').some(e => e.modelId === 'gpt-image-2')).toBe(false)
    const videos = catalogByCategory('video')
    // ENG-2134 split Seedance 2.5 Flash into a reference block and a frames block, like 2.5 (ENG-2199).
    expect(videos).toHaveLength(18)
    expect(videos.map(entry => entry.title)).toEqual(expect.arrayContaining(['Seedance 2.5 Flash Reference', 'Seedance 2.5 Flash']))
    expect(videos.map(entry => entry.title)).toEqual(expect.arrayContaining(['MiniMax H3 Max', 'MiniMax H3 Reference']))
    expect(videos.map(entry => entry.title)).toEqual(expect.arrayContaining([
      'Motion transfer',
      'Object swap',
      'Restyle',
      'Motion transfer Light',
      'Object swap Light',
    ]))
    expect(videos[0]?.title).toBe('Seedance 2.5 Reference')
    expect(videos[1]?.title).toBe('Seedance 2.5')
    expect(videos.map(entry => entry.title)).not.toContain('Seedance 2.0')
    expect(videos.map(entry => entry.title)).not.toContain('Seedance 2.0 Fast')
    expect(videos.map(entry => entry.title)).not.toContain('Seedance 2.0 Mini')
    expect(catalog.some(e => e.title.toLowerCase().includes('flux'))).toBe(false)
  })
})

describe('Power Studio canvas', () => {
  it('shows the UGC fill rail on a UGC project', () => {
    render(<PowerStudioCanvas templateId="ugc_ad" initialNodes={[]} initialEdges={[]} />)

    expect(screen.getByRole('complementary', { name: 'Fill in' })).toBeInTheDocument()
    expect(screen.getByText('Your person')).toBeInTheDocument()
    expect(screen.getByText('Your product')).toBeInTheDocument()
    expect(screen.queryByText(/Upload video/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Upload image of the person')).toBeInTheDocument()
    expect(screen.getByLabelText('Upload image of the product')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'What happens' })).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Power Studio catalog' })).not.toBeInTheDocument()
  })

  it('opens a UGC board with two upload image blocks and no upload video', () => {
    const { nodes, edges } = deserializeGraphState(UGC_AD_GRAPH_STATE)
    const { container } = render(
      <PowerStudioCanvas templateId="ugc_ad" initialNodes={nodes} initialEdges={edges} />,
    )

    const person = container.querySelector('[data-node-id="uploadImage-person"]') as HTMLElement
    const product = container.querySelector('[data-node-id="uploadImage-product"]') as HTMLElement
    expect(person).toHaveTextContent('Upload image')
    expect(within(person).getByLabelText('Upload image file')).toBeInTheDocument()
    expect(product).toHaveTextContent('Upload image')
    expect(within(product).getByLabelText('Upload image file')).toBeInTheDocument()
    expect(container.querySelector('[data-node-id^="uploadVideo-"]')).toBeNull()
  })

  it('fills the product size from the page, says where it came from, and lets the user correct it (ENG-1188)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        brief: { prompt: 'A short clip' },
        productPhotoUrl: null,
        productPhotoError: null,
        productSize: { heightCm: 7.3, widthCm: 4.4, depthCm: 4.5, source: 'photo' },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const { nodes, edges } = deserializeGraphState(UGC_AD_GRAPH_STATE)
    render(<PowerStudioCanvas templateId="ugc_ad" initialNodes={nodes} initialEdges={edges} />)

    expect(screen.getByText('Paste the product page, or type the size in cm.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://botolhub.com/p' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))

    expect(await screen.findByText('Read from a size photo on the page. Check it.')).toBeInTheDocument()
    expect(screen.getByLabelText('Product height in cm')).toHaveValue(7.3)
    expect(screen.getByLabelText('Product depth in cm')).toHaveValue(4.5)

    fireEvent.change(screen.getByLabelText('Product height in cm'), { target: { value: '7.5' } })
    expect(screen.getByLabelText('Product height in cm')).toHaveValue(7.5)
    expect(screen.getByText('Typed by you.')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('clears the last product photo when the next link has none (ENG-1194)', async () => {
    const read = (productPhotoUrl: string | null) => ({
      ok: true,
      json: async () => ({ brief: { prompt: 'A short clip' }, productPhotoUrl, productPhotoError: null, productSize: null }),
    })
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(read('https://signed.test/goal.jpg'))
      .mockResolvedValueOnce(read(null)))
    const { nodes, edges } = deserializeGraphState(UGC_AD_GRAPH_STATE)
    const { container } = render(<PowerStudioCanvas templateId="ugc_ad" initialNodes={nodes} initialEdges={edges} />)
    const productPhoto = () => container.querySelector('[data-node-id="uploadImage-product"] img[src="https://signed.test/goal.jpg"]')

    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/goal' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    await waitFor(() => expect(productPhoto()).not.toBeNull())

    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/bottle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByText('This page has no product photo we can save. Upload a product photo instead.')).toBeInTheDocument()
    expect(productPhoto()).toBeNull()
    vi.unstubAllGlobals()
  })

  it('clears the last product photo when the next link cannot be read, and asks for an upload (ENG-1376)', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ brief: { prompt: 'A short clip' }, productPhotoUrl: 'https://signed.test/goal.jpg', productPhotoError: null, productSize: null }),
      })
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'That shop blocks page reads. Nothing else was searched, and nothing was charged.' }),
      })
      .mockRejectedValueOnce(new Error('offline')))
    const { nodes, edges } = deserializeGraphState(UGC_AD_GRAPH_STATE)
    const { container } = render(<PowerStudioCanvas templateId="ugc_ad" initialNodes={nodes} initialEdges={edges} />)
    const productPhoto = () => container.querySelector('[data-node-id="uploadImage-product"] img[src="https://signed.test/goal.jpg"]')

    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/goal' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    await waitFor(() => expect(productPhoto()).not.toBeNull())

    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://walled.example/bottle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByText('That shop blocks page reads. Nothing else was searched, and nothing was charged. Upload a product photo instead.')).toBeInTheDocument()
    expect(productPhoto()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByText('That page could not be read. Upload a product photo instead.')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('does not repeat the upload advice when the reader\'s own reason already gives it (ENG-1376)', async () => {
    const blocked = 'That shop blocks our reader, and the backup reader could not open it either. Upload a product photo instead. Nothing else was searched, and nothing was charged.'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ error: blocked }) }))
    const { nodes, edges } = deserializeGraphState(UGC_AD_GRAPH_STATE)
    render(<PowerStudioCanvas templateId="ugc_ad" initialNodes={nodes} initialEdges={edges} />)
    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://walled.example/bottle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByText(blocked)).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('keeps the product name from the page on the Scale chart so a backpack is worn (ENG-1191)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        brief: { prompt: 'A short clip', productName: ' UA Triumph Campus Backpack ' },
        productPhotoUrl: 'https://signed.test/pack.jpg',
        productPhotoError: null,
        productSize: { heightCm: 46.5, widthCm: 29, depthCm: 17.5, source: 'text' },
      }),
    }))
    const { nodes, edges } = deserializeGraphState(UGC_AD_GRAPH_STATE)
    const { container } = render(
      <PowerStudioCanvas templateId="ugc_ad" initialNodes={nodes} initialEdges={edges} />,
    )
    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/pack' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByText('Read from the page. Check it.')).toBeInTheDocument()

    fireEvent.click(container.querySelector('[data-node-id="imageGen-scale-chart"]')!)
    const inspector = screen.getByRole('complementary', { name: 'Node inspector' })
    expect(within(inspector).getByLabelText('Product name')).toHaveValue('UA Triumph Campus Backpack')
    expect(within(inspector).getByRole('option', { name: /Auto \(Worn/ })).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('asks the user to type the size when the page has none', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ brief: { prompt: 'A short clip' }, productPhotoUrl: null, productPhotoError: null, productSize: null }),
    }))
    const { nodes, edges } = deserializeGraphState(UGC_AD_GRAPH_STATE)
    render(<PowerStudioCanvas templateId="ugc_ad" initialNodes={nodes} initialEdges={edges} />)
    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/soap' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByText('We could not find the size on that page. Type it in cm.')).toBeInTheDocument()
    expect(screen.getByLabelText('Product height in cm')).toHaveValue(null)
    vi.unstubAllGlobals()
  })

  it('shows the generating screen on an image or video that is still running', () => {
    const { container } = render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'imageGen-wait',
            type: 'imageGen',
            position: { x: 0, y: 0 },
            data: {
              ...createPowerNodeData('imageGen', 'Still'),
              status: 'running',
              modelId: 'gpt-image-2.5-flare',
            },
          },
          {
            id: 'videoGen-wait',
            type: 'videoGen',
            position: { x: 360, y: 0 },
            data: {
              ...createPowerNodeData('videoGen', 'UGC clip'),
              status: 'running',
              modelId: 'seedance-2-5',
              catalogId: 'video-seedance-2-5',
              runStartedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
            },
          },
        ]}
        initialEdges={[]}
      />,
    )

    expect(screen.getByLabelText('Image generating')).toHaveTextContent('Running... you can keep working')
    expect(screen.getByLabelText('Video generating')).toHaveTextContent(
      "Still going. It's here and in Library when it's done.",
    )
    expect(screen.getAllByRole('button', { name: 'Running' })).toHaveLength(2)
    const video = container.querySelector('[data-node-id="videoGen-wait"]') as HTMLElement
    expect(within(video).queryByRole('button', { name: /target Reference 2/i })).toBeNull()
    fireEvent.click(within(video).getByRole('button', { name: 'Add another input' }))
    expect(within(video).getByRole('button', { name: /target Reference 2 empty/i })).toBeInTheDocument()
  })

  it('shows lost track, a failed retry, a missing prompt, and a failed upload', () => {
    const { container } = render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'video-lost',
            type: 'videoGen',
            position: { x: 0, y: 0 },
            data: {
              ...createPowerNodeData('videoGen', 'UGC clip'),
              status: 'error',
              modelId: 'seedance-2-5',
              runProblem: 'lost',
            },
          },
          {
            id: 'image-failed',
            type: 'imageGen',
            position: { x: 360, y: 0 },
            data: {
              ...createPowerNodeData('imageGen', 'Still'),
              status: 'error',
              modelId: 'gpt-image-2.5-flare',
              text: 'a red bicycle',
              runProblem: 'failed',
            },
          },
          {
            id: 'video-empty',
            type: 'videoGen',
            position: { x: 720, y: 0 },
            data: {
              ...createPowerNodeData('videoGen', 'Seedance 2.5'),
              status: 'idle',
              modelId: 'seedance-2-5',
            },
          },
          {
            id: 'upload-failed',
            type: 'uploadImage',
            position: { x: 1080, y: 0 },
            data: {
              ...createPowerNodeData('uploadImage', 'Photo'),
              status: 'error',
              uploadError: 'maya.heic',
              previewUrl: null,
            },
          },
        ]}
        initialEdges={[]}
      />,
    )

    const lost = container.querySelector('[data-node-id="video-lost"]') as HTMLElement
    expect(within(lost).getByText('Lost track')).toBeInTheDocument()
    expect(lost).toHaveTextContent('We lost track of this run. Check Library before you run it again.')
    expect(within(lost).getByRole('link', { name: 'Check Library' })).toHaveAttribute('href', '/dashboard/library')

    const failed = container.querySelector('[data-node-id="image-failed"]') as HTMLElement
    expect(failed).toHaveTextContent("Didn't work. Try again.")
    expect(within(failed).getByRole('button', { name: /^Try again/ })).toBeEnabled()

    const empty = container.querySelector('[data-node-id="video-empty"]') as HTMLElement
    expect(within(empty).getByText('Needs a prompt')).toBeInTheDocument()
    expect(empty).toHaveTextContent('Connect a Prompt, or type one in the Inspector.')
    expect(within(empty).getByRole('button', { name: /^Run Model/ })).toBeDisabled()

    const upload = container.querySelector('[data-node-id="upload-failed"]') as HTMLElement
    expect(upload).toHaveTextContent("Couldn't upload maya.heic")
  })

  it('shows a credit shortfall instead of marking the run failed', async () => {
    creditState.balance = 60
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({ error: 'Insufficient credits', required: 400 }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'video-short',
            type: 'videoGen',
            position: { x: 0, y: 0 },
            data: {
              ...createPowerNodeData('videoGen', 'UGC clip'),
              status: 'idle',
              modelId: 'seedance-2-5',
              catalogId: 'video-seedance-2-5',
              text: 'a striped shirt',
              options: { resolution: '720p', duration: 5, ratio: '9:16', quantity: 1, generateAudio: false },
            },
          },
          {
            id: 'img-ref',
            type: 'uploadImage',
            position: { x: -280, y: 0 },
            data: {
              ...createPowerNodeData('uploadImage', 'Shirt'),
              status: 'done',
              previewUrl:
                'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/shirt.jpg',
            },
          },
        ]}
        initialEdges={[
          {
            id: 'e-ref',
            source: 'img-ref',
            target: 'video-short',
            sourceHandle: 'image',
            targetHandle: 'ref-1',
          },
        ]}
      />,
    )

    fireEvent.click(within(container.querySelector('[data-node-id="video-short"]') as HTMLElement).getByRole('button', { name: /^Run Model/ }))

    const panel = await screen.findByLabelText('Not enough usage left')
    expect(panel).toHaveTextContent('UGC clip needs $4.00.')
    expect(panel).not.toHaveTextContent('$0.60')
    expect(panel).toHaveTextContent('Add extra usage')
    expect(panel).toHaveTextContent('switch to 480p for $1.82')
    expect(within(container.querySelector('[data-node-id="video-short"]') as HTMLElement).queryByText("Didn't work. Try again.")).toBeNull()

    creditState.balance = 20
    vi.unstubAllGlobals()
  })

  it('keeps the model list open when a clip is already done', () => {
    render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'videoGen-done',
            type: 'videoGen',
            position: { x: 0, y: 0 },
            data: { ...createPowerNodeData('videoGen', 'Seedance 2.5'), status: 'done' },
          },
        ]}
        initialEdges={[]}
      />,
    )

    expect(screen.getByRole('complementary', { name: 'Power Studio catalog' })).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Canvas rail' })).not.toBeInTheDocument()
  })

  it('keeps a finished video visible after its Prompt wire is removed', () => {
    const { container } = render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'videoGen-unwired',
            type: 'videoGen',
            position: { x: 0, y: 0 },
            data: {
              ...createPowerNodeData('videoGen', 'Seedance 2.5'),
              status: 'done',
              modelId: 'seedance-2-5',
              previewUrl: 'https://cdn.example.com/take-1.mp4',
              generationId: 'gen-1',
              outputVersions: [{ generationId: 'gen-1', url: 'https://cdn.example.com/take-1.mp4' }],
            },
          },
        ]}
        initialEdges={[]}
      />,
    )

    const node = container.querySelector('[data-node-id="videoGen-unwired"]') as HTMLElement
    expect(node.querySelector('video')).toHaveAttribute('src', 'https://cdn.example.com/take-1.mp4')
    expect(node).not.toHaveTextContent('Connect a Prompt, or type one in the Inspector.')
  })

  it('folds to an upright rail when a block is selected, and opens again from the rail', () => {
    const { container } = render(
      <PowerStudioCanvas templateId="ugc_ad" />,
    )

    expect(screen.getByRole('complementary', { name: 'Fill in' })).toBeInTheDocument()
    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)

    const rail = screen.getByRole('complementary', { name: 'Canvas rail' })
    expect(rail.querySelector('[class*="writing-mode"]')).toBeNull()
    expect(within(rail).getByRole('button', { name: 'Fill in' })).toBeInTheDocument()
    const blocks = within(rail).getByRole('button', { name: 'Blocks' })
    expect(blocks.querySelector('svg')).toBeTruthy()
    expect(within(rail).queryByText('+ Blocks')).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Fill in' })).not.toBeInTheDocument()

    fireEvent.click(within(rail).getByRole('button', { name: 'Fill in' }))
    expect(screen.getByRole('complementary', { name: 'Fill in' })).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Canvas rail' })).not.toBeInTheDocument()
  })

  it('shows the catalog and titles starter nodes from the registries', () => {
    render(<PowerStudioCanvas />)

    const catalog = screen.getByRole('complementary', { name: 'Power Studio catalog' })
    expect(catalog).toBeInTheDocument()
    expect(catalog).toHaveClass('lg:min-h-0', 'overflow-y-auto')
    expect(screen.getByRole('tab', { name: 'Image' })).toBeInTheDocument()
    expect(catalog).toHaveTextContent('GPT Image 2.5 Flare')
    const inspector = screen.getByRole('complementary', { name: 'Node inspector' })
    expect(inspector).toHaveClass('lg:min-h-0', 'lg:overflow-y-auto')
    expect(inspector.parentElement).toHaveClass('lg:overflow-hidden')

    const imageNode = document.querySelector('[data-node-id="imageGen-1"]')
    expect(imageNode).toHaveTextContent('GPT Image 2.5 Flare')
  })

  it('shows provider logos on image and video families and tiles in the sidebar', () => {
    render(<PowerStudioCanvas />)
    const catalog = screen.getByRole('complementary', { name: 'Power Studio catalog' })
    const gptFamily = within(catalog).getByRole('button', { name: /GPT Image 2\.5.*Long, exact prompts/ })
    expect(gptFamily.querySelector('img')).toHaveAttribute('src', '/provider-marks/openai.svg')

    fireEvent.click(screen.getByRole('tab', { name: 'Video' }))
    const seedance = within(catalog).getByRole('button', { name: /Seedance 2\.5.*From words, frames/ })
    expect(seedance.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    const editClip = within(catalog).getByRole('button', { name: /Edit your clip/ })
    expect(editClip.querySelector('img')).toHaveAttribute('src', '/provider-marks/higgsfield.svg')

    const gemini = within(catalog).getByRole('button', { name: /Gemini Omni Flash/ })
    expect(gemini.querySelector('img')).toBeTruthy()
  })

  it('shows a provider logo on the GPT Image 2.5 Flare canvas node', () => {
    const { container } = render(<PowerStudioCanvas />)
    const imageNode = container.querySelector('[data-node-id="imageGen-1"]')
    expect(imageNode?.querySelector('img')).toHaveAttribute('src', '/provider-marks/openai.svg')
    expect(imageNode).toHaveTextContent('Needs a prompt')
  })

  it('shows an editable title above each box and keeps the model name inside', () => {
    const { container } = render(<PowerStudioCanvas />)
    const imageNode = container.querySelector('[data-node-id="imageGen-1"]') as HTMLElement
    const titles = within(imageNode).getAllByLabelText('Block title')
    expect(titles[0]).toHaveValue('GPT Image 2.5 Flare')
    fireEvent.change(titles[0], { target: { value: 'Hero product shot' } })
    expect(titles[0]).toHaveValue('Hero product shot')
    expect(imageNode).toHaveTextContent(/GPT Image 2.5 Flare/i)
    fireEvent.click(imageNode)
    expect(within(screen.getByLabelText('Node inspector')).getByLabelText('Block title')).toHaveValue(
      'Hero product shot',
    )
  })

  it('adds GPT Image 2.5 Flare from the sidebar with model id on the node', () => {
    const { container } = render(<PowerStudioCanvas />)
    const catalog = screen.getByRole('complementary', { name: 'Power Studio catalog' })
    const tile = [...catalog.querySelectorAll('button')].find(btn => btn.textContent?.includes('GPT Image 2.5 Flare'))
    expect(tile).toBeTruthy()
    fireEvent.click(tile!)
    const ids = [...container.querySelectorAll('[data-node-id]')].map(node => node.getAttribute('data-node-id'))
    expect(ids.filter(id => id?.startsWith('imageGen-'))).toHaveLength(2)
  })

  it('adds a Character lock with a Cyber casting block already wired to it, and shows its form (ENG-1190)', () => {
    const { container } = render(<PowerStudioCanvas />)
    const catalog = screen.getByRole('complementary', { name: 'Power Studio catalog' })
    const tile = [...catalog.querySelectorAll('button')].find(btn => btn.textContent?.includes('Character lock'))
    expect(tile).toBeTruthy()
    fireEvent.click(tile!)
    const ids = [...container.querySelectorAll('[data-node-id]')].map(node => node.getAttribute('data-node-id'))
    expect(ids.filter(id => id?.startsWith('imageGen-'))).toHaveLength(2)
    expect(ids.filter(id => id?.startsWith('videoGen-'))).toHaveLength(2)
    const lockId = ids.find(id => id?.startsWith('imageGen-') && id !== 'imageGen-1')!
    const castingId = ids.find(id => id?.startsWith('videoGen-') && id !== 'videoGen-1')!
    const castingTitles = [...container.querySelectorAll(`[data-node-id="${castingId}"] input`)].map(input => (input as HTMLInputElement).value)
    expect(castingTitles).toContain('Cyber casting')
    expect(container.querySelector(`[data-edge-id="e-${lockId}-${castingId}-ref-1"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${lockId}"]`)?.getAttribute('data-selected')).toBe('true')
    // ENG-1190 — until step 1 is answered, the block opens its questions instead of running,
    // and the panel hides its own Run button while the questions are open.
    const lockBlock = container.querySelector(`[data-node-id="${lockId}"]`)!
    expect(within(lockBlock as HTMLElement).getByRole('button', { name: 'Answer the questions first' })).toBeTruthy()
    expect(within(lockBlock as HTMLElement).queryByRole('button', { name: /Run Model/ })).toBeNull()
    const panel = () => screen.getByLabelText('Node inspector')
    expect(within(panel()).queryByRole('button', { name: /Run Model/ })).toBeNull()

    // The questions, one step at a time: kind, style, which animal, anything else.
    const form = () => screen.getByLabelText('Character lock settings')
    expect(within(form()).getByText('Step 1 of 4')).toBeTruthy()
    fireEvent.click(within(form()).getByRole('button', { name: /Animal/ }))
    expect(within(lockBlock as HTMLElement).getByRole('button', { name: /Run Model/ })).toBeTruthy()
    expect(within(form()).getByText('What style?')).toBeTruthy()
    fireEvent.click(within(form()).getByRole('button', { name: /3D animated/ }))
    expect(within(form()).getByText('Which animal?')).toBeTruthy()
    const next = within(form()).getByRole('button', { name: 'Next' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    fireEvent.click(within(form()).getByRole('button', { name: /Fox/ }))
    expect(next.disabled).toBe(false)
    fireEvent.click(next)
    fireEvent.change(within(form()).getByLabelText('Anything else'), { target: { value: 'orange fur, blue scarf' } })
    expect(within(form()).getByRole('button', { name: /Make sheet · \$0\.54/ })).toBeTruthy()
    fireEvent.click(within(form()).getByRole('button', { name: 'Back' }))
    expect(within(form()).getByText('Which animal?')).toBeTruthy()

    // "Describe it yourself": kind, style, then one box. Make sheet waits for some words.
    fireEvent.click(within(form()).getByRole('button', { name: 'Back' }))
    fireEvent.click(within(form()).getByRole('button', { name: 'Back' }))
    fireEvent.click(within(form()).getByRole('button', { name: /Describe it yourself/ }))
    expect(within(form()).getByText('Step 2 of 3')).toBeTruthy()
    fireEvent.click(within(form()).getByRole('button', { name: /Cartoon/ }))
    expect(within(form()).getByText('Step 3 of 3')).toBeTruthy()
    const make = within(form()).getByRole('button', { name: /Make sheet/ }) as HTMLButtonElement
    expect(make.disabled).toBe(true)
    fireEvent.change(within(form()).getByLabelText('Describe your character'), { target: { value: 'A robot chef with a red apron' } })
    expect(make.disabled).toBe(false)
    expect(within(form()).getByText('29 / 300')).toBeTruthy()
  })

  it('keeps prompt text and media wells inside their blocks', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:champ')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ url: 'https://cdn/champ.png' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)

    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
    const text = screen.getByLabelText('Node text') as HTMLTextAreaElement
    fireEvent.change(text, { target: { value: 'A cedar soap close-up' } })
    expect(screen.getByLabelText('Prompt text')).toHaveValue('A cedar soap close-up')

    expect(container.querySelector('[data-node-id="imageGen-1"] [data-media-well="image"]')).toBeTruthy()
    fireEvent.click(container.querySelector('[data-node-id="videoGen-1"]')!)
    fireEvent.change(screen.getByLabelText('Node text'), { target: { value: 'A short clip' } })
    expect(container.querySelector('[data-node-id="videoGen-1"] [data-media-well="video"]')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Blocks' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
    fireEvent.click(screen.getByRole('button', { name: /Upload image/i }))
    const file = new File(['img'], 'champion.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByLabelText('Upload image file'), { target: { files: [file] } })

    await vi.waitFor(() => {
      expect(
        container.querySelector('[data-node-id^="uploadImage-"] [data-media-well="image"] img'),
      ).toHaveAttribute('src', 'https://cdn/champ.png')
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/ai-images/upload-reference',
      expect.objectContaining({ method: 'POST' }),
    )

    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('accepts an image dropped onto the Upload image well', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ url: 'https://cdn/drop.png' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
    fireEvent.click(screen.getByRole('button', { name: /Upload image/i }))

    const well = container.querySelector(
      '[data-node-id^="uploadImage-"] [data-media-well="image"]',
    ) as HTMLElement
    expect(well).toHaveAttribute('aria-label', 'Upload image drop zone')
    expect(well).toHaveTextContent(/Drop image here/i)

    const file = new File(['img'], 'dropped.png', { type: 'image/png' })
    fireEvent.drop(well, {
      dataTransfer: { files: [file], types: ['Files'] },
    })

    await vi.waitFor(() => {
      expect(well.querySelector('img')).toHaveAttribute('src', 'https://cdn/drop.png')
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/ai-images/upload-reference',
      expect.objectContaining({ method: 'POST' }),
    )

    vi.unstubAllGlobals()
  })

  it('offers a download control that fetches the media file', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:download')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const href = String(input)
      if (href.includes('/api/v1/ai-images/upload-reference')) {
        return { ok: true, json: async () => ({ url: 'https://cdn/full-quality.png' }) }
      }
      return {
        ok: true,
        blob: async () => new Blob(['png-bytes'], { type: 'image/png' }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
    fireEvent.click(screen.getByRole('button', { name: /Upload image/i }))

    const well = container.querySelector(
      '[data-node-id^="uploadImage-"] [data-media-well="image"]',
    ) as HTMLElement
    fireEvent.drop(well, {
      dataTransfer: {
        files: [new File(['img'], 'full.png', { type: 'image/png' })],
        types: ['Files'],
      },
    })

    await vi.waitFor(() => {
      expect(well.querySelector('img')).toHaveAttribute('src', 'https://cdn/full-quality.png')
    })
    expect(within(well).getByRole('button', { name: 'Download image' })).toBeTruthy()
    fireEvent.click(within(well).getByRole('button', { name: 'Download image' }))

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('https://cdn/full-quality.png')
    })

    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('deletes the prompt the catalog just selected, and leaves the starter wire', () => {
    const { container } = render(<PowerStudioCanvas />)

    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
    fireEvent.click(screen.getByRole('button', { name: 'Blocks' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
    const catalog = screen.getByRole('complementary', { name: 'Power Studio catalog' })
    fireEvent.click(within(catalog).getByRole('button', { name: /Write words on the board/i }))

    const added = [...container.querySelectorAll('[data-node-id]')].find(node => {
      const id = node.getAttribute('data-node-id')
      return id !== 'prompt-1' && id?.startsWith('prompt-')
    })
    const addedId = added?.getAttribute('data-node-id')
    expect(added?.getAttribute('data-selected')).toBe('true')
    expect(container.querySelector('[data-node-id="prompt-1"]')?.getAttribute('data-selected')).toBe('false')

    fireEvent.keyDown(window, { key: 'Delete' })

    expect(container.querySelector('[data-node-id="prompt-1"]')).toBeTruthy()
    expect(container.querySelector('[data-edge-id="e-prompt-image"]')).toBeTruthy()
    expect(addedId ? container.querySelector(`[data-node-id="${addedId}"]`) : null).toBeNull()
  })

  it('plays an uploaded video from a signed link, not the public pointer', async () => {
    const durable = 'https://storage.test/public/user-1/uploads/clip.mp4'
    const signed = 'https://storage.test/object/sign/ai_videos/user-1/uploads/clip.mp4?token=fresh'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/v1/ai-videos/upload-video') {
        return {
          ok: true,
          json: async () => ({
            signedUrl: 'https://storage.test/signed',
            publicUrl: durable,
          }),
        }
      }
      if (url === 'https://storage.test/signed') {
        return { ok: true, json: async () => ({}) }
      }
      if (url === '/api/v1/ai-videos/normalize-reference') {
        return {
          ok: true,
          json: async () => ({ url: durable, width: 1280, height: 720 }),
        }
      }
      if (url === '/api/power-studio/resign-previews') {
        expect(init?.method).toBe('POST')
        expect(JSON.parse(String(init?.body))).toEqual({ urls: [durable] })
        return { ok: true, json: async () => ({ urls: { [durable]: signed } }) }
      }
      return { ok: false, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
    fireEvent.click(screen.getByRole('button', { name: /Upload video/i }))

    const well = container.querySelector(
      '[data-node-id^="uploadVideo-"] [data-media-well="video"]',
    ) as HTMLElement
    expect(well).toHaveAttribute('aria-label', 'Upload video drop zone')
    expect(well).toHaveTextContent(/Drop video here/i)

    const file = new File(['vid'.repeat(400)], 'clip.mp4', { type: 'video/mp4' })
    fireEvent.drop(well, {
      dataTransfer: { files: [file], types: ['Files'] },
    })

    await vi.waitFor(() => {
      expect(well.querySelector('video')).toHaveAttribute('src', signed)
    })
    expect(well.querySelector('video')?.getAttribute('src')).not.toBe(durable)

    vi.unstubAllGlobals()
  })

  it('does not play the public pointer when a signed review link is refused', async () => {
    const durable = 'https://storage.test/public/user-1/uploads/clip.mp4'
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/v1/ai-videos/upload-video') {
        return {
          ok: true,
          json: async () => ({ signedUrl: 'https://storage.test/signed', publicUrl: durable }),
        }
      }
      if (url === 'https://storage.test/signed') return { ok: true, json: async () => ({}) }
      if (url === '/api/v1/ai-videos/normalize-reference') {
        return { ok: true, json: async () => ({ url: durable, width: 1280, height: 720 }) }
      }
      if (url === '/api/power-studio/resign-previews') {
        return { ok: true, json: async () => ({ urls: {} }) }
      }
      return { ok: false, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
    fireEvent.click(screen.getByRole('button', { name: /Upload video/i }))
    const well = container.querySelector(
      '[data-node-id^="uploadVideo-"] [data-media-well="video"]',
    ) as HTMLElement
    fireEvent.drop(well, {
      dataTransfer: {
        files: [new File(['vid'.repeat(400)], 'clip.mp4', { type: 'video/mp4' })],
        types: ['Files'],
      },
    })

    await vi.waitFor(() => {
      expect(well).toHaveTextContent(/Couldn't upload clip\.mp4/i)
    })
    expect(well.querySelector('video')).toBeNull()

    vi.unstubAllGlobals()
  })

  it('shows video registry options in the inspector for Seedance 2.5', () => {
    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="videoGen-1"]')!)
    const inspector = screen.getByLabelText('Node inspector')
    expect(within(inspector).getByLabelText('Duration')).toBeInTheDocument()
    expect(within(inspector).getByLabelText('Aspect Ratio')).toBeInTheDocument()
    const resolution = within(inspector).getByLabelText('Resolution') as HTMLSelectElement
    expect(resolution).toHaveValue('480p')
    expect([...resolution.options].map(o => o.value)).toEqual(['480p', '720p', '1080p'])
    expect(within(inspector).getByText(/480p is a quick draft/i)).toBeInTheDocument()
    expect(within(inspector).queryByRole('button', { name: 'Preview 480p' })).not.toBeInTheDocument()
    expect(within(inspector).getByRole('button', { name: /^Run Model/ })).toBeInTheDocument()
    expect(within(inspector).queryByRole('button', { name: /Convert this to 1080p/ })).not.toBeInTheDocument()
    expect(within(inspector).getByRole('button', { name: 'Static' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(inspector).getByRole('button', { name: 'Move' }))
    const picker = screen.getByRole('dialog', { name: 'Camera movement' })
    const slowPush = within(picker).getByRole('button', { name: 'Slow push-in' })
    expect(slowPush.querySelector('img')).toHaveAttribute('src', '/studio/camera/slow_push_in.jpg')
    expect(slowPush.querySelector('source')).toHaveAttribute('srcset', '/studio/camera/slow_push_in.webp')
    fireEvent.click(slowPush)
    expect(screen.queryByRole('dialog', { name: 'Camera movement' })).not.toBeInTheDocument()
    expect(within(inspector).getByText('Slow push-in')).toBeInTheDocument()
    expect(within(inspector).getByRole('button', { name: 'Change' })).toBeInTheDocument()
    expect(within(inspector).getByLabelText('Node text')).toHaveValue(
      'Camera: a slow, almost imperceptible push in toward the subject.',
    )
  })

  it('converts a finished 480p draft to 1080p from under the resolution dropdown', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({ id: 'hd-1', status: 'pending' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'video-draft',
            type: 'videoGen',
            position: { x: 0, y: 0 },
            data: {
              ...createPowerNodeData('videoGen', 'Seedance 2.5'),
              status: 'done',
              modelId: 'seedance-2-5',
              catalogId: 'video-seedance-2-5',
              generationId: 'draft-1',
              previewUrl: 'https://cdn/draft.mp4',
              options: { resolution: '480p', duration: 5, ratio: '9:16', quantity: 1 },
            },
          },
        ]}
        initialEdges={[]}
      />,
    )

    fireEvent.click(container.querySelector('[data-node-id="video-draft"]')!)
    const inspector = screen.getByLabelText('Node inspector')
    const convert = within(inspector).getByRole('button', { name: /Convert this to 1080p/ })
    fireEvent.click(convert)

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai-videos/draft-1/promote', { method: 'POST' })
      expect(within(container.querySelector('[data-node-id="video-draft"]') as HTMLElement).getByRole('button', { name: 'Making 1080p' })).toBeInTheDocument()
    })

    vi.unstubAllGlobals()
  })

  describe('ENG-1453: a Seedance block shows its 1080p, wherever it was made', () => {
    const draftNode = (over: Partial<PowerNodeData> = {}) => ({
      id: 'video-draft',
      type: 'videoGen' as const,
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('videoGen', 'Seedance 2.5'),
        status: 'done' as const,
        modelId: 'seedance-2-5',
        catalogId: 'video-seedance-2-5',
        generationId: 'draft-1',
        previewUrl: 'https://cdn/draft.mp4',
        outputVersions: [{ generationId: 'draft-1', url: 'https://cdn/draft.mp4' }],
        outputRuns: [{ id: 'run-1', at: '2026-10-20T00:00:00.000Z', versions: [{ generationId: 'draft-1', url: 'https://cdn/draft.mp4' }] }],
        activeOutputRunId: 'run-1',
        options: { resolution: '480p', duration: 5, ratio: '9:16', quantity: 1 },
        ...over,
      },
    })
    const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })
    const block = (container: HTMLElement) => container.querySelector('[data-node-id="video-draft"]') as HTMLElement

    function routeFetch(routes: Record<string, unknown>) {
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const key = `${init?.method ?? 'GET'} ${String(input)}`
        return key in routes ? reply(routes[key]) : reply({ error: 'Not found' }, 404)
      })
      vi.stubGlobal('fetch', fetchMock)
      return fetchMock
    }

    it('shows a 1080p made in the Library, says 1080p, and hides the convert button', async () => {
      routeFetch({
        'GET /api/v1/ai-videos/draft-1/promote': { previewId: 'draft-1', final: { id: 'hd-1', status: 'completed' } },
        'GET /api/v1/ai-videos/hd-1': { status: 'completed', video_url: 'https://cdn/hd.mp4' },
      })
      const { container } = render(<PowerStudioCanvas initialNodes={[draftNode()]} initialEdges={[]} />)

      await vi.waitFor(() => {
        expect(block(container).querySelector('video')).toHaveAttribute('src', 'https://cdn/hd.mp4')
      })
      expect(block(container)).toHaveTextContent('5s · 1080p')
      fireEvent.click(block(container))
      const inspector = screen.getByLabelText('Node inspector')
      expect(within(inspector).queryByRole('button', { name: /Convert this to 1080p/ })).not.toBeInTheDocument()
      // The block still makes 480p drafts: Run again is not a 1080p run.
      expect(within(inspector).getByLabelText('Resolution')).toHaveValue('480p')

      vi.unstubAllGlobals()
    })

    it('shows "Making 1080p…" while a 1080p started elsewhere is still being made', async () => {
      routeFetch({
        'GET /api/v1/ai-videos/draft-1/promote': { previewId: 'draft-1', final: { id: 'hd-1', status: 'processing' } },
        'GET /api/v1/ai-videos/hd-1': { status: 'processing', created_at: new Date().toISOString() },
      })
      const { container } = render(<PowerStudioCanvas initialNodes={[draftNode()]} initialEdges={[]} />)

      await vi.waitFor(() => {
        expect(within(block(container)).getByRole('button', { name: 'Making 1080p' })).toBeInTheDocument()
      })
      expect(block(container)).toHaveTextContent('Making 1080p…')
      fireEvent.click(block(container))
      const inspector = screen.getByLabelText('Node inspector')
      expect(within(inspector).queryByRole('button', { name: /Convert this to 1080p/ })).not.toBeInTheDocument()

      vi.unstubAllGlobals()
    })

    it('loads the 1080p that already exists when convert is pressed, and starts nothing new', async () => {
      const fetchMock = routeFetch({
        'GET /api/v1/ai-videos/draft-1/promote': { previewId: 'draft-1', final: null },
        'POST /api/v1/ai-videos/draft-1/promote': { id: 'hd-1', status: 'completed', already: true },
        'GET /api/v1/ai-videos/hd-1': { status: 'completed', video_url: 'https://cdn/hd.mp4' },
      })
      const { container } = render(<PowerStudioCanvas initialNodes={[draftNode()]} initialEdges={[]} />)
      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai-videos/draft-1/promote')
      })

      fireEvent.click(block(container))
      fireEvent.click(within(screen.getByLabelText('Node inspector')).getByRole('button', { name: /Convert this to 1080p/ }))

      await vi.waitFor(() => {
        expect(block(container).querySelector('video')).toHaveAttribute('src', 'https://cdn/hd.mp4')
      })
      expect(block(container)).toHaveTextContent('5s · 1080p')
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)

      vi.unstubAllGlobals()
    })

    it('brings the convert button back when the 1080p fails', async () => {
      routeFetch({
        'GET /api/v1/ai-videos/hd-1': { status: 'failed', error_message: 'Seedance could not finish this video' },
      })
      const { container } = render(
        <PowerStudioCanvas
          initialNodes={[draftNode({ status: 'running', pendingGenerationIds: ['hd-1'], finalTakes: [{ previewId: 'draft-1', finalId: 'hd-1' }] })]}
          initialEdges={[]}
        />,
      )

      await vi.waitFor(() => {
        expect(block(container)).not.toHaveTextContent('Making 1080p')
      })
      expect(block(container).querySelector('video')).toHaveAttribute('src', 'https://cdn/draft.mp4')
      expect(block(container)).toHaveTextContent('5s · 480p')
      fireEvent.click(block(container))
      expect(within(screen.getByLabelText('Node inspector')).getByRole('button', { name: /Convert this to 1080p/ })).toBeInTheDocument()

      vi.unstubAllGlobals()
    })

    it('says 1080p in the header once a canvas conversion finishes', () => {
      vi.stubGlobal('fetch', vi.fn(async () => reply({ previewId: 'draft-1', final: { id: 'hd-1', status: 'completed' } })))
      const { container } = render(
        <PowerStudioCanvas
          initialNodes={[
            draftNode({
              generationId: 'hd-1',
              previewUrl: 'https://cdn/hd.mp4',
              outputVersions: [{ generationId: 'hd-1', url: 'https://cdn/hd.mp4' }],
              outputRuns: [
                { id: 'run-2', at: '2026-10-20T00:01:00.000Z', versions: [{ generationId: 'hd-1', url: 'https://cdn/hd.mp4' }] },
                { id: 'run-1', at: '2026-10-20T00:00:00.000Z', versions: [{ generationId: 'draft-1', url: 'https://cdn/draft.mp4' }] },
              ],
              activeOutputRunId: 'run-2',
              finalTakes: [{ previewId: 'draft-1', finalId: 'hd-1' }],
            }),
          ]}
          initialEdges={[]}
        />,
      )
      expect(block(container)).toHaveTextContent('5s · 1080p')
      expect(block(container)).not.toHaveTextContent('480p')

      vi.unstubAllGlobals()
    })
  })

  it('posts draftPreview when Seedance 2.5 resolution is 480p draft', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ids: ['vid-draft-1'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'completed', video_url: 'https://cdn/draft.mp4' }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="videoGen-1"]')!)
    fireEvent.change(screen.getByLabelText('Node text'), { target: { value: 'a walking cat' } })
    const inspector = screen.getByLabelText('Node inspector')
    expect(within(inspector).getByLabelText('Resolution')).toHaveValue('480p')
    fireEvent.click(within(inspector).getByRole('button', { name: /^Run Model/ }))

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/ai-videos',
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      model: string
      draftPreview?: boolean
    }
    expect(body.model).toBe('seedance-2-5')
    expect(body.draftPreview).toBe(true)

    vi.unstubAllGlobals()
  })

  it('posts a normal Seedance 2.5 run when resolution is 720p', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ids: ['vid-full-1'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'completed', video_url: 'https://cdn/full.mp4' }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="videoGen-1"]')!)
    fireEvent.change(screen.getByLabelText('Node text'), { target: { value: 'a walking cat' } })
    const inspector = screen.getByLabelText('Node inspector')
    fireEvent.change(within(inspector).getByLabelText('Resolution'), { target: { value: '720p' } })
    fireEvent.click(within(inspector).getByRole('button', { name: /^Run Model/ }))

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/ai-videos',
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      model: string
      draftPreview?: boolean
      options: { resolution?: string }
    }
    expect(body.model).toBe('seedance-2-5')
    expect(body.draftPreview).toBeUndefined()
    expect(body.options.resolution).toBe('720p')

    vi.unstubAllGlobals()
  })

  it('places video gen text and reference inputs at different heights', () => {
    const { container } = render(<PowerStudioCanvas />)
    const video = container.querySelector('[data-node-id="videoGen-1"]')
    const inputs = [
      'target Text required empty — click to add',
      'target First Frame empty — click to add',
    ].map(label => {
      const handle = video?.querySelector(`[data-handle="${label}"]`) as HTMLElement | null
      return handle?.style.top ?? ''
    })
    expect(inputs[0]).not.toBe('')
    expect(inputs[1]).not.toBe('')
    expect(new Set(inputs).size).toBe(2)
    expect(video?.querySelector('[data-handle="target Last Frame empty — click to add"]')).toBeTruthy()
    expect(within(video as HTMLElement).queryByRole('button', { name: 'Add another input' })).toBeNull()
  })

  it('names every port, hidden at rest and revealed by block or port hover (ENG-1185)', () => {
    const { container } = render(<PowerStudioCanvas />)
    const video = container.querySelector('[data-node-id="videoGen-1"]') as HTMLElement
    const wrapper = video.querySelector('.group\\/node') as HTMLElement
    expect(wrapper).toBeTruthy()

    const textName = video.querySelector('[data-port-label="Text*"]') as HTMLElement
    const refName = video.querySelector('[data-port-label="First Frame"]') as HTMLElement
    const outName = video.querySelector('[data-port-label="Video"]') as HTMLElement
    for (const name of [textName, refName, outName]) {
      expect(name).toBeTruthy()
      expect(name.getAttribute('aria-hidden')).toBe('true')
      expect(name.className).toContain('opacity-0')
      expect(name.className).toContain('group-hover/node:opacity-100')
      expect(name.className).toContain('group-focus-within/node:opacity-100')
      expect(name.className).toContain('group-data-[selected]/node:opacity-100')
      expect(name.firstElementChild?.className).not.toContain('opacity-60')
      expect(name.firstElementChild?.className).toContain('group-has-[:hover]/port:underline')
      expect(name.firstElementChild?.className).toContain('group-has-[:focus-visible]/port:underline')
      expect(name.parentElement?.className).toContain('group/port')
      expect(name.className).toContain('pointer-events-none')
    }
    expect(textName.style.color).toContain('--port-text')
    expect(refName.style.color).toContain('--port-image')
    expect(textName.style.left).toBe('0px')
    expect(textName.style.transform).toContain('-100%')
    expect(outName.style.color).toContain('--port-video-text')
    expect(outName.style.right).toBe('0px')
    expect(outName.style.transform).toContain('calc(100% + 14px)')

    const text = video.querySelector(
      '[data-handle="target Text required empty — click to add"]',
    ) as HTMLElement
    expect(text.className).toContain('!cursor-crosshair')
    expect(text.getAttribute('tabindex')).toBe('0')
    expect(text.hasAttribute('data-connected')).toBe(false)
    expect(text.getAttribute('aria-label')).toContain('Text')
  })

  it('colours text and reference ports differently on GPT Image 2.5 Flare', () => {
    const { container } = render(<PowerStudioCanvas />)
    const image = container.querySelector('[data-node-id="imageGen-1"]')
    const text = image?.querySelector('[data-handle="target Text required"]') as HTMLElement | null
    const ref = image?.querySelector(
      '[data-handle="target Reference 1 empty — click to add"]',
    ) as HTMLElement | null
    expect(text?.style.borderColor).toContain('--port-text')
    expect(ref?.style.borderColor).toContain('--port-image')
    // The text port is wired from the starter prompt, so it is filled; the empty reference stays a ring.
    expect(text?.hasAttribute('data-connected')).toBe(true)
    expect(ref?.hasAttribute('data-connected')).toBe(false)
  })

  it('shows run needs in the inspector for the selected cube', () => {
    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
    const needs = screen.getByLabelText('Run needs')
    expect(needs).toHaveTextContent(/prompt text is required/i)
    expect(needs).toHaveTextContent(/Reference 1 \(optional\)/i)
    expect(screen.queryByRole('group', { name: 'Camera' })).not.toBeInTheDocument()
  })

  it('shows connected Prompt text on the image cube and in the inspector', () => {
    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
    fireEvent.change(screen.getByLabelText('Node text'), {
      target: { value: 'side profile carbon-fiber race car' },
    })

    const imageCube = container.querySelector('[data-node-id="imageGen-1"]') as HTMLElement
    expect(imageCube).toHaveTextContent('From connected Prompt')
    expect(imageCube).toHaveTextContent('side profile carbon-fiber race car')

    fireEvent.click(imageCube)
    const inspector = screen.getByLabelText('Node inspector')
    expect(within(inspector).getByText('Text (from connected Prompt)')).toBeInTheDocument()
    expect(within(inspector).getByLabelText('Connected prompt text')).toHaveTextContent(
      'side profile carbon-fiber race car',
    )
    expect(within(inspector).getByLabelText('Node text')).toHaveValue('')
    expect(within(inspector).getByLabelText('Node text')).toHaveAttribute(
      'placeholder',
      'Optional. Leave empty to use the connected Prompt.',
    )
  })

  it('prompt chat lets the user pick a model, send, and apply a suggested prompt', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reply: 'Here you go.\n\nPROMPT:\nA detailed cinematic cat portrait',
        creditsCharged: 1,
        suggestedPrompt: 'A detailed cinematic cat portrait',
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
    const inspector = screen.getByLabelText('Node inspector')
    const chat = within(inspector).getByLabelText('Prompt chat')
    const trigger = within(chat).getByRole('button', { name: 'Prompt chat model' })
    expect(trigger).toHaveTextContent(/Claude Opus 5\.5/i)
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/anthropic.svg')
    expect(within(chat).getByLabelText('Prompt chat usage cost')).toHaveTextContent(/up to \$1\.02/i)
    fireEvent.click(trigger)
    const astra = within(chat).getByRole('option', { name: /GPT-6 Astra/i })
    expect(astra.querySelector('img')).toHaveAttribute('src', '/provider-marks/openai.svg')
    fireEvent.click(astra)
    expect(trigger).toHaveTextContent(/GPT-6 Astra/i)
    fireEvent.click(trigger)
    fireEvent.click(within(chat).getByRole('option', { name: /Claude Opus 5\.5/i }))
    fireEvent.change(within(chat).getByLabelText('Prompt chat message'), {
      target: { value: 'make it cinematic' },
    })
    fireEvent.click(within(chat).getByRole('button', { name: 'Send prompt chat' }))

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/power-studio/prompt-chat',
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      modelId: string
      targetKind: string
      targetModelId: string
      references: unknown[]
    }
    expect(body.modelId).toBe('anthropic/claude-opus-5.5')
    expect(body.targetKind).toBe('image')
    expect(body.targetModelId).toBeTruthy()
    expect(body.references).toEqual([])
    expect(await within(chat).findByText(/Ready prompt/i)).toBeInTheDocument()
    fireEvent.click(within(chat).getByRole('button', { name: 'Use in prompt block' }))
    expect(screen.getByLabelText('Node text')).toHaveValue('A detailed cinematic cat portrait')
    expect(within(chat).queryByText(/Ready prompt/i)).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('keeps a prompt chat reply after the prompt block is deselected', async () => {
    let finish: (value: {
      ok: boolean
      json: () => Promise<{ reply: string; creditsCharged: number; suggestedPrompt: string }>
    }) => void = () => {}
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
    const inspector = screen.getByLabelText('Node inspector')
    fireEvent.change(within(inspector).getByLabelText('Prompt chat message'), {
      target: { value: 'make it cinematic' },
    })
    fireEvent.click(within(inspector).getByRole('button', { name: 'Send prompt chat' }))
    expect(within(inspector).getByRole('button', { name: 'Send prompt chat' })).toHaveTextContent(/Sending/i)

    fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
    expect(screen.queryByLabelText('Prompt chat')).not.toBeInTheDocument()

    await act(async () => {
      finish({
        ok: true,
        json: async () => ({
          reply: 'Here you go.\n\nPROMPT:\nA detailed cinematic cat portrait',
          creditsCharged: 1,
          suggestedPrompt: 'A detailed cinematic cat portrait',
        }),
      })
    })

    fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
    const chat = within(screen.getByLabelText('Node inspector')).getByLabelText('Prompt chat')
    expect(await within(chat).findByText(/Ready prompt/i)).toBeInTheDocument()
    expect(within(chat).getByText('A detailed cinematic cat portrait')).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('improve prompt button triggers prompt chat on canvas and inspector without silent overwrite', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reply: 'Coached version:\n\nPROMPT:\nAn elevated studio portrait of a cat',
        creditsCharged: 1,
        suggestedPrompt: 'An elevated studio portrait of a cat',
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    creditState.balance = 500
    const { container } = render(<PowerStudioCanvas />)
    const promptArea = screen.getByLabelText('Prompt text')
    fireEvent.change(promptArea, { target: { value: 'A golden retriever running on the beach' } })

    const canvasButtons = screen.getAllByRole('button', { name: 'Improve prompt' })
    expect(canvasButtons.length).toBeGreaterThan(0)

    // Click improve button on canvas node
    fireEvent.click(canvasButtons[0])

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/power-studio/prompt-chat',
        expect.objectContaining({ method: 'POST' }),
      )
    })

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      messages: { role: string; content: string }[]
      currentPrompt: string
      targetKind: string
      targetModelId: string
    }
    expect(body.messages[0].content).toBe('Improve this prompt for GPT Image 2.5 Flare (image).')
    expect(body.targetKind).toBe('image')
    expect(body.targetModelId).toBe('gpt-image-2.5-flare')

    // Node is selected, inspector is open
    const inspector = screen.getByLabelText('Node inspector')
    const chat = within(inspector).getByLabelText('Prompt chat')
    // Prompt is in Ready prompt card, not silently overwritten yet
    expect(await within(chat).findByText(/Ready prompt/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Node text')).toHaveValue('A golden retriever running on the beach')

    // User clicks Use in prompt block: prompt is applied and Ready prompt is hidden
    fireEvent.click(within(chat).getByRole('button', { name: 'Use in prompt block' }))
    expect(screen.getByLabelText('Node text')).toHaveValue('An elevated studio portrait of a cat')
    expect(within(chat).queryByText(/Ready prompt/i)).not.toBeInTheDocument()

    // Revert button is now visible
    const revertButtons = screen.getAllByRole('button', { name: 'Revert prompt' })
    expect(revertButtons.length).toBeGreaterThan(0)

    // Clicking revert restores original prompt text
    fireEvent.click(revertButtons[0])
    expect(screen.getByLabelText('Node text')).toHaveValue('A golden retriever running on the beach')
    expect(screen.queryByRole('button', { name: 'Revert prompt' })).not.toBeInTheDocument()

    creditState.balance = 20
    vi.unstubAllGlobals()
  })

  it('shows Run Model on the image cube and posts to /api/v1/ai-images', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        images: [{ id: 'g1', status: 'completed', image_url: 'https://cdn/out.png' }],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
    fireEvent.change(screen.getByLabelText('Node text'), { target: { value: 'a red bicycle' } })
    const onCube = container.querySelector('[data-node-id="imageGen-1"]')!
    expect(within(onCube as HTMLElement).getByRole('button', { name: /^Run Model/ })).toHaveTextContent(
      /\$0\.27/,
    )
    expect(screen.getByLabelText('Run credit cost')).toHaveTextContent(/per image/i)
    fireEvent.click(within(onCube as HTMLElement).getByRole('button', { name: /^Run Model/ }))

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/ai-images',
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      prompt: string
      client_source: string
      model: string
    }
    expect(body.prompt).toBe('a red bicycle')
    expect(body.client_source).toBe('power-studio')
    expect(body.model).toBe('gpt-image-2.5-flare')

    vi.unstubAllGlobals()
  })

  it('shows AI Videos credit estimate and posts to /api/v1/ai-videos for a video cube', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: async () => ({ ids: ['vid-1'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'completed', video_url: 'https://cdn/out.mp4' }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="videoGen-1"]')!)
    fireEvent.change(screen.getByLabelText('Node text'), { target: { value: 'a walking cat' } })
    const inspector = screen.getByLabelText('Node inspector')
    expect(within(inspector).getByLabelText('Run credit cost')).toHaveTextContent(/About \$\d+\.\d\d/i)
    const videosGroup = within(inspector).getByRole('group', { name: 'Videos' })
    expect(within(videosGroup).queryByRole('slider')).toBeNull()
    const twoVideos = within(videosGroup).getByRole('button', { name: '2' })
    expect(twoVideos).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(twoVideos)
    expect(twoVideos).toHaveAttribute('aria-pressed', 'true')
    const run = within(inspector).getByRole('button', { name: /^Run Model/ })
    expect(run).not.toBeDisabled()
    expect(run).toHaveTextContent(/\$\d+\.\d\d/)
    fireEvent.click(run)

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/ai-videos',
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      prompt: string
      model: string
      options?: { quantity?: number }
    }
    expect(body.prompt).toBe('a walking cat')
    expect(body.model).toBe('seedance-2-5')
    expect(body.options?.quantity).toBe(2)

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai-videos/vid-1')
    })

    vi.unstubAllGlobals()
  })

  it('copies and pastes a selected cube with ⌘/Ctrl+C/V', () => {
    const { container } = render(<PowerStudioCanvas />)
    fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
    fireEvent.keyDown(document, { key: 'c', metaKey: true })
    fireEvent.keyDown(document, { key: 'v', metaKey: true })
    const imageIds = [...container.querySelectorAll('[data-node-id]')].map(node =>
      node.getAttribute('data-node-id'),
    )
    expect(imageIds.filter(id => id?.startsWith('imageGen-'))).toHaveLength(2)
  })

  describe('canvas shortcuts (ENG-1494)', () => {
    const blockIds = (container: HTMLElement) =>
      [...container.querySelectorAll('[data-node-id]')].map(node => node.getAttribute('data-node-id'))

    it('selects every block with ⌘/Ctrl+A, but not while typing in a text box', () => {
      const { container } = render(<PowerStudioCanvas />)
      fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
      fireEvent.keyDown(screen.getByLabelText('Node text'), { key: 'a', metaKey: true })
      expect(container.querySelector('[data-node-id="prompt-1"]')?.getAttribute('data-selected')).toBe('false')

      fireEvent.keyDown(document, { key: 'a', ctrlKey: true })
      const nodes = [...container.querySelectorAll('[data-node-id]')]
      expect(nodes.length).toBeGreaterThan(1)
      for (const node of nodes) expect(node.getAttribute('data-selected')).toBe('true')
    })

    it('runs the selected block with ⌘/Ctrl+Enter, and never with nothing selected or while typing', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ images: [{ id: 'g1', status: 'completed', image_url: 'https://cdn/out.png' }] }),
      })
      vi.stubGlobal('fetch', fetchMock)

      const { container } = render(<PowerStudioCanvas />)
      fireEvent.keyDown(document, { key: 'Enter', metaKey: true })
      fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
      const text = screen.getByLabelText('Node text')
      fireEvent.change(text, { target: { value: 'a red bicycle' } })
      fireEvent.keyDown(text, { key: 'Enter', metaKey: true })
      expect(fetchMock).not.toHaveBeenCalled()

      fireEvent.keyDown(document, { key: 'Enter', ctrlKey: true })
      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai-images', expect.objectContaining({ method: 'POST' }))
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)

      vi.unstubAllGlobals()
    })

    it('unplugs every wire on a dot with Option/Alt + click, and the finished take stays', () => {
      const { container } = render(
        <PowerStudioCanvas
          initialNodes={[
            { id: 'prompt-1', type: 'prompt', position: { x: 0, y: 0 }, data: createPowerNodeData('prompt', 'Prompt') },
            {
              id: 'videoGen-1',
              type: 'videoGen',
              position: { x: 400, y: 0 },
              data: {
                ...createPowerNodeData('videoGen', 'Seedance 2.5'),
                status: 'done',
                modelId: 'seedance-2-5',
                previewUrl: 'https://cdn.example.com/take-1.mp4',
                generationId: 'gen-1',
                outputVersions: [{ generationId: 'gen-1', url: 'https://cdn.example.com/take-1.mp4' }],
              },
            },
          ]}
          initialEdges={[
            { id: 'e-text', source: 'prompt-1', target: 'videoGen-1', sourceHandle: 'text', targetHandle: 'text' },
          ]}
        />,
      )
      const video = container.querySelector('[data-node-id="videoGen-1"]') as HTMLElement
      const textDot = within(video).getByRole('button', { name: /^target Text/ })

      fireEvent.click(textDot)
      expect(container.querySelector('[data-edge-id="e-text"]')).toBeTruthy()

      fireEvent.click(textDot, { altKey: true })
      expect(container.querySelector('[data-edge-id="e-text"]')).toBeNull()
      expect(video.querySelector('video')).toHaveAttribute('src', 'https://cdn.example.com/take-1.mp4')

      fireEvent.keyDown(document, { key: 'z', metaKey: true })
      expect(container.querySelector('[data-edge-id="e-text"]')).toBeTruthy()
    })

    it('undoes and redoes a delete and a paste with ⌘/Ctrl+Z, ⇧⌘Z, and Ctrl+Y', () => {
      const { container } = render(<PowerStudioCanvas />)
      fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
      fireEvent.keyDown(window, { key: 'Delete' })
      expect(container.querySelector('[data-node-id="imageGen-1"]')).toBeNull()
      expect(container.querySelector('[data-edge-id="e-prompt-image"]')).toBeNull()

      fireEvent.keyDown(document, { key: 'z', metaKey: true })
      expect(container.querySelector('[data-node-id="imageGen-1"]')).toBeTruthy()
      expect(container.querySelector('[data-edge-id="e-prompt-image"]')).toBeTruthy()

      fireEvent.keyDown(document, { key: 'z', metaKey: true, shiftKey: true })
      expect(container.querySelector('[data-node-id="imageGen-1"]')).toBeNull()
      fireEvent.keyDown(document, { key: 'z', ctrlKey: true })
      expect(container.querySelector('[data-node-id="imageGen-1"]')).toBeTruthy()

      fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
      fireEvent.keyDown(document, { key: 'c', metaKey: true })
      fireEvent.keyDown(document, { key: 'v', metaKey: true })
      expect(blockIds(container).filter(id => id?.startsWith('imageGen-'))).toHaveLength(2)
      fireEvent.keyDown(document, { key: 'z', metaKey: true })
      expect(blockIds(container).filter(id => id?.startsWith('imageGen-'))).toHaveLength(1)
      fireEvent.keyDown(document, { key: 'y', ctrlKey: true })
      expect(blockIds(container).filter(id => id?.startsWith('imageGen-'))).toHaveLength(2)
    })

    it('leaves the board alone when ⌘/Ctrl+Z is pressed in a text box', () => {
      const { container } = render(<PowerStudioCanvas />)
      fireEvent.click(container.querySelector('[data-node-id="imageGen-1"]')!)
      fireEvent.keyDown(window, { key: 'Delete' })
      fireEvent.click(container.querySelector('[data-node-id="prompt-1"]')!)
      fireEvent.keyDown(screen.getByLabelText('Node text'), { key: 'z', metaKey: true })
      expect(container.querySelector('[data-node-id="imageGen-1"]')).toBeNull()
    })

    it('lists every shortcut on the keyboard button', () => {
      render(<PowerStudioCanvas />)
      const hint = screen.getByRole('button', { name: 'Canvas shortcuts' }).getAttribute('title') ?? ''
      for (const shortcut of [
        '⌘/Ctrl+Z',
        'Ctrl+Y',
        '⌘/Ctrl+A',
        '⌘/Ctrl+C',
        '⌘/Ctrl+V',
        '⌘/Ctrl+Enter',
        'Option/Alt',
        'drag an input dot to move its wire',
      ]) {
        expect(hint).toContain(shortcut)
      }
    })
  })

  it('opens a valid-only add menu when clicking an empty Reference input', () => {
    const { container } = render(<PowerStudioCanvas />)
    const image = container.querySelector('[data-node-id="imageGen-1"]')!
    const emptyRef = within(image as HTMLElement).getByRole('button', {
      name: /target Reference 1 empty/i,
    })
    fireEvent.click(emptyRef)
    const dialog = screen.getByRole('dialog', { name: /Add reference source/i })
    expect(within(dialog).getByRole('tab', { name: /Tools/i })).not.toBeDisabled()
    expect(within(dialog).getByRole('tab', { name: /Image/i })).not.toBeDisabled()
    expect(within(dialog).getByRole('tab', { name: /Video/i })).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('tab', { name: /Image/i }))
    expect(within(dialog).getByRole('tab', { name: /Image/i })).toHaveAttribute('aria-selected', 'true')
    expect(dialog).toHaveTextContent(/GPT Image 2.5 Flare/i)
    fireEvent.click(within(dialog).getByRole('tab', { name: /Tools/i }))
    expect(dialog).toHaveTextContent(/Upload image/i)
    expect(within(dialog).queryByLabelText('Search catalog')).not.toBeInTheDocument()
    const titles = [...within(dialog).getByRole('listbox').querySelectorAll('button')].map(
      btn => btn.textContent ?? '',
    )
    expect(titles.some(t => t.startsWith('Prompt'))).toBe(false)
    expect(titles.some(t => /Upload video/i.test(t))).toBe(false)
  })

  it('adds another Reference slot from + Add another input', () => {
    const { container } = render(<PowerStudioCanvas />)
    const image = container.querySelector('[data-node-id="imageGen-1"]') as HTMLElement
    expect(within(image).queryByRole('button', { name: /target Reference 2/i })).toBeNull()
    fireEvent.click(within(image).getByRole('button', { name: 'Add another input' }))
    expect(within(image).getByRole('button', { name: /target Reference 2 empty/i })).toBeInTheDocument()
  })

  it('opens add-source menu when a Text target wire is dropped on empty space', () => {
    lastConnectEnd = undefined
    const { container } = render(<PowerStudioCanvas />)
    expect(lastConnectEnd).toBeTypeOf('function')
    act(() => {
      lastConnectEnd?.(
        { clientX: 420, clientY: 240 } as MouseEvent,
        {
          fromHandle: { nodeId: 'videoGen-1', id: 'text', type: 'target' },
          toHandle: null,
        },
      )
    })
    const dialog = screen.getByRole('dialog', { name: /Add text source/i })
    expect(within(dialog).getByRole('tab', { name: /Tools/i })).toHaveAttribute('aria-selected', 'true')
    expect(within(dialog).getByRole('tab', { name: /Image/i })).toBeDisabled()
    expect(within(dialog).getByRole('tab', { name: /Video/i })).toBeDisabled()
    expect(dialog).toHaveTextContent(/Prompt/i)
    expect(within(dialog).queryByLabelText('Search catalog')).not.toBeInTheDocument()
    const titles = [...within(dialog).getByRole('listbox').querySelectorAll('button')].map(
      btn => btn.textContent ?? '',
    )
    expect(titles.some(t => t.includes('GPT Image'))).toBe(false)
    expect(container.querySelector('[data-node-id="videoGen-1"]')).toBeTruthy()
  })

  it('prices Restyle from the wired clip and sends the style that was picked', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: ['gj-1'] }) })
      .mockResolvedValue({ ok: true, json: async () => ({ status: 'completed', video_url: 'https://cdn/out.mp4' }) })
    vi.stubGlobal('fetch', fetchMock)
    const style = GENJUTSU_RESTYLE_STYLES[1]

    const { container } = render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'clip',
            type: 'uploadVideo',
            position: { x: 0, y: 0 },
            data: {
              ...createPowerNodeData('uploadVideo', 'Clip'),
              status: 'done',
              previewUrl: 'https://example.test/clip.mp4',
              durationSec: 10.2,
            },
          },
          {
            id: 'restyle',
            type: 'videoGen',
            position: { x: 320, y: 0 },
            data: {
              ...createPowerNodeData('videoGen', 'Restyle'),
              modelId: 'genjutsu-restyle',
              catalogId: 'video-genjutsu-restyle',
              options: defaultOptionsForModel('genjutsu-restyle'),
            },
          },
        ]}
        initialEdges={[{ id: 'e-clip', source: 'clip', target: 'restyle', targetHandle: 'video' }]}
      />,
    )

    fireEvent.click(container.querySelector('[data-node-id="restyle"]')!)
    const inspector = screen.getByLabelText('Node inspector')
    const styles = within(inspector).getByRole('listbox', { name: 'Restyle styles' })
    expect(within(styles).getByRole('option', { name: 'Cel-Shaded CG Anime' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(within(styles).getByRole('option', { name: style.name }))
    expect(within(styles).getByRole('option', { name: style.name })).toHaveAttribute('aria-selected', 'true')
    expect(within(inspector).getByLabelText('Run credit cost')).toHaveTextContent('$16.86 for the first 11s at 720p')
    expect(within(inspector).queryByRole('button', { name: 'Move' })).not.toBeInTheDocument()

    fireEvent.change(within(inspector).getByLabelText('Quality'), { target: { value: '1080p' } })
    expect(within(inspector).getByLabelText('Run credit cost')).toHaveTextContent('$40.35 for the first 11s at 1080p')
    fireEvent.change(within(inspector).getByLabelText('Quality'), { target: { value: '720p' } })
    fireEvent.click(within(inspector).getByRole('button', { name: /^Run Model/ }))

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai-videos', expect.objectContaining({ method: 'POST' }))
    })
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      model: string
      client_source: string
      draftPreview?: boolean
      options: { presetId: string; videoUrl: string; sourceDurationSec: number; resolution: string }
    }
    expect(body.model).toBe('genjutsu-restyle')
    expect(body.client_source).toBe('power-studio')
    expect(body.draftPreview).toBeUndefined()
    expect(body.options.presetId).toBe(style.id)
    expect(body.options.videoUrl).toBe('https://example.test/clip.mp4')
    expect(body.options.sourceDurationSec).toBe(10.2)
    expect(body.options.resolution).toBe('720p')
    vi.unstubAllGlobals()
  })
})

describe('⌘/Ctrl + drag moves a wire (ENG-1488)', () => {
  const promptToImage: MockEdge = {
    id: 'e-prompt-image',
    source: 'prompt-1',
    target: 'imageGen-1',
    sourceHandle: 'text',
    targetHandle: 'text',
  }
  const promptToVideo = (target: string, targetHandle: string): MockConnection => ({
    source: 'prompt-1',
    target,
    sourceHandle: 'text',
    targetHandle,
  })

  function edgeIds(container: HTMLElement) {
    return [...container.querySelectorAll('[data-edge-id]')].map(edge => edge.getAttribute('data-edge-id'))
  }

  it('lets wire ends be picked up only while Ctrl is held', () => {
    const { container } = render(<PowerStudioCanvas />)
    const wire = () => container.querySelector('[data-edge-id="e-prompt-image"]')!

    expect(wire()).not.toHaveAttribute('data-reconnectable')
    fireEvent.keyDown(window, { key: 'Control' })
    expect(wire()).toHaveAttribute('data-reconnectable', 'target')
    expect(Number(wire().getAttribute('data-z-index'))).toBeGreaterThan(1000)
    fireEvent.keyUp(window, { key: 'Control' })
    expect(wire()).not.toHaveAttribute('data-reconnectable')
  })

  it('lights up the picked input dot, moves the wire, and leaves the old input empty', () => {
    const { container } = render(<PowerStudioCanvas />)

    act(() => lastReconnectStart?.({}, promptToImage))
    const image = container.querySelector('[data-node-id="imageGen-1"]') as HTMLElement
    expect(image.querySelector('[data-moving]')).toBeTruthy()

    act(() => {
      lastReconnect?.(promptToImage, promptToVideo('videoGen-1', 'text'))
      lastReconnectEnd?.()
    })
    expect(edgeIds(container)).toEqual(['e-prompt-1-videoGen-1-text'])
    expect(container.querySelector('[data-moving]')).toBeNull()
  })

  it('replaces the wire already plugged into the input it lands on', () => {
    const { container } = render(
      <PowerStudioCanvas
        initialEdges={[
          promptToImage,
          { id: 'e-prompt-video', source: 'prompt-1', target: 'videoGen-1', sourceHandle: 'text', targetHandle: 'text' },
        ]}
      />,
    )

    act(() => lastReconnect?.(promptToImage, promptToVideo('videoGen-1', 'text')))
    expect(edgeIds(container)).toEqual(['e-prompt-1-videoGen-1-text'])
  })

  it('leaves the wire where it was when the input cannot take it', () => {
    const { container } = render(<PowerStudioCanvas />)

    act(() => lastReconnect?.(promptToImage, promptToVideo('prompt-1', 'text')))
    expect(edgeIds(container)).toEqual(['e-prompt-image'])
  })

  it('snaps back without opening the add menu when dropped on empty canvas', () => {
    const { container } = render(<PowerStudioCanvas />)

    act(() => {
      lastReconnectStart?.({}, promptToImage)
      lastConnectEnd?.({ clientX: 420, clientY: 240 } as MouseEvent, {
        fromHandle: { nodeId: 'prompt-1', id: 'text', type: 'source' },
        toHandle: null,
      })
      lastReconnectEnd?.()
    })
    expect(screen.queryByRole('dialog', { name: /Add/i })).not.toBeInTheDocument()
    expect(edgeIds(container)).toEqual(['e-prompt-image'])
  })

  it('keeps a finished image on the card its wire was moved away from', () => {
    const { container } = render(
      <PowerStudioCanvas
        initialNodes={[
          {
            id: 'prompt-1',
            type: 'prompt',
            position: { x: 0, y: 0 },
            data: { ...createPowerNodeData('prompt', 'Prompt'), text: 'A red bike' },
          },
          {
            id: 'imageGen-1',
            type: 'imageGen',
            position: { x: 300, y: 0 },
            data: {
              ...createPowerNodeData('imageGen', 'GPT Image'),
              status: 'done',
              previewUrl: 'https://cdn.example.com/bike.png',
            },
          },
          {
            id: 'videoGen-1',
            type: 'videoGen',
            position: { x: 600, y: 0 },
            data: { ...createPowerNodeData('videoGen', 'Seedance 2.5'), modelId: 'seedance-2-5' },
          },
        ]}
        initialEdges={[promptToImage]}
      />,
    )

    act(() => lastReconnect?.(promptToImage, promptToVideo('videoGen-1', 'text')))
    const image = container.querySelector('[data-node-id="imageGen-1"]') as HTMLElement
    expect(image.querySelector('img[src="https://cdn.example.com/bike.png"]')).toBeTruthy()
  })

  it('is one undo step, then redo puts the wire back on the new input', () => {
    const { container } = render(<PowerStudioCanvas />)

    act(() => lastReconnect?.(promptToImage, promptToVideo('videoGen-1', 'text')))
    expect(edgeIds(container)).toEqual(['e-prompt-1-videoGen-1-text'])

    fireEvent.keyDown(document, { key: 'z', metaKey: true })
    expect(edgeIds(container)).toEqual(['e-prompt-image'])

    fireEvent.keyDown(document, { key: 'z', metaKey: true, shiftKey: true })
    expect(edgeIds(container)).toEqual(['e-prompt-1-videoGen-1-text'])
  })
})

describe('portMenuFromConnectEnd', () => {
  it('opens add-source when dragging from an empty target into space', () => {
    expect(
      portMenuFromConnectEnd({
        fromHandle: { nodeId: 'videoGen-1', id: 'text', type: 'target' },
        toHandle: null,
      }),
    ).toEqual({ nodeId: 'videoGen-1', handleId: 'text', mode: 'add-source' })
  })

  it('opens add-source from a Reference handle', () => {
    expect(
      portMenuFromConnectEnd({
        fromHandle: { nodeId: 'videoGen-1', id: 'ref-1', type: 'target' },
        toHandle: null,
      }),
    ).toEqual({ nodeId: 'videoGen-1', handleId: 'ref-1', mode: 'add-source' })
  })

  it('opens add-target when dragging from a source into space', () => {
    expect(
      portMenuFromConnectEnd({
        fromHandle: { nodeId: 'prompt-1', id: 'text', type: 'source' },
        toHandle: null,
      }),
    ).toEqual({ nodeId: 'prompt-1', handleId: 'text', mode: 'add-target' })
  })

  it('ignores drops that already landed on a handle', () => {
    expect(
      portMenuFromConnectEnd({
        fromHandle: { nodeId: 'prompt-1', id: 'text', type: 'source' },
        toHandle: { nodeId: 'imageGen-1', id: 'text' },
      }),
    ).toBeNull()
  })
})

describe('switchRemoveBgKind (ENG-1495)', () => {
  it('turns a photo cut-out block into the video kind and clears its old photo', () => {
    const photo = {
      id: 'removeBgImage-1',
      type: 'removeBgImage' as const,
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('removeBgImage'),
        status: 'done' as const,
        previewUrl: 'https://x/cut.png',
        generationId: 'img-1',
        outputVersions: [{ generationId: 'img-1', url: 'https://x/cut.png' }],
        options: { removeBgSubject: 'person' },
      },
    }
    const video = switchRemoveBgKind(photo, 'removeBgVideo')
    expect(video.type).toBe('removeBgVideo')
    expect(video.data).toMatchObject({ kind: 'removeBgVideo', status: 'idle', previewUrl: null, generationId: null, outputVersions: [] })
    // Settings carry over.
    expect(video.data.options).toEqual({ removeBgSubject: 'person' })
  })
})

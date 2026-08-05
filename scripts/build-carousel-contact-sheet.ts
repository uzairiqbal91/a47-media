import { readdir, mkdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const root = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--root='))?.slice('--root='.length) ??
    'test-output/carousel-eval/pilot',
)

interface Tile {
  account: string
  slide: number
  file: string
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

async function findTiles(): Promise<Tile[]> {
  const accounts = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const tiles: Tile[] = []

  for (const account of accounts) {
    const slidesDir = path.join(root, account, 'free-ai-subscriptions', 'slides')
    let files: string[]
    try {
      files = (await readdir(slidesDir)).filter((file) => file.endsWith('.png')).sort()
    } catch {
      continue
    }
    files.forEach((file, index) => {
      tiles.push({ account, slide: index + 1, file: path.join(slidesDir, file) })
    })
  }
  return tiles
}

async function buildSheet(params: {
  tiles: Tile[]
  output: string
  columns: number
  tileWidth: number
}): Promise<void> {
  const { tiles, columns, tileWidth } = params
  const imageHeight = Math.round(tileWidth * 1.25)
  const labelHeight = 34
  const gap = 14
  const rows = Math.ceil(tiles.length / columns)
  const width = columns * tileWidth + (columns + 1) * gap
  const height = rows * (imageHeight + labelHeight) + (rows + 1) * gap
  const composites: sharp.OverlayOptions[] = []

  for (const [index, tile] of tiles.entries()) {
    const column = index % columns
    const row = Math.floor(index / columns)
    const left = gap + column * (tileWidth + gap)
    const top = gap + row * (imageHeight + labelHeight + gap)
    const image = await sharp(tile.file)
      .resize(tileWidth, imageHeight, { fit: 'cover', position: 'top' })
      .png()
      .toBuffer()
    const label = Buffer.from(`
      <svg width="${tileWidth}" height="${labelHeight}" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="#18181b"/>
        <text x="10" y="23" fill="#ffffff" font-family="Arial, sans-serif" font-size="14" font-weight="700">
          ${escapeXml(tile.account)} · slide ${tile.slide}
        </text>
      </svg>
    `)
    composites.push({ input: image, left, top })
    composites.push({ input: label, left, top: top + imageHeight })
  }

  await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: '#0a0a0b',
    },
  }).composite(composites).png().toFile(params.output)
}

async function main(): Promise<void> {
  const tiles = await findTiles()
  if (tiles.length === 0) throw new Error(`No PNG renders found under ${root}`)

  const sheetsDir = path.join(root, 'contact-sheets')
  await mkdir(sheetsDir, { recursive: true })
  await buildSheet({
    tiles,
    output: path.join(sheetsDir, 'overview.png'),
    columns: 5,
    tileWidth: 200,
  })

  for (const account of [...new Set(tiles.map((tile) => tile.account))]) {
    await buildSheet({
      tiles: tiles.filter((tile) => tile.account === account),
      output: path.join(sheetsDir, `${account}.png`),
      columns: 4,
      tileWidth: 260,
    })
  }

  console.log(JSON.stringify({
    tiles: tiles.length,
    output: sheetsDir,
    accounts: [...new Set(tiles.map((tile) => tile.account))],
  }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { validateFontFile } from '../src/lib/brand/font-file'

async function main() {
  const directory = path.resolve('public/fonts/carousel')
  const files = (await readdir(directory)).filter((file) => /\.(ttf|otf)$/i.test(file)).sort()
  const faces = []
  for (const file of files) {
    const bytes = await readFile(path.join(directory, file))
    const font = validateFontFile(bytes)
    faces.push({
      file,
      family: font.familyName,
      postscriptName: font.postscriptName,
      weight: font.fontWeight,
      style: font.fontStyle,
      sha256: font.sha256,
      bytes: bytes.length,
    })
  }
  const report = {
    generatedAt: new Date().toISOString(),
    sourceDirectory: 'public/fonts/carousel',
    faceCount: faces.length,
    totalBytes: faces.reduce((sum, face) => sum + face.bytes, 0),
    families: [...new Set(faces.map((face) => face.family))].sort(),
    faces,
  }
  const outputDirectory = path.resolve('test-output/font-catalog')
  await mkdir(outputDirectory, { recursive: true })
  const output = path.join(outputDirectory, 'bundled-inventory.json')
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`)
  console.log(`Inventoried ${report.faceCount} bundled faces across ${report.families.length} families.`)
  console.log(`Report: ${path.relative(process.cwd(), output)}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})

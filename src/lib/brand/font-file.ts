import { createHash } from 'node:crypto'

const MAX_FONT_BYTES = 10 * 1024 * 1024

export interface ValidatedFontFile {
  familyName: string
  familyKey: string
  postscriptName: string | null
  fontWeight: number
  fontStyle: 'normal' | 'italic'
  extension: 'ttf' | 'otf'
  mimeType: string
  sha256: string
  aliases: string[]
}

function decodeName(bytes: Buffer, platformId: number): string {
  if (platformId === 0 || platformId === 3) {
    let result = ''
    for (let i = 0; i + 1 < bytes.length; i += 2) result += String.fromCharCode(bytes.readUInt16BE(i))
    return result.replace(/\0/g, '').trim()
  }
  return bytes.toString('latin1').replace(/\0/g, '').trim()
}

export function normalizeFontFamily(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function weightFromSubfamily(value: string): number {
  const name = value.toLowerCase()
  if (name.includes('thin')) return 100
  if (name.includes('extra light') || name.includes('extralight')) return 200
  if (name.includes('light')) return 300
  if (name.includes('medium')) return 500
  if (name.includes('semi bold') || name.includes('semibold') || name.includes('demi')) return 600
  if (name.includes('extra bold') || name.includes('extrabold')) return 800
  if (name.includes('black') || name.includes('heavy')) return 900
  if (name.includes('bold')) return 700
  return 400
}

export function validateFontFile(buffer: Buffer): ValidatedFontFile {
  if (buffer.length < 12 || buffer.length > MAX_FONT_BYTES) throw new Error('Font must be a valid TTF or OTF file under 10MB')
  const signature = buffer.subarray(0, 4).toString('latin1')
  const isTtf = buffer.readUInt32BE(0) === 0x00010000 || signature === 'true' || signature === 'typ1'
  const isOtf = signature === 'OTTO'
  if (!isTtf && !isOtf) throw new Error('Only validated TTF and OTF font files are supported')

  const tableCount = buffer.readUInt16BE(4)
  let nameOffset = -1
  let nameLength = 0
  let os2Offset = -1
  let os2Length = 0
  for (let i = 0; i < tableCount; i += 1) {
    const offset = 12 + i * 16
    if (offset + 16 > buffer.length) break
    const tag = buffer.subarray(offset, offset + 4).toString('latin1')
    if (tag === 'name') {
      nameOffset = buffer.readUInt32BE(offset + 8)
      nameLength = buffer.readUInt32BE(offset + 12)
    } else if (tag === 'OS/2') {
      os2Offset = buffer.readUInt32BE(offset + 8)
      os2Length = buffer.readUInt32BE(offset + 12)
    }
  }
  if (nameOffset < 0 || nameOffset + nameLength > buffer.length) throw new Error('Font metadata table is missing or invalid')

  const count = buffer.readUInt16BE(nameOffset + 2)
  const stringOffset = buffer.readUInt16BE(nameOffset + 4)
  const names = new Map<number, string[]>()
  for (let i = 0; i < count; i += 1) {
    const record = nameOffset + 6 + i * 12
    if (record + 12 > buffer.length) break
    const platformId = buffer.readUInt16BE(record)
    const languageId = buffer.readUInt16BE(record + 4)
    const nameId = buffer.readUInt16BE(record + 6)
    const length = buffer.readUInt16BE(record + 8)
    const relativeOffset = buffer.readUInt16BE(record + 10)
    const start = nameOffset + stringOffset + relativeOffset
    if (start + length > buffer.length || ![1, 2, 4, 6, 16, 17].includes(nameId)) continue
    const value = decodeName(buffer.subarray(start, start + length), platformId)
    if (!value) continue
    const values = names.get(nameId) ?? []
    if (languageId === 0x409) values.unshift(value)
    else values.push(value)
    names.set(nameId, Array.from(new Set(values)))
  }
  const familyName = names.get(16)?.[0] ?? names.get(1)?.[0] ?? names.get(4)?.[0]
  if (!familyName) throw new Error('Font family name could not be read')
  const subfamily = names.get(17)?.[0] ?? names.get(2)?.[0] ?? 'Regular'
  const os2Weight = os2Offset >= 0 && os2Length >= 6 && os2Offset + 6 <= buffer.length
    ? buffer.readUInt16BE(os2Offset + 4)
    : null
  const aliases = Array.from(new Set([familyName, ...(names.get(4) ?? []), ...(names.get(6) ?? [])]))
  return {
    familyName,
    familyKey: normalizeFontFamily(familyName),
    postscriptName: names.get(6)?.[0] ?? null,
    fontWeight: os2Weight && os2Weight >= 1 && os2Weight <= 1000 ? os2Weight : weightFromSubfamily(subfamily),
    fontStyle: /italic|oblique/i.test(subfamily) ? 'italic' : 'normal',
    extension: isOtf ? 'otf' : 'ttf',
    mimeType: isOtf ? 'font/otf' : 'font/ttf',
    sha256: createHash('sha256').update(buffer).digest('hex'),
    aliases,
  }
}

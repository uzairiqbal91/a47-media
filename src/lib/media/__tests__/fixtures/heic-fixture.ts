import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** A real 320 × 240 HEIC photo (ENG-1117): the left half blue, the right half red. */
export const HEIC_FIXTURE: Buffer = readFileSync(join(__dirname, 'two-tone.heic'))

/** HEIC bytes with a valid header and nothing readable after it: a damaged photo. */
export const CORRUPT_HEIC: Buffer = Buffer.concat([HEIC_FIXTURE.subarray(0, 40), Buffer.alloc(400, 7)])

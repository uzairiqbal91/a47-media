import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { measureVisibleChange } from './slide-edit-visible-change'

const canvas = { width: 400, height: 400 }
const plain = () => sharp({ create: { width: 400, height: 400, channels: 3, background: '#808080' } }).png().toBuffer()
/** A black square in the top-left corner, far from the centre. */
async function cornerChanged(): Promise<Buffer> {
  const square = await sharp({ create: { width: 60, height: 60, channels: 3, background: '#000000' } }).png().toBuffer()
  return sharp(await plain()).composite([{ input: square, left: 10, top: 10 }]).png().toBuffer()
}

describe('measureVisibleChange (ENG-2133)', () => {
  it('only looks inside the marked region: a change elsewhere is no visible change there', async () => {
    const [source, result] = await Promise.all([plain(), cornerChanged()])
    await expect(measureVisibleChange({ source, result, selection: { type: 'point', x: 500, y: 500 }, canvas }))
      .resolves.toEqual({ changed_ratio: 0, unchanged: true })
    await expect(measureVisibleChange({ source, result, selection: { type: 'bbox', x1: 0, y1: 0, x2: 300, y2: 300 }, canvas }))
      .resolves.toMatchObject({ unchanged: false })
  })

  it('checks the whole picture for a whole-picture edit, and every area of a multi-area edit', async () => {
    const [source, result] = await Promise.all([plain(), cornerChanged()])
    await expect(measureVisibleChange({ source, result, selection: { type: 'whole' }, canvas })).resolves.toMatchObject({ unchanged: false })
    await expect(measureVisibleChange({
      source,
      result,
      selection: { type: 'areas', areas: [
        { target: { type: 'point', x: 900, y: 900 }, note: 'Fix the logo' },
        { target: { type: 'point', x: 100, y: 100 }, note: 'Fix the date' },
      ] },
      canvas,
    })).resolves.toMatchObject({ unchanged: false })
  })

  it('throws on a picture it cannot read, so the caller skips the check', async () => {
    await expect(measureVisibleChange({ source: Buffer.from('not an image'), result: await plain(), selection: { type: 'whole' }, canvas }))
      .rejects.toThrow()
  })

  it('counts a colour change of the same brightness (red text turned green)', async () => {
    const block = (colour: string) => sharp({ create: { width: 400, height: 400, channels: 3, background: '#808080' } })
      .composite([{ input: { create: { width: 160, height: 40, channels: 3, background: colour } }, left: 120, top: 180 }]).png().toBuffer()
    const [source, result] = await Promise.all([block('#c00000'), block('#008a00')])
    await expect(measureVisibleChange({ source, result, selection: { type: 'point', x: 500, y: 500 }, canvas }))
      .resolves.toMatchObject({ unchanged: false })
  })

  it('counts one small changed mark inside a tapped box (a changed digit)', async () => {
    const digit = await sharp({ create: { width: 8, height: 14, channels: 3, background: '#000000' } }).png().toBuffer()
    const [source, result] = await Promise.all([plain(), sharp(await plain()).composite([{ input: digit, left: 196, top: 193 }]).png().toBuffer()])
    await expect(measureVisibleChange({ source, result, selection: { type: 'point', x: 500, y: 500 }, canvas }))
      .resolves.toMatchObject({ unchanged: false })
  })

  it('lines the two pictures up the same way when the source is a different shape from the canvas', async () => {
    const square = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#808080' } }).png().toBuffer()
    const tall = { width: 400, height: 500 }
    await expect(measureVisibleChange({ source: square, result: square, selection: { type: 'whole' }, canvas: tall }))
      .resolves.toEqual({ changed_ratio: 0, unchanged: true })
  })
})

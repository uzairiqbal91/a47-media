import { describe, expect, it } from 'vitest'
import { UGC_AD_BANS, UGC_CAMERA_HABITS, UGC_TEXTURE, buildUgcAdPrompt, clampUgcDuration } from '../ugc-ad-prompt'

const adam = {
  durationSec: 12,
  personName: 'Adam',
  whyFilming: 'proving one fill of coffee is still hot so he does not buy a second cup',
  tone: 'Tired and plain-spoken, a person talking to a friend, not a polished advertisement',
  personCard: 'man in his early thirties, medium-brown skin, short black hair, light blue shirt, dark trousers',
  room: 'cramped office desk in the morning, warm desk lamp mixed with cool window light',
  productName: 'the black thermal bottle',
  slices: [
    { startSec: 0, endSec: 4, camera: 'Phone propped crookedly beside the laptop', action: 'Adam frowns at the cold paper cup', line: 'I used to buy a second coffee by ten.', emotion: 'annoyed', tone: 'flat', pace: 'natural' },
    { startSec: 4, endSec: 8, camera: 'Shaky close-up', action: 'Autofocus hunts, then locks on @Image 2 (the black thermal bottle) as he lifts it and sips', line: 'This stays hot the whole morning.', emotion: 'relieved', tone: 'warmer', pace: 'natural' },
    { startSec: 8, endSec: 12, camera: 'He looks into the lens', action: 'The bottle stays in his hand, label readable', line: 'One fill. Still hot at my desk.', emotion: 'pleased', tone: 'clear', pace: 'natural' },
  ],
}

describe('buildUgcAdPrompt', () => {
  it('keeps the locked block order and the constants', () => {
    const prompt = buildUgcAdPrompt(adam)
    const format = prompt.indexOf('Vertical 9:16, exactly 12 seconds')
    const camera = prompt.indexOf(UGC_CAMERA_HABITS)
    const texture = prompt.indexOf(UGC_TEXTURE)
    const person = prompt.indexOf('Adam: man in his early thirties')
    const sheet = prompt.indexOf('@Image 1 (Adam, the character sheet)')
    const product = prompt.indexOf('@Image 2 (the black thermal bottle)')
    const room = prompt.indexOf('Environment: cramped office desk')
    const clock = prompt.indexOf('0-4s:')
    const bans = prompt.indexOf('No subtitles.')
    expect(format).toBeLessThan(camera)
    expect(camera).toBeLessThan(texture)
    expect(texture).toBeLessThan(person)
    expect(person).toBeLessThan(sheet)
    expect(sheet).toBeLessThan(product)
    expect(product).toBeLessThan(room)
    expect(room).toBeLessThan(clock)
    expect(clock).toBeLessThan(bans)
    for (const ban of UGC_AD_BANS) expect(prompt).toContain(ban)
    expect(prompt).toContain('Keep its exact packaging, label, colors, and proportions.')
    expect(prompt).not.toContain('cinematic')
  })

  it('swaps the person, room, product, and lines without dropping the sheet or the product photo', () => {
    const prompt = buildUgcAdPrompt({
      ...adam,
      personName: 'Chase',
      productName: 'Attitude Nourishing Shampoo',
      room: 'cramped apartment bathroom at night',
      slices: [
        { ...adam.slices[0], action: 'Chase frowns at the dry ends', line: 'My date is in an hour.' },
        { ...adam.slices[1], action: 'Autofocus hunts, then locks on the bottle as she lifts it' },
        { ...adam.slices[2], action: 'The bottle stays in her hand, label readable', camera: 'She looks into the lens' },
      ],
    })
    expect(prompt).toContain('@Image 1 (Chase, the character sheet)')
    expect(prompt).toContain('@Image 2 (Attitude Nourishing Shampoo)')
    expect(prompt).toContain('cramped apartment bathroom at night')
    expect(prompt).toContain('"My date is in an hour."')
    expect(prompt).not.toContain('Adam')
  })

  it('clamps the length to 8–15 seconds', () => {
    expect(clampUgcDuration(4)).toBe(8)
    expect(clampUgcDuration(30)).toBe(15)
    expect(buildUgcAdPrompt({ ...adam, durationSec: 4 })).toContain('exactly 8 seconds')
  })
})

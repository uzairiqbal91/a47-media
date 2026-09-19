/** Studio's warm-paper look (ENG-721), as class fragments so every surface reads the same. */
export const ui = {
  ink: 'text-[#1A1714]',
  muted: 'text-[#6F675C]',
  faint: 'text-[#A39A8D]',
  rust: 'text-[#B8451E]',
  card: 'bg-[#FFFDF9] border border-[#E6DFD3] shadow-[0_1px_2px_rgba(26,23,20,0.05)]',
  cardActive: 'bg-[#FBEAE2] border border-[#B8451E]',
  line: 'border-[#E6DFD3]',
  chip: 'inline-flex items-center rounded-full border border-[#E6DFD3] px-2.5 py-1 text-xs text-[#6F675C]',
  label: 'text-[11px] uppercase tracking-[0.06em] text-[#6F675C]',
  segment: 'flex gap-1 rounded-lg bg-[#FFFDF9] p-1',
  segmentOn: 'rounded-md bg-[#E6DFD3] px-3 py-1.5 text-xs font-medium text-[#1A1714]',
  segmentOff: 'rounded-md px-3 py-1.5 text-xs font-medium text-[#6F675C] hover:text-[#1A1714]',
  button: 'inline-flex items-center justify-center gap-2 rounded-lg border border-[#E6DFD3] bg-[#FFFDF9] px-3.5 py-2 text-[13px] font-medium text-[#1A1714] hover:bg-[#F6F1E9] disabled:opacity-50 disabled:cursor-not-allowed',
  buttonPrimary: 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#B8451E] px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-[#9A3818] disabled:opacity-50 disabled:cursor-not-allowed',
  buttonInk: 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#1A1714] px-3.5 py-2 text-[13px] font-semibold text-[#F6F1E9] hover:bg-black',
  tint: ['bg-[#DDD3C4]', 'bg-[#C9D6D2]', 'bg-[#E0CCC7]', 'bg-[#D5DAC5]', 'bg-[#D4CFDE]', 'bg-[#CBD0D7]'],
  display: 'font-display',
}

export function tintFor(id: string): string {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return ui.tint[h % ui.tint.length]
}

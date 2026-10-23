/**
 * Studio's look (ENG-721), as class fragments so every surface reads the same. ENG-1486: the
 * fragments read the A47 tokens instead of the warm-paper hex, so the Studio follows the shell it
 * sits in. The six tints stay: they are placeholder washes for media that has not loaded.
 */
export const ui = {
  ink: 'text-foreground',
  muted: 'text-muted-foreground',
  faint: 'text-muted-foreground/70',
  rust: 'text-primary',
  card: 'bg-card border border-border',
  cardActive: 'bg-accent border border-primary',
  line: 'border-border',
  chip: 'inline-flex items-center rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground',
  label: 'text-[11px] uppercase tracking-[0.06em] text-muted-foreground',
  segment: 'flex gap-1 rounded-lg bg-card p-1',
  segmentOn: 'rounded-md bg-muted px-3 py-1.5 text-xs font-medium text-foreground',
  segmentOff: 'rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground',
  button: 'inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-[13px] font-medium text-foreground hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed',
  buttonPrimary: 'inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed',
  buttonInk: 'inline-flex items-center justify-center gap-2 rounded-lg bg-foreground px-3.5 py-2 text-[13px] font-semibold text-background hover:bg-foreground/90',
  tint: ['bg-[#DDD3C4]', 'bg-[#C9D6D2]', 'bg-[#E0CCC7]', 'bg-[#D5DAC5]', 'bg-[#D4CFDE]', 'bg-[#CBD0D7]'],
  /** In-tool titles are Inter (D5); only the page title, the top bar's "Studio", is Fraunces. */
  display: 'font-sans',
}

export function tintFor(id: string): string {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return ui.tint[h % ui.tint.length]
}

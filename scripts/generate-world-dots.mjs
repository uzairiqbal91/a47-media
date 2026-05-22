// Regenerates public/marketing/world-dots.svg — the dot-matrix world used by
// the editorial <WorldReachMap> (company + customers pages). Continents are
// sampled from Natural Earth 110m land on a fixed lon/lat grid; land points
// become dots in the editorial-rule colour.
//
// Run:  node scripts/generate-world-dots.mjs
//
// WORLD_BOUNDS below MUST stay identical to WORLD_BOUNDS in
// src/components/marketing/editorial/WorldReachMap.tsx, otherwise the plotted
// hub/customer markers will drift off the land.

import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const LAND_URL =
  'https://raw.githubusercontent.com/martynafford/natural-earth-geojson/master/110m/physical/ne_110m_land.json'

const WORLD_BOUNDS = { lonMin: -140, lonMax: 165, latMin: -55, latMax: 75 }
const STEP = 3.0 // degrees between dots
const LON_SPAN = WORLD_BOUNDS.lonMax - WORLD_BOUNDS.lonMin
const LAT_SPAN = WORLD_BOUNDS.latMax - WORLD_BOUNDS.latMin
const OUT = resolve(process.cwd(), 'public/marketing/world-dots.svg')

function pointInRing(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1]
    const xj = ring[j][0], yj = ring[j][1]
    const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}
// even-odd across all rings handles holes (inland seas)
function pointInPolygon(x, y, rings) {
  let inside = false
  for (const ring of rings) if (pointInRing(x, y, ring)) inside = !inside
  return inside
}

const res = await fetch(LAND_URL)
if (!res.ok) throw new Error(`Failed to fetch land GeoJSON: ${res.status}`)
const land = await res.json()

const polys = []
for (const f of land.features) {
  const g = f.geometry
  if (g.type === 'Polygon') polys.push(g.coordinates)
  else if (g.type === 'MultiPolygon') for (const p of g.coordinates) polys.push(p)
}

const dots = []
for (let lat = WORLD_BOUNDS.latMax; lat >= WORLD_BOUNDS.latMin; lat -= STEP) {
  for (let lon = WORLD_BOUNDS.lonMin; lon <= WORLD_BOUNDS.lonMax; lon += STEP) {
    let onLand = false
    for (const poly of polys) {
      if (pointInPolygon(lon, lat, poly)) { onLand = true; break }
    }
    if (!onLand) continue
    const x = +(lon - WORLD_BOUNDS.lonMin).toFixed(1)
    const y = +(WORLD_BOUNDS.latMax - lat).toFixed(1)
    dots.push(`<circle cx="${x}" cy="${y}" r="0.62"/>`)
  }
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LON_SPAN} ${LAT_SPAN}" fill="#D0D0D0" shape-rendering="geometricPrecision">${dots.join('')}</svg>`
writeFileSync(OUT, svg)
console.log(`Wrote ${OUT} — ${dots.length} dots, viewBox ${LON_SPAN}x${LAT_SPAN} (aspect ${(LON_SPAN / LAT_SPAN).toFixed(3)})`)

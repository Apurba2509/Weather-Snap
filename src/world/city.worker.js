import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { buildSuburbs, buildTile } from './citymesh.js'
import { tileMetres, tileX, tileY } from './geo.js'

let current = 0
const aborts = new Map()

const fill = (url, z, x, y) => { const n = 2 ** z; return url.replace('{z}', z).replace('{x}', ((x % n) + n) % n).replace('{y}', y) }

async function layers(url, z, x, y, signal) {
  if (y < 0 || y >= 2 ** z) return {}
  const res = await fetch(fill(url, z, x, y), { signal })
  if (res.status === 404 || res.status === 204) return {}
  if (!res.ok) throw new Error(`Map tile answered ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  return bytes.length ? new VectorTile(new PbfReader(bytes)).layers : {}
}

async function near({ id, url, tile, lat, lon, detail }, signal) {
  const got = await layers(url, tile.z, tile.x, tile.y, signal)
  if (id !== current) return
  const built = buildTile(got, tile, { lat, lon, detail })
  const send = [built.buildings, built.water, built.land, built.pave, built.roads].flatMap((m) => [m.vertices, m.indices])
  self.postMessage({ id, kind: 'tile', tile, ...built }, [...send, built.trees, built.beacons, built.peaks, built.plan])
}

/** The wider country: rivers, sea, woods, built-up land and real mountains. */
async function far({ id, url, lat, lon, near: box, flat, detail }, signal) {
  const z = tileMetres(lat, 11) < 12500 ? 10 : 11
  const size = tileMetres(lat, z)
  const x0 = Math.floor(tileX(lon, z)) - 1, y0 = Math.floor(tileY(lat, z)) - 1
  const left = (x0 - tileX(lon, z)) * size, top = (y0 - tileY(lat, z)) * size
  const px = 512, canvas = new OffscreenCanvas(px * 3, px * 3), c = canvas.getContext('2d', { alpha: false })
  const relief = new OffscreenCanvas(768, 768), r = relief.getContext('2d', { willReadFrequently: true })
  r.fillStyle = 'rgb(128 0 0)' // sea level in this encoding
  r.fillRect(0, 0, 768, 768)
  const jobs = []
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
    jobs.push(layers(url, z, x0 + i, y0 + j, signal).then((l) => {
      c.save()
      c.beginPath(); c.rect(i * px, j * px, px, px); c.clip()
      c.translate(i * px, j * px); c.scale(px / 4096, px / 4096)
      c.globalCompositeOperation = 'lighter'
      const paint = (name, colour, test, stroke) => {
        const layer = l[name]
        for (let k = 0; k < (layer?.length ?? 0); k++) {
          const f = layer.feature(k)
          if (!test(f.properties)) continue
          c.beginPath()
          for (const ring of f.loadGeometry()) ring.forEach((p, n) => (n ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
          if (stroke) { c.strokeStyle = colour; c.lineWidth = stroke; c.stroke() } else if (f.type === 3) { c.fillStyle = colour; c.fill('evenodd') }
        }
      }
      const urban = new Set(['residential', 'suburb', 'quarter', 'neighbourhood', 'commercial', 'industrial', 'retail'])
      paint('landuse', '#00f', (p) => urban.has(p.class))
      paint('transportation', '#00a', (p) => ['motorway', 'trunk', 'primary', 'secondary'].includes(p.class), 26)
      paint('landcover', '#0f0', (p) => p.class === 'wood')
      paint('landcover', '#040', (p) => p.class === 'grass' || p.class === 'farmland')
      paint('water', '#f00', () => true)
      c.restore()
    }).catch(() => {}))
    jobs.push(fetch(fill('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', z, x0 + i, y0 + j), { signal })
      .then((res) => (res.ok ? res.blob() : Promise.reject(res.status)))
      .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
      .then((b) => r.drawImage(b, i * 256, j * 256)).catch(() => {}))
  }
  await Promise.all(jobs)
  if (id !== current) return

  const bytes = r.getImageData(0, 0, 768, 768).data
  const heights = new Float32Array(768 * 768)
  for (let i = 0; i < heights.length; i++) heights[i] = bytes[i * 4] * 256 + bytes[i * 4 + 1] + bytes[i * 4 + 2] / 256 - 32768
  const ox = Math.round((-left / (size * 3)) * 768), oy = Math.round((-top / (size * 3)) * 768)
  let base = 0, n = 0
  for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) { const h = heights[(oy + y) * 768 + ox + x]; if (h > -430) { base += h; n++ } }
  base = n ? base / n : 0
  // The sea floor is not scenery: water stays at its surface.
  for (let i = 0; i < heights.length; i++) heights[i] = (base > -20 ? Math.max(heights[i], 0) : heights[i]) - Math.max(base, base > -20 ? 0 : base)

  const small = new OffscreenCanvas(512, 512), s = small.getContext('2d', { willReadFrequently: true })
  s.drawImage(canvas, 0, 0, 512, 512)
  const where = [left, top, size * 3]
  const suburbs = buildSuburbs({ mask: s.getImageData(0, 0, 512, 512).data, heights, where, near: box, flat, lat, lon, amount: detail ? 11000 : 3500 })
  const mask = canvas.transferToImageBitmap()
  self.postMessage({ id, kind: 'far', mask, heights, where, base, suburbs }, [mask, heights.buffer, suburbs.vertices, suburbs.indices])
}

self.onmessage = async ({ data }) => {
  if (data.id !== current) {
    for (const [id, a] of aborts) if (id !== data.id) { a.abort(); aborts.delete(id) }
    current = data.id
  }
  if (data.kind === 'stop') return
  if (!aborts.has(data.id)) aborts.set(data.id, new AbortController())
  try {
    await (data.kind === 'near' ? near : far)(data, aborts.get(data.id).signal)
  } catch (error) {
    if (data.id === current) self.postMessage({ id: data.id, kind: 'failed', what: data.kind, reason: String(error) })
  }
}

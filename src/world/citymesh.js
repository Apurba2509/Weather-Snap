import earcut from 'earcut'

// Turns one decoded map tile into triangles. Runs inside a worker, and is kept
// free of anything browser-only so it can be tested directly.

/** Growable vertex and index storage with float and byte views on one buffer. */
class Mesh {
  constructor(words) {
    this.words = words
    this.count = 0
    this.used = 0
    this.reserve(4096)
    this.index = new Uint32Array(8192)
  }
  reserve(vertices) {
    const old = this.f
    this.f = new Float32Array(vertices * this.words)
    this.i8 = new Int8Array(this.f.buffer)
    this.u8 = new Uint8Array(this.f.buffer)
    if (old) this.f.set(old)
    this.room = vertices
  }
  /** Returns the number of the next vertex, making room for n of them. */
  next(n) {
    while (this.count + n > this.room) this.reserve(this.room * 2)
    const at = this.count
    this.count += n
    return at
  }
  tri(a, b, c) {
    if (this.used + 3 > this.index.length) {
      const old = this.index
      this.index = new Uint32Array(old.length * 2)
      this.index.set(old)
    }
    this.index[this.used++] = a
    this.index[this.used++] = b
    this.index[this.used++] = c
  }
  finish() {
    return { vertices: this.f.slice(0, this.count * this.words).buffer, indices: this.index.slice(0, this.used).buffer, count: this.used }
  }
}

export const signedArea = (r) => {
  let s = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j].x * r[i].y - r[i].x * r[j].y
  return s / 2
}

/** Groups rings into polygons: positive rings are outlines, negative are holes. */
export function toPolygons(rings) {
  const out = []
  for (const ring of rings) {
    const area = signedArea(ring)
    if (area > 0) out.push({ outer: ring, holes: [], area })
    else if (area < 0 && out.length) out.at(-1).holes.push(ring)
  }
  return out
}

/** Drops the repeated last point and corners that are not really corners. */
function tidy(ring, slack) {
  const p = ring.slice()
  if (p.length > 1 && p[0].x === p.at(-1).x && p[0].y === p.at(-1).y) p.pop()
  for (let i = 0; i < p.length && p.length > 3;) {
    const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length]
    const dx = c.x - a.x, dy = c.y - a.y, len = Math.hypot(dx, dy)
    const off = len ? Math.abs((b.x - a.x) * dy - (b.y - a.y) * dx) / len : 0
    if (off < slack) p.splice(i, 1)
    else i++
  }
  return p
}

const hash = (x, y) => {
  let h = Math.imul(Math.round(x * 8) ^ 0x5bd1e995, 0x27d4eb2d) ^ Math.imul(Math.round(y * 8) ^ 0x1b873593, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
const spin = (s, k) => { const v = Math.sin(s * 91.7 + k * 37.3) * 43758.5453; return v - Math.floor(v) }

// Every part of the world paints its houses differently.
const PAINT = {
  southAsia: ['#e6cf9a', '#d9b27c', '#e9e1cf', '#c98a62', '#d8a5a0', '#a9c4bd', '#efe6d2', '#b9d0d8', '#c9b48e', '#b5533c', '#e2c6b0', '#d7d2c4', '#9fb59a', '#caa27a'],
  mediterranean: ['#f1e8d6', '#e8d3ae', '#e3b98c', '#d99f74', '#f5efe4', '#e9c9a9', '#dcc9a8', '#cf8f6b'],
  northern: ['#c9a27e', '#a8604a', '#8f4f40', '#d9cdb8', '#b7836a', '#cbbfae', '#9c8574', '#e3dccd', '#7f8b90'],
  nordic: ['#a5402f', '#d9a441', '#e9e2d2', '#5f7f93', '#c46a4a', '#d7d9d6', '#8a9a7b', '#b8453a', '#e6c98b'],
  desert: ['#e3cfa9', '#d8bf94', '#eadfc6', '#cdb088', '#f0e8d8', '#c9ac84', '#dcd2bd'],
  eastAsia: ['#d6d3cc', '#c2c0ba', '#e6e3dc', '#a9aaa8', '#cbb9a2', '#dcdad6', '#9a9c9d', '#c7b9a9', '#b3a08c'],
  americas: ['#a65c46', '#8d4c3c', '#cdbfa9', '#d9d0c0', '#b98f6f', '#9c9c98', '#c2ab8c', '#7e6a5d', '#e1dacb'],
  latin: ['#e8b45c', '#d9785a', '#79aeb0', '#e9ddc4', '#cf6f5a', '#e3c99a', '#b7c98f', '#f0e6d2', '#c98a5b'],
  any: ['#d8cfc0', '#c9b79c', '#e4dccd', '#b9a58c', '#cfc6bb', '#a8958a', '#d6b89a', '#c4c2bd', '#c98f6e', '#a9b0b3'],
}
export function paintFor(lat, lon) {
  if (lon > 60 && lon < 98 && lat > 5 && lat < 36) return PAINT.southAsia
  if (lat > 54 && lon > -30 && lon < 45) return PAINT.nordic
  if (lon > -12 && lon < 40 && lat > 44) return PAINT.northern
  if (lon > -12 && lon < 40 && lat > 34) return PAINT.mediterranean
  if (lon > -18 && lon < 63 && lat > 11) return PAINT.desert
  if (lon > 98 && lon < 150 && lat > 18) return PAINT.eastAsia
  if (lon < -60 && lat > 30) return PAINT.americas
  if (lon < -30 && lat <= 30) return PAINT.latin
  return PAINT.any
}
const TOWERS = ['#8fa3b3', '#a9b4ba', '#6f8798', '#bcc3c6', '#7c8d99', '#98a7a8']
const SHEDS = ['#b3b7b8', '#9aa3a8', '#c7c4bd', '#8d989c']
const COTTAGES = ['#e8e0d2', '#d9c7ae', '#efe9df', '#c8a988', '#b98d73', '#d5d0c6']
const rgb = (hex) => {
  if (typeof hex !== 'string' || hex[0] !== '#') return null
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1, 7)
  const v = parseInt(h, 16)
  return h.length === 6 && Number.isFinite(v) ? [v >> 16, (v >> 8) & 255, v & 255] : null
}

export const STYLE = { masonry: 0, tower: 1, shed: 2, cottage: 3, plain: 4 }

/** Storeys where the map does not say, from footprint and how dense the area is. */
export function guessHeight(area, seed, density) {
  const roll = spin(seed, 1)
  const storeys = area < 45 ? 1 + roll : area < 140 ? 1.6 + roll * 2 : area < 600 ? 2.4 + roll * 3.4 : area < 2600 ? 3 + roll * 5 : 1.8 + roll * 2.6
  const tail = spin(seed, 2) > 0.965 && area > 120 && area < 2600 ? 1.9 : 1
  return storeys * tail * 3.3 * (0.72 + 0.5 * Math.min(density / 0.3, 1))
}

/** Pixels per tile in the map of what is built on. */
export const PLAN = 512

const BUILDING_WORDS = 7
const FOOT = -14 // walls carry on underground, so a hopping city shows no gaps

class Builder {
  constructor(mesh) { this.m = mesh }

  vertex(at, x, y, z, nx, ny, nz, style, u, top, colour, seed) {
    const { f, i8, u8 } = this.m
    const w = at * BUILDING_WORDS
    f[w] = x; f[w + 1] = y; f[w + 2] = z; f[w + 4] = u; f[w + 5] = top
    const b = w * 4
    i8[b + 12] = nx * 127; i8[b + 13] = ny * 127; i8[b + 14] = nz * 127; i8[b + 15] = style
    u8[b + 24] = colour[0]; u8[b + 25] = colour[1]; u8[b + 26] = colour[2]; u8[b + 27] = seed * 255
  }

  walls(ring, low, high, style, colour, seed) {
    let along = Math.floor(seed * 7) * 3.2
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length]
      const dx = b.x - a.x, dz = b.y - a.y, len = Math.hypot(dx, dz)
      if (len < 0.05) continue
      const nx = dz / len, nz = -dx / len
      const v = this.m.next(4)
      this.vertex(v, a.x, low, a.y, nx, 0, nz, style, along, high, colour, seed)
      this.vertex(v + 1, b.x, low, b.y, nx, 0, nz, style, along + len, high, colour, seed)
      this.vertex(v + 2, b.x, high, b.y, nx, 0, nz, style, along + len, high, colour, seed)
      this.vertex(v + 3, a.x, high, a.y, nx, 0, nz, style, along, high, colour, seed)
      this.m.tri(v, v + 3, v + 2)
      this.m.tri(v, v + 2, v + 1)
      along += len
    }
  }

  flat(rings, high, style, colour, seed) {
    const flat = [], holes = []
    for (const r of rings) {
      if (flat.length) holes.push(flat.length / 2)
      for (const p of r) flat.push(p.x, p.y)
    }
    const v = this.m.next(flat.length / 2)
    for (let i = 0; i < flat.length / 2; i++) this.vertex(v + i, flat[i * 2], high, flat[i * 2 + 1], 0, 1, 0, style, 0, high, colour, seed)
    const t = earcut(flat, holes)
    for (let i = 0; i < t.length; i += 3) this.up(v, flat, t[i], t[i + 1], t[i + 2])
  }

  up(v, flat, a, b, c) {
    const cross = (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]) - (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2])
    if (cross > 0) this.m.tri(v + a, v + c, v + b)
    else this.m.tri(v + a, v + b, v + c)
  }

  face(points, style, colour, seed, top) {
    const [a, b, c] = points
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2]
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l; ny /= l; nz /= l
    const v = this.m.next(points.length)
    points.forEach((p, i) => this.vertex(v + i, p[0], p[1], p[2], nx, ny, nz, style, 0, top, colour, seed))
    for (let i = 2; i < points.length; i++) this.m.tri(v, v + i - 1, v + i)
  }

  /** A ridge along the longer side of a four-cornered house. */
  gable(r, high, colour, seed) {
    const side = (i) => Math.hypot(r[(i + 1) % 4].x - r[i].x, r[(i + 1) % 4].y - r[i].y)
    const k = side(0) + side(2) >= side(1) + side(3) ? 0 : 1
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => r[(i + k) % 4])
    const span = (side((k + 1) % 4) + side((k + 3) % 4)) / 2
    const ridge = high + Math.min(span * 0.36, 5.5)
    const m0 = [(d.x + a.x) / 2, ridge, (d.y + a.y) / 2], m1 = [(b.x + c.x) / 2, ridge, (b.y + c.y) / 2]
    const p = (q) => [q.x, high, q.y]
    this.face([p(a), m0, m1, p(b)], STYLE.cottage, colour.roof, seed, ridge)
    this.face([p(c), m1, m0, p(d)], STYLE.cottage, colour.roof, seed, ridge)
    this.face([p(b), m1, p(c)], STYLE.plain, colour.wall, seed, ridge)
    this.face([p(d), m0, p(a)], STYLE.plain, colour.wall, seed, ridge)
  }

  box(cx, cz, w, d, ax, az, low, high, colour, seed, style = STYLE.plain) {
    const c = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([x, z]) => ({ x: cx + (x * ax - z * az) / 2, y: cz + (x * az + z * ax) / 2 }))
    this.walls(c, low, high, style, colour, seed)
    this.flat([c], high, style, colour, seed)
  }
}

/** Marks which ground is built on, so trees do not grow through houses. */
class Plot {
  constructor(size, cells) { this.n = cells; this.k = cells / size; this.bits = new Uint8Array(cells * cells) }
  fill(ring, left, top) {
    let lo = Infinity, hi = -Infinity
    for (const p of ring) { lo = Math.min(lo, p.y); hi = Math.max(hi, p.y) }
    const y0 = Math.max(0, Math.floor((lo - top) * this.k)), y1 = Math.min(this.n - 1, Math.ceil((hi - top) * this.k))
    for (let y = y0; y <= y1; y++) {
      const wy = (y + 0.5) / this.k + top
      const xs = []
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j], b = ring[i]
        if (a.y > wy !== b.y > wy) xs.push(a.x + ((wy - a.y) / (b.y - a.y)) * (b.x - a.x))
      }
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const x0 = Math.max(0, Math.floor((xs[i] - left) * this.k)), x1 = Math.min(this.n - 1, Math.floor((xs[i + 1] - left) * this.k))
        if (x1 >= x0) this.bits.fill(1, y * this.n + x0, y * this.n + x1 + 1)
      }
    }
  }
  /** Half-size copy, 0..255, for shading the ground between buildings. */
  shrink() {
    const n = this.n / 2, out = new Uint8Array(n * n)
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * 2 * this.n + x * 2
      out[y * n + x] = (this.bits[i] + this.bits[i + 1] + this.bits[i + this.n] + this.bits[i + this.n + 1]) * 63.75
    }
    return out
  }
  taken(x, y) {
    const i = Math.floor(x * this.k), j = Math.floor(y * this.k)
    return i < 0 || j < 0 || i >= this.n || j >= this.n || this.bits[j * this.n + i] === 1
  }
}

const LAND = { grass: 0, park: 0, cemetery: 0, golf_course: 0, garden: 0, wood: 1, sand: 2, rock: 3, ice: 4, pitch: 5, track: 5, playground: 5, stadium: 5, farmland: 6, wetland: 0, railway: 7 }
// class: [code, half width in metres, street lamps and traffic]
const ROADS = {
  motorway: [0, 11, 1], trunk: [0, 9.5, 1], primary: [1, 8, 1], secondary: [2, 6.5, 1], tertiary: [3, 5, 1],
  minor: [4, 3.4, 1], service: [5, 2.2, 0], busway: [3, 4, 0], raceway: [5, 5, 0], rail: [6, 1.9, 0], transit: [6, 1.9, 0], path: [7, 1.1, 0], track: [7, 1.3, 0],
}

/**
 * @param layers decoded vector tile layers
 * @param area   where the tile sits: left, top and size in metres
 * @param o      lat, detail (1 for full), centre plaza radius
 */
export function buildTile(layers, area, { lat = 0, lon = 0, detail = 1 } = {}) {
  const WALLS = paintFor(lat, lon)
  const scale = area.size / 4096
  const place = (p) => ({ x: area.left + p.x * scale, y: area.top + p.y * scale })
  const inside = (x, y) => x >= area.left && y >= area.top && x < area.left + area.size && y < area.top + area.size
  const each = (name, visit) => {
    const layer = layers[name]
    for (let i = 0; i < (layer?.length ?? 0); i++) { const f = layer.feature(i); visit(f, f.properties) }
  }
  const metres = (f) => f.loadGeometry().map((r) => r.map(place))

  // ---- buildings
  const plot = new Plot(area.size, PLAN * 2)
  const found = []
  let built = 0
  each('building', (f, p) => {
    if (p.hide_3d) return
    for (const poly of toPolygons(metres(f))) {
      if (poly.area < 14) continue
      // Corners nobody could make out from the centre are not worth drawing.
      const away = Math.hypot(poly.outer[0].x, poly.outer[0].y)
      const slack = away < 800 ? 0.4 : away < 1500 ? 0.9 : 1.7
      if (away > 1700 && poly.area < 45) continue
      const outer = tidy(poly.outer, slack)
      if (outer.length < 3) continue
      let x = 0, y = 0
      for (const q of outer) { x += q.x; y += q.y }
      x /= outer.length; y /= outer.length
      if (!inside(x, y)) continue // the neighbouring tile has it
      built += poly.area
      plot.fill(outer, area.left, area.top)
      found.push({ outer, holes: poly.holes.map((h) => tidy(h, slack)).filter((h) => h.length > 2), area: poly.area, x, y, seed: hash(x, y), stated: p.render_height, low: p.render_min_height ?? 0, colour: rgb(p.colour) })
    }
  })
  const density = built / area.size ** 2
  const plan = plot.shrink()
  const steep = Math.abs(lat) > 33
  for (const b of found) {
    const known = b.stated !== undefined && b.stated !== 5
    b.high = known ? Math.max(b.stated, 3) : guessHeight(b.area, b.seed, density)
    b.weight = b.high * Math.sqrt(b.area)
    b.cell = (b.x - area.left > area.size / 2 ? 1 : 0) + (b.y - area.top > area.size / 2 ? 2 : 0)
  }
  found.sort((a, b) => a.cell - b.cell || b.weight - a.weight)

  const mesh = new Mesh(BUILDING_WORDS)
  const make = new Builder(mesh)
  const chunks = []
  const beacons = []
  const peaks = new Float32Array(64) // tallest roof in each eighth of the tile
  let chunk = null
  for (const b of found) {
    if (chunk?.cell !== b.cell) {
      chunk = { cell: b.cell, start: mesh.used, count: 0, major: 0, box: [Infinity, Infinity, -Infinity, -Infinity], top: 0 }
      chunks.push(chunk)
    }
    const { outer, holes, high, seed } = b
    const pick = (list) => rgb(list[Math.floor(spin(seed, 3) * list.length)])
    const low = b.low > 1 ? b.low : FOOT
    const house = steep && outer.length === 4 && !holes.length && high < 13 && b.area < 420 && b.low < 1
    const style = high > 62 && spin(seed, 9) < (high > 200 ? 0.8 : 0.58) ? STYLE.tower : b.area > 2400 && high < 16 ? STYLE.shed : house ? STYLE.cottage : STYLE.masonry
    const wall = b.colour ?? pick(style === STYLE.tower ? TOWERS : style === STYLE.shed ? SHEDS : house ? COTTAGES : WALLS)
    make.walls(outer, low, high, style === STYLE.cottage ? STYLE.masonry : style, wall, seed)
    for (const h of holes) make.walls(h, low, high, style, wall, seed)
    if (house) {
      const tile = [[142, 74, 52], [120, 66, 50], [96, 84, 78], [84, 78, 76], [150, 92, 66]][Math.floor(spin(seed, 5) * 5)]
      make.gable(outer, high, { wall, roof: tile }, seed)
    } else {
      make.flat([outer, ...holes], high, style, wall, seed)
      const far = Math.hypot(b.x, b.y)
      if (detail && far < 1300 && b.area > 130 && high > 8 && b.area < 9000) {
        const e = outer[1], s = outer[0], l = Math.hypot(e.x - s.x, e.y - s.y) || 1
        const ax = (e.x - s.x) / l, az = (e.y - s.y) / l
        const reach = Math.sqrt(b.area) * 0.22
        const things = 1 + Math.floor(spin(seed, 6) * (b.area > 500 ? 3 : 1.6))
        for (let i = 0; i < things; i++) {
          const w = 2.4 + spin(seed, 10 + i) * 4, d = 2.4 + spin(seed, 20 + i) * 3.4, t = 1.8 + spin(seed, 30 + i) * 2.2
          const px = b.x + (spin(seed, 40 + i) - 0.5) * reach * 2, pz = b.y + (spin(seed, 50 + i) - 0.5) * reach * 2
          make.box(px, pz, w, d, ax, az, high - 0.2, high + t, [150 + spin(seed, 60 + i) * 70, 148 + spin(seed, 60 + i) * 68, 142 + spin(seed, 60 + i) * 66], seed)
        }
      }
    }
    if (high > 75) {
      const mast = high > 290 || (high > 150 && spin(seed, 12) < 0.12) ? high * 0.09 : 0
      if (mast) make.box(b.x, b.y, 2.2, 2.2, 1, 0, high, high + mast, [170, 174, 178], seed)
      if (mast || spin(seed, 13) < 0.5) beacons.push(b.x, high + mast + 3, b.y, seed)
    }
    chunk.count = mesh.used - chunk.start
    if (b.weight > 170) chunk.major = chunk.count
    chunk.top = Math.max(chunk.top, high * 1.1)
    const box = chunk.box
    for (const q of outer) { box[0] = Math.min(box[0], q.x); box[1] = Math.min(box[1], q.y); box[2] = Math.max(box[2], q.x); box[3] = Math.max(box[3], q.y) }
    const cell = Math.min(7, Math.floor(((b.y - area.top) / area.size) * 8)) * 8 + Math.min(7, Math.floor(((b.x - area.left) / area.size) * 8))
    peaks[cell] = Math.max(peaks[cell], high)
  }

  // ---- flat shapes: water, green, sand, paved
  const shape = (m, poly, kind) => {
    const flat = [], holes = []
    for (const r of [poly.outer, ...poly.holes]) {
      if (flat.length) holes.push(flat.length / 2)
      for (const q of r) flat.push(q.x, q.y)
    }
    const v = m.next(flat.length / 2)
    for (let i = 0; i < flat.length / 2; i++) { const w = (v + i) * 3; m.f[w] = flat[i * 2]; m.f[w + 1] = flat[i * 2 + 1]; m.f[w + 2] = kind }
    const t = earcut(flat, holes)
    for (let i = 0; i < t.length; i += 3) m.tri(v + t[i], v + t[i + 1], v + t[i + 2])
  }
  const water = new Mesh(3), land = new Mesh(3), pave = new Mesh(3)
  const parks = new Plot(area.size, 512)
  const trees = []
  const plant = (x, y, seed, size) => {
    if (trees.length < 4 * 11000 && inside(x, y) && !plot.taken(x - area.left, y - area.top)) trees.push(x, y, size * (0.75 + spin(seed, 1) * 0.6), seed)
  }
  each('water', (f, p) => {
    for (const poly of toPolygons(metres(f))) {
      shape(water, poly, p.class === 'swimming_pool' ? 1 : 0)
      if (poly.area > 60) plot.fill(poly.outer, area.left, area.top)
    }
  })
  const green = (f, p) => {
    const kind = LAND[p.class] ?? LAND[p.subclass]
    if (kind === undefined || f.type !== 3) return
    for (const poly of toPolygons(metres(f))) {
      shape(land, poly, kind)
      parks.fill(poly.outer, area.left, area.top)
      if (kind > 1 || !detail) continue
      const every = kind === 1 ? 130 : 520
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const q of poly.outer) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y) }
      const tries = Math.min(((x1 - x0) * (y1 - y0)) / every, 9000)
      const s0 = hash(x0, y0)
      const w = Math.max(x1 - x0, y1 - y0, 1), cells = Math.min(256, Math.ceil(w / 4) + 1)
      const cover = new Plot(w, cells), gaps = new Plot(w, cells)
      cover.fill(poly.outer, x0, y0)
      for (const h of poly.holes) gaps.fill(h, x0, y0)
      for (let i = 0; i < tries; i++) {
        const x = x0 + spin(s0, i * 2 + 1) * (x1 - x0), y = y0 + spin(s0, i * 2 + 2) * (y1 - y0)
        if (cover.taken(x - x0, y - y0) && !gaps.taken(x - x0, y - y0)) plant(x, y, spin(s0, i + 0.5), kind === 1 ? 12 : 9)
      }
    }
  }
  // Keep trees off the carriageway.
  const reserve = (a, b, half) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const nx = len ? (-(b.y - a.y) / len) * half : 0, ny = len ? ((b.x - a.x) / len) * half : 0
    plot.fill([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }], area.left, area.top)
  }
  each('transportation', (f, p) => {
    const road = ROADS[p.class]
    if (!detail || f.type !== 2 || !road || road[0] > 5 || p.brunnel) return
    for (const line of metres(f)) for (let i = 1; i < line.length; i++) reserve(line[i - 1], line[i], road[1] + 0.8)
  })
  each('landcover', green)
  each('landuse', green)
  each('park', (f) => green({ type: f.type, loadGeometry: () => f.loadGeometry() }, { class: 'park' }))

  const salt = hash(area.left, area.top)
  // Maps are patchy. Where a dense district has a hole in it, plain blocks fill in.
  if (density > 0.1) {
    chunk = null
    const lots = []
    for (let i = 0; i < 2600 && lots.length < 1100; i++) {
      const x = 20 + spin(salt, i * 2 + 0.11) * (area.size - 40), y = 20 + spin(salt, i * 2 + 0.61) * (area.size - 40)
      const seed = hash(x + area.left, y + area.top), w = 9 + spin(seed, 1) * 9, d = 9 + spin(seed, 2) * 9, reach = Math.max(w, d) * 0.62
      if ([[0, 0], [1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => plot.taken(x + a * reach, y + b * reach) || parks.taken(x + a * reach, y + b * reach))) continue
      const near = [[2.2, 0], [-2.2, 0], [0, 2.2], [0, -2.2]].filter(([a, b]) => plot.taken(x + a * reach, y + b * reach)).length
      if (!near) continue // open ground is probably meant to be open
      const t = Math.floor(spin(Math.floor(x / 160) * 0.13 + Math.floor(y / 160) * 0.07, 6) * 6) * 0.26
      plot.fill([[-w, -d], [w, -d], [w, d], [-w, d]].map(([u, v]) => ({ x: x + area.left + (u * Math.cos(t) - v * Math.sin(t)) / 2, y: y + area.top + (u * Math.sin(t) + v * Math.cos(t)) / 2 })), area.left, area.top)
      lots.push([x + area.left, y + area.top, w, d, t, seed])
    }
    if (lots.length) {
      chunk = { cell: 8, start: mesh.used, count: 0, major: 0, box: [area.left, area.top, area.left + area.size, area.top + area.size], top: 24 }
      for (const [x, y, w, d, t, seed] of lots) make.box(x, y, w, d, Math.cos(t), Math.sin(t), FOOT, guessHeight(w * d * 1.6, seed, density), rgb(WALLS[Math.floor(spin(seed, 3) * WALLS.length)]), seed, STYLE.masonry)
      chunk.count = mesh.used - chunk.start
      chunks.push(chunk)
    }
  }
  // Gardens, courtyards and verges: trees wherever people left room for one.
  if (detail && density > 0.02) {
    for (let i = 0; i < 5200; i++) {
      const x = area.left + spin(salt, i * 2 + 1) * area.size, y = area.top + spin(salt, i * 2 + 2) * area.size
      plant(x, y, spin(salt, i + 0.25), 6.5 + spin(salt, i + 0.75) * 4)
    }
  }

  // ---- roads
  const roads = new Mesh(6)
  const decks = []
  const lines = []
  each('transportation', (f, p) => {
    if (p.brunnel === 'tunnel') return
    if (f.type === 3) { // bridge decks and piers drawn as areas
      for (const poly of toPolygons(metres(f))) shape(pave, poly, 7)
      return
    }
    const road = ROADS[p.class]
    if (f.type !== 2 || !road || (road[0] >= 7 && !detail)) return
    for (const line of metres(f)) lines.push({ line, road, bridge: p.brunnel === 'bridge', ramp: p.ramp ? 0.55 : 1 })
  })
  lines.sort((a, b) => b.road[0] - a.road[0])
  for (const { line, road, bridge, ramp } of lines) {
    const p = line.filter((q, i) => !i || Math.hypot(q.x - line[i - 1].x, q.y - line[i - 1].y) > 0.6)
    if (p.length < 2) continue
    const half = road[1] * ramp
    const seed = hash(p[0].x, p[0].y)
    let total = 0
    for (let i = 1; i < p.length; i++) total += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y)
    const lift = bridge && road[0] < 7 ? Math.min(9, total * 0.05) : 0
    // Long straight decks need points in between to arch over the water.
    const pts = []
    for (let i = 0; i < p.length; i++) {
      if (i && lift) {
        const n = Math.floor(Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y) / 24)
        for (let k = 1; k < n; k++) pts.push({ x: p[i - 1].x + ((p[i].x - p[i - 1].x) * k) / n, y: p[i - 1].y + ((p[i].y - p[i - 1].y) * k) / n })
      }
      pts.push(p[i])
    }
    let along = seed * 400
    const start = along
    const v = roads.next(pts.length * 2)
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(i - 1, 0)], b = pts[i], c = pts[Math.min(i + 1, pts.length - 1)]
      let ux = b.x - a.x, uy = b.y - a.y, wx = c.x - b.x, wy = c.y - b.y
      const lu = Math.hypot(ux, uy) || 1, lw = Math.hypot(wx, wy) || 1
      if (i === 0) { ux = wx / lw; uy = wy / lw } else { ux /= lu; uy /= lu }
      if (i === pts.length - 1) { wx = ux; wy = uy } else { wx /= lw; wy /= lw }
      let tx = ux + wx, ty = uy + wy
      const lt = Math.hypot(tx, ty) || 1
      tx /= lt; ty /= lt
      const miter = Math.min(1 / Math.max(tx * ux + ty * uy, 0.35), 1.8)
      if (i) along += Math.hypot(b.x - pts[i - 1].x, b.y - pts[i - 1].y)
      const t = along - start, edge = Math.min(45, total / 3) || 1
      const rise = lift ? lift * Math.min(1, t / edge, (total - t) / edge) : 0
      const y = rise > 0 ? rise * rise * (3 * lift - 2 * rise) / (lift * lift) : 0
      for (const s of [0, 1]) {
        const k = v + i * 2 + s, w = k * 6, n = (s ? 1 : -1) * half * miter
        roads.f[w] = b.x - ty * n; roads.f[w + 1] = y; roads.f[w + 2] = b.y + tx * n
        roads.f[w + 3] = along; roads.f[w + 4] = s ? 1 : -1
        roads.u8[w * 4 + 20] = road[0]; roads.u8[w * 4 + 21] = half * 8; roads.u8[w * 4 + 22] = seed * 255; roads.u8[w * 4 + 23] = road[2]
      }
      if (i) { const q = v + i * 2; roads.tri(q - 2, q - 1, q); roads.tri(q - 1, q + 1, q) }
      if (lift && i) decks.push([pts[i - 1], b, half, Math.max(y - 1.6, 0.1), y])
      if (detail && !lift && road[0] >= 2 && road[0] <= 4 && i) {
        const n = Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 24)
        for (let j = 1; j <= n; j++) {
          const s = spin(seed, i * 31 + j)
          if (s > 0.55) continue
          const f = j / (n + 1), o = (s > 0.27 ? 1 : -1) * (half + 2.6)
          plant(a.x + (b.x - a.x) * f - uy * o, a.y + (b.y - a.y) * f + ux * o, s, 7.5)
        }
      }
    }
  }

  // Bridges get sides and piers, so they read as structures over the water.
  const first = mesh.used
  for (const [a, b, half, low, high] of decks) {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const ax = (b.x - a.x) / len, az = (b.y - a.y) / len, mx = (a.x + b.x) / 2, mz = (a.y + b.y) / 2
    for (const s of [-1, 1]) make.box(mx - az * half * s, mz + ax * half * s, len + 0.4, 0.7, ax, az, low, high + 1.1, [176, 172, 164], 0.5)
    if (high > 4 && len > 12) make.box(mx, mz, 2.2, half * 1.5, ax, az, FOOT, high - 0.6, [150, 146, 140], 0.5)
  }
  if (mesh.used > first) chunks.push({ cell: 9, start: first, count: mesh.used - first, major: mesh.used - first, box: [area.left, area.top, area.left + area.size, area.top + area.size], top: 14 })

  return {
    buildings: { ...mesh.finish(), chunks }, water: water.finish(), land: land.finish(), pave: pave.finish(), roads: roads.finish(),
    trees: new Float32Array(trees).buffer, beacons: new Float32Array(beacons).buffer, peaks: peaks.buffer, plan: plan.buffer,
    stats: { buildings: found.length, density, tallest: found.reduce((m, b) => Math.max(m, b.high), 0) },
  }
}

/** Low blocks that carry the city on past the detailed map, only where it is built up. */
export function buildSuburbs({ mask, heights, where, near, flat, lat, lon, amount }) {
  const WALLS = paintFor(lat, lon)
  const mesh = new Mesh(BUILDING_WORDS), make = new Builder(mesh)
  const [left, top, size] = where
  const r0 = 1700, r1 = Math.min(9500, size / 2.4)
  const ground = (x, y) => {
    const u = Math.min(Math.max(((x - left) / size) * 768, 0), 766), v = Math.min(Math.max(((y - top) / size) * 768, 0), 766)
    const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, at = j * 768 + i
    const h = (heights[at] * (1 - f) + heights[at + 1] * f) * (1 - g) + (heights[at + 768] * (1 - f) + heights[at + 769] * f) * g
    const t = Math.min(Math.max((Math.hypot(x, y) - flat[0]) / (flat[1] - flat[0]), 0), 1)
    return h * t * t * (3 - 2 * t) - (x * x + y * y) / 12742000
  }
  const steep = Math.abs(lat) > 33
  const lots = []
  for (let i = 0; i < amount * 3 && lots.length < amount; i++) {
    const s = spin(0.31, i + 1), a = spin(0.77, i + 1) * Math.PI * 2, r = r0 + (r1 - r0) * s ** 1.25
    const x = Math.cos(a) * r, y = Math.sin(a) * r
    if (x > near[0] - 8 && y > near[1] - 8 && x < near[0] + near[2] + 8 && y < near[1] + near[3] + 8) continue
    const m = (Math.floor(((y - top) / size) * 512) * 512 + Math.floor(((x - left) / size) * 512)) * 4
    if (mask[m] > 60 || mask[m + 2] < 70 || mask[m + 1] > 150) continue
    lots.push([x, y, Math.min(7, Math.floor(((Math.atan2(y, x) + Math.PI) / (Math.PI * 2)) * 8))])
  }
  // Grouped by direction, so whatever is behind the camera can be skipped.
  lots.sort((a, b) => a[2] - b[2])
  const chunks = []
  for (const [x, y, sector] of lots) {
    if (chunks.at(-1)?.cell !== sector) chunks.push({ cell: sector, start: mesh.used, count: 0, major: 0, box: [Infinity, Infinity, -Infinity, -Infinity], top: 2600 })
    const chunk = chunks.at(-1)
    const seed = hash(x, y), g = ground(x, y)
    const w = 9 + spin(seed, 1) * 17, d = 9 + spin(seed, 2) * 15
    const h = 5 + spin(seed, 3) * 9 + (spin(seed, 4) > 0.965 ? 24 + spin(seed, 5) * 40 : 0)
    const t = Math.floor(spin(Math.floor(x / 420) * 0.13 + Math.floor(y / 420) * 0.07, 6) * 6) * 0.26
    const wall = rgb(WALLS[Math.floor(spin(seed, 7) * WALLS.length)])
    if (steep && h < 11) {
      const q = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u, v]) => ({ x: x + (u * Math.cos(t) - v * Math.sin(t)) / 2, y: y + (u * Math.sin(t) + v * Math.cos(t)) / 2 }))
      make.walls(q, g + FOOT, g + h * 0.7, STYLE.masonry, wall, seed)
      make.gable(q, g + h * 0.7, { wall, roof: [118 + spin(seed, 8) * 40, 78, 62] }, seed)
    } else make.box(x, y, w, d, Math.cos(t), Math.sin(t), g + FOOT, g + h, wall, seed, STYLE.masonry)
    chunk.count = chunk.major = mesh.used - chunk.start
    const box = chunk.box
    box[0] = Math.min(box[0], x - 20); box[1] = Math.min(box[1], y - 20); box[2] = Math.max(box[2], x + 20); box[3] = Math.max(box[3], y + 20)
  }
  return { ...mesh.finish(), chunks }
}

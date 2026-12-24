import { AURORA_GRID, GRID } from '../lib/planet.js'
import { dropMesh, mesh, texture } from './gl.js'
import { globeVector } from './geo.js'
import { clamp, lerp, RAD } from './math.js'

const CLOUDS = 'https://clouds.matteason.co.uk/images'

/** A smooth look-up into the coarse world grid. */
export function sampler(values) {
  const { west, lonStep, cols, south, latStep, rows } = GRID
  const at = (i, j) => values[clamp(j, 0, rows - 1) * cols + (((i % cols) + cols) % cols)]
  return (lat, lon) => {
    const x = (lon - west) / lonStep, y = clamp((lat - south) / latStep, 0, rows - 1.001)
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j
    const s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v)
    return lerp(lerp(at(i, j), at(i + 1, j), s), lerp(at(i, j + 1), at(i + 1, j + 1), s), t)
  }
}

/** Follows the air from many starting points, and makes a ribbon of each path. */
export function buildStreams(grid, amount) {
  const rad = grid.from.map((d) => d * RAD)
  // Wind is named for where it comes from; it goes the other way.
  const east = sampler(grid.speed.map((s, i) => -Math.sin(rad[i]) * s)), north = sampler(grid.speed.map((s, i) => -Math.cos(rad[i]) * s))
  const STEPS = 46, WORDS = 10
  const v = new Float32Array(amount * STEPS * 2 * WORDS), index = new Uint32Array(amount * (STEPS - 1) * 6)
  let n = 0, k = 0, seed = 7
  const random = () => ((seed = (Math.imul(seed, 48271) >>> 0) % 2147483647) / 2147483647)
  for (let line = 0, tries = 0; line < amount && tries < amount * 8; tries++) {
    let lat = Math.asin(random() * 1.94 - 0.97) / RAD, lon = random() * 360 - 180
    const start = Math.hypot(east(lat, lon), north(lat, lon))
    if (random() > 0.18 + start / 170) continue
    const phase = random(), path = []
    for (let i = 0; i < STEPS; i++) {
      const e = east(lat, lon), u = north(lat, lon), speed = Math.hypot(e, u) || 1
      path.push([globeVector(lat, lon), clamp(speed / 260)])
      const step = 0.45 + clamp(speed / 260) * 1.05
      lat = clamp(lat + (u / speed) * step, -86, 86)
      lon += ((e / speed) * step) / Math.max(Math.cos(lat * RAD), 0.15)
      if (lon > 180) lon -= 360
      if (lon < -180) lon += 360
    }
    const first = n / WORDS
    path.forEach(([p, speed], i) => {
      const a = path[Math.max(i - 1, 0)][0], b = path[Math.min(i + 1, STEPS - 1)][0]
      const d = b.map((x, j) => x - a[j]), l = Math.hypot(...d) || 1
      for (const side of [-1, 1]) { v.set([...p, d[0] / l, d[1] / l, d[2] / l, i / (STEPS - 1), side, speed, phase], n); n += WORDS }
      if (i) { const q = first + i * 2; index.set([q - 2, q - 1, q, q - 1, q + 1, q], k); k += 6 }
    })
    line++
  }
  return { vertices: v.subarray(0, n), indices: index.subarray(0, k) }
}

/** Everything the planet needs on the graphics card, loaded once and kept. */
export class Globe {
  constructor(gl, { small = false } = {}) {
    this.gl = gl
    this.small = small
    this.lat = 20; this.lon = 78; this.dist = 3.5
    this.shown = 0; this.live = 0; this.stream = 0
    this.storms = new Float32Array(64)
    this.black = this.one([0, 0, 0, 255])
    this.sharp = gl.getExtension('EXT_texture_filter_anisotropic')
    this.t = { uDay: this.black, uLights: this.black, uLand: this.black, uSkyCover: this.black, uAurora: this.black }
  }

  one(rgba) {
    const { gl } = this
    const t = texture(gl, 1, 1, gl.RGBA8)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba))
    return t
  }

  async picture(name, url, format = this.gl.RGBA8) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url} answered ${res.status}`)
    const image = await createImageBitmap(await res.blob())
    if (this.gone) return
    const { gl } = this
    const t = texture(gl, image.width, image.height, format, { levels: Math.floor(Math.log2(image.width)) + 1, min: gl.LINEAR_MIPMAP_LINEAR })
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    if (this.sharp) gl.texParameterf(gl.TEXTURE_2D, this.sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, format === gl.R8 ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    image.close()
    if (this.t[name] !== this.black) gl.deleteTexture(this.t[name])
    this.t[name] = t
  }

  load() {
    return (this.loading ??= (async () => {
      const { gl, small } = this
      await Promise.all([this.picture('uDay', '/earth/day-small.webp'), this.picture('uLights', '/earth/night-small.webp'), this.picture('uLand', '/earth/land.webp')])
      this.ready = true
      const more = [this.picture('uSkyCover', `${CLOUDS}/${small ? '2048x1024' : '4096x2048'}/clouds.jpg`, gl.R8).then(() => { this.liveReady = true })]
      if (!small) more.push(this.picture('uDay', '/earth/day.webp'), this.picture('uLights', '/earth/night.webp'))
      await Promise.allSettled(more)
    })())
  }

  setPlanet({ grid, aurora }) {
    const { gl } = this
    if (this.gone) return
    if (grid) {
      dropMesh(gl, this.lines?.mesh)
      const s = buildStreams(grid, this.small ? 650 : 1500)
      this.lines = { count: s.indices.length, mesh: mesh(gl, s.vertices, s.indices, 40, [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.FLOAT, false, 12], [2, 4, gl.FLOAT, false, 24]]) }
      this.storms.fill(0)
      let n = 0
      grid.code.forEach((c, i) => {
        if (c < 95 || n >= 16) return
        this.storms.set([...globeVector(GRID.south + Math.floor(i / GRID.cols) * GRID.latStep, GRID.west + (i % GRID.cols) * GRID.lonStep), 0.1 + (n % 9) * 0.1], n++ * 4)
      })
      this.stormCount = n
    }
    if (aurora) {
      const { cols, rows } = AURORA_GRID
      const bytes = new Uint8Array(cols * rows * 2)
      aurora.north.forEach((v, i) => { bytes[i] = v * 2.55 })
      aurora.south.forEach((v, i) => { bytes[cols * rows + i] = v * 2.55 })
      const t = texture(gl, cols, rows * 2, gl.R8)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows * 2, gl.RED, gl.UNSIGNED_BYTE, bytes)
      if (this.t.uAurora !== this.black) gl.deleteTexture(this.t.uAurora)
      this.t.uAurora = t
      this.hasAurora = 1
    }
  }

  /** More thunderstorms from the places we watch closely. */
  addStorm(lat, lon) {
    const n = this.stormCount ?? 0
    if (n < 16) { this.storms.set([...globeVector(lat, lon), 0.15 + (n % 9) * 0.09], n * 4); this.stormCount = n + 1 }
  }

  dispose() {
    this.gone = true
    const { gl } = this
    for (const t of new Set([...Object.values(this.t), this.black])) gl.deleteTexture(t)
    dropMesh(gl, this.lines?.mesh)
  }
}

import { boxVisible } from './math.js'
import { dropMesh, mesh, texture } from './gl.js'
import { tilesAround } from './geo.js'
import { PLAN } from './citymesh.js'

const PLANET = 'https://tiles.openfreemap.org/planet'
let address = null
/** The map is republished weekly, so its address has to be asked for. */
const mapAddress = () => (address ??= fetch(PLANET).then((r) => r.json()).then((j) => j.tiles[0]).catch((e) => { address = null; throw e }))

/** Loads real map data around a place and keeps it on the graphics card. */
export class City {
  constructor(gl, { helpers = 3 } = {}) {
    this.gl = gl
    this.id = 0
    this.tiles = []
    this.far = null
    this.pending = 0
    this.clock = 0
    this.changed = 0
    this.workers = Array.from({ length: helpers }, () => {
      const w = new Worker(new URL('./city.worker.js', import.meta.url), { type: 'module' })
      w.onmessage = ({ data }) => this.receive(data)
      return w
    })
    this.blank = this.solidTexture([0, 0, 90, 255])
    this.level = this.floatTexture(new Float32Array(1), 1)
    this.quad = this.corners([[-1, 0], [1, 0], [-1, 1], [1, 1]])
    this.ground = this.groundMesh()
    this.clear()
  }

  clear() {
    const { gl } = this
    for (const t of this.tiles) for (const k of ['buildings', 'water', 'land', 'pave', 'roads', 'trees', 'beacons']) dropMesh(gl, t[k]?.mesh)
    if (this.far) { gl.deleteTexture(this.far.mask); gl.deleteTexture(this.far.heights); dropMesh(gl, this.far.suburbs.mesh) }
    if (this.plan) gl.deleteTexture(this.plan)
    this.tiles = []
    this.far = null
    this.plan = null
    this.near = [-2000, -2000, 4000, 4000]
    this.flat = [4000, 8000]
    this.where = [-20000, -20000, 40000]
    this.peaks = []
    this.base = 0
    this.failed = false
    this.changed++
  }

  async load(place, { radius, detail }) {
    const id = ++this.id
    this.clear()
    this.began = this.clock
    const { lat, lon } = place
    const tiles = tilesAround(lat, lon, 14, radius)
    if (!tiles.length) return
    const left = Math.min(...tiles.map((t) => t.left)), top = Math.min(...tiles.map((t) => t.top)), size = tiles[0].size
    const cols = Math.round((Math.max(...tiles.map((t) => t.left)) - left) / size) + 1
    const rows = Math.round((Math.max(...tiles.map((t) => t.top)) - top) / size) + 1
    this.near = [left, top, cols * size, rows * size]
    const corner = Math.max(...tiles.map((t) => Math.hypot(Math.max(Math.abs(t.left), Math.abs(t.left + size)), Math.max(Math.abs(t.top), Math.abs(t.top + size)))))
    this.flat = [Math.min(Math.max(corner, 2600), 5200), Math.min(Math.max(corner, 2600), 5200) * 1.8]
    this.plan = texture(this.gl, cols * PLAN, rows * PLAN, this.gl.R8, { levels: 6, min: this.gl.LINEAR_MIPMAP_LINEAR })
    this.pending = tiles.length + 1
    this.expected = tiles.length
    let url
    try { url = await mapAddress() } catch { if (id === this.id) { this.failed = true; this.pending = 0 } return }
    if (id !== this.id) return
    const ask = (i, job) => this.workers[i % this.workers.length].postMessage({ id, url, lat, lon, detail, ...job })
    this.workers.forEach((w) => w.postMessage({ id, kind: 'stop' }))
    tiles.forEach((tile, i) => ask(i, { kind: 'near', tile: { ...tile, col: Math.round((tile.left - left) / size), row: Math.round((tile.top - top) / size) } }))
    ask(tiles.length, { kind: 'far', near: this.near, flat: this.flat })
  }

  receive(data) {
    if (data.id !== this.id || this.gone) return
    const { gl } = this
    this.pending--
    if (data.kind === 'failed') { if (data.what === 'near' && !this.tiles.length && !this.pending) this.failed = true; return }
    const buildings = (m) => ({
      count: m.count, chunks: m.chunks,
      mesh: mesh(gl, m.vertices, new Uint32Array(m.indices), 28, [[0, 3, gl.FLOAT, false, 0], [1, 4, gl.BYTE, true, 12], [2, 2, gl.FLOAT, false, 16], [3, 4, gl.UNSIGNED_BYTE, true, 24]]),
    })
    if (data.kind === 'far') {
      this.where = data.where
      this.base = data.base
      const mask = texture(gl, data.mask.width, data.mask.height, gl.RGBA8, { levels: 8, min: gl.LINEAR_MIPMAP_LINEAR })
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, data.mask)
      gl.generateMipmap(gl.TEXTURE_2D)
      data.mask.close()
      this.far = { mask, heights: this.floatTexture(data.heights, 768), suburbs: buildings(data.suburbs), born: this.clock }
    } else {
      const flat = (m) => m.count && { count: m.count, mesh: mesh(gl, m.vertices, new Uint32Array(m.indices), 12, [[0, 3, gl.FLOAT, false, 0]]) }
      gl.bindTexture(gl.TEXTURE_2D, this.plan)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, data.tile.col * PLAN, data.tile.row * PLAN, PLAN, PLAN, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(data.plan))
      gl.generateMipmap(gl.TEXTURE_2D)
      const { left, top, size } = data.tile
      const peaks = new Float32Array(data.peaks)
      peaks.forEach((h, i) => h && this.peaks.push([left + ((i % 8) + 0.5) * size / 8, top + (Math.floor(i / 8) + 0.5) * size / 8, h]))
      this.tiles.push({
        born: this.clock, tile: data.tile, stats: data.stats,
        buildings: buildings(data.buildings), water: flat(data.water), land: flat(data.land), pave: flat(data.pave),
        roads: data.roads.count && { count: data.roads.count, mesh: mesh(gl, data.roads.vertices, new Uint32Array(data.roads.indices), 24, [[0, 3, gl.FLOAT, false, 0], [1, 2, gl.FLOAT, false, 12], [2, 4, gl.UNSIGNED_BYTE, false, 20]]) },
        trees: data.trees.byteLength && { count: data.trees.byteLength / 16, mesh: this.instances(data.trees) },
        beacons: data.beacons.byteLength && { count: data.beacons.byteLength / 16, mesh: mesh(gl, data.beacons, null, 16, [[0, 4, gl.FLOAT, false, 0]]) },
      })
    }
    this.changed++
    this.onChange?.()
  }

  /** Lets the city rise out of the ground again, for an arrival. */
  replay() {
    for (const t of this.tiles) t.born = this.clock + 0.55
    if (this.far) this.far.born = this.clock
    this.changed++
  }

  /** The height most roofs stay under, within a distance of the centre. */
  skyline(radius, share = 0.93) {
    const h = this.peaks.filter(([x, y]) => Math.hypot(x, y) < radius).map((p) => p[2]).sort((a, b) => a - b)
    return h.length ? h[Math.floor((h.length - 1) * share)] : 12
  }
  /** The tallest thing near a point, so the camera never sits inside a building. */
  roofNear(x, z, radius = 260) {
    let top = 0
    for (const p of this.peaks) if (Math.hypot(p[0] - x, p[1] - z) < radius) top = Math.max(top, p[2])
    return top
  }
  get density() { return this.tiles.length ? this.tiles.reduce((s, t) => s + t.stats.density, 0) / this.tiles.length : 0.15 }
  get hasWater() { return this.tiles.some((t) => t.water) }

  // ---- drawing. Each takes a callback to set the age of a tile, for the rise.

  drawBuildings(planes, eye, { major = false, reach = Infinity, suburbs = true, age }) {
    const { gl } = this
    let drawn = 0
    // Nearest first, so whatever they hide is never shaded.
    const order = this.tiles.map((t) => [t, Math.hypot(t.tile.left + t.tile.size / 2 - eye[0], t.tile.top + t.tile.size / 2 - eye[2])]).sort((a, b) => a[1] - b[1])
    for (const [t] of order) {
      const list = t.buildings.chunks.filter((c) => {
        const [x0, z0, x1, z1] = c.box
        if (reach < Infinity && Math.hypot(Math.max(x0 - eye[0], 0, eye[0] - x1), Math.max(z0 - eye[2], 0, eye[2] - z1)) > reach) return false
        return !planes || boxVisible(planes, x0, -14, z0, x1, c.top + 30, z1)
      })
      if (!list.length) continue
      const away = (c) => Math.hypot((c.box[0] + c.box[2]) / 2 - eye[0], (c.box[1] + c.box[3]) / 2 - eye[2])
      list.sort((a, b) => away(a) - away(b))
      age(t.born)
      gl.bindVertexArray(t.buildings.mesh.vao)
      for (const c of list) {
        const far = away(c) > 2600
        const n = major || far ? c.major : c.count
        if (n) gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, c.start * 4)
        drawn += n / 3
      }
    }
    if (suburbs && this.far?.suburbs.count) {
      age(this.far.born)
      gl.bindVertexArray(this.far.suburbs.mesh.vao)
      for (const c of this.far.suburbs.chunks) {
        if (planes && !boxVisible(planes, c.box[0], -600, c.box[1], c.box[2], c.top, c.box[3])) continue
        gl.drawElements(gl.TRIANGLES, c.count, gl.UNSIGNED_INT, c.start * 4)
        drawn += c.count / 3
      }
    }
    return drawn
  }

  drawFlat(kind) {
    const { gl } = this
    for (const t of this.tiles) if (t[kind]) { gl.bindVertexArray(t[kind].mesh.vao); gl.drawElements(gl.TRIANGLES, t[kind].count, gl.UNSIGNED_INT, 0) }
  }
  drawTrees(age, share = 1) {
    const { gl } = this
    for (const t of this.tiles) if (t.trees) { age(t.born); gl.bindVertexArray(t.trees.mesh.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.floor(t.trees.count * share)) }
  }
  drawBeacons() {
    const { gl } = this
    for (const t of this.tiles) if (t.beacons) { gl.bindVertexArray(t.beacons.mesh.vao); gl.drawArrays(gl.POINTS, 0, t.beacons.count) }
  }
  drawGround() {
    this.gl.bindVertexArray(this.ground.vao)
    this.gl.drawElements(this.gl.TRIANGLES, this.ground.count, this.gl.UNSIGNED_INT, 0)
  }

  // ---- odds and ends

  corners(list) {
    const { gl } = this
    const b = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list.flat()), gl.STATIC_DRAW)
    return b
  }
  instances(data) {
    const { gl } = this
    const m = mesh(gl, data, null, 16, [[1, 4, gl.FLOAT, false, 0, true]])
    gl.bindVertexArray(m.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0)
    gl.bindVertexArray(null)
    return m
  }
  solidTexture(rgba) {
    const { gl } = this
    const t = texture(gl, 1, 1, gl.RGBA8)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba))
    return t
  }
  floatTexture(data, n) {
    const { gl } = this
    const t = texture(gl, n, n, gl.R16F)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RED, gl.FLOAT, data)
    return t
  }
  /** Rings of ground, fine where hills begin and coarse at the horizon. */
  groundMesh() {
    const { gl } = this
    const radii = [0, 500, 1200, 2200]
    for (let r = 2600; r < 52000; r *= 1.034) radii.push(r)
    const around = 288, v = [], t = []
    for (const r of radii) for (let i = 0; i < around; i++) v.push(r, (i / around) * Math.PI * 2)
    for (let j = 0; j + 1 < radii.length; j++) for (let i = 0; i < around; i++) {
      const a = j * around + i, b = j * around + ((i + 1) % around)
      t.push(a, b, a + around, b, b + around, a + around)
    }
    return { ...mesh(gl, new Float32Array(v), new Uint32Array(t), 8, [[0, 2, gl.FLOAT, false, 0]]), count: t.length }
  }

  dispose() {
    this.gone = true
    this.workers.forEach((w) => w.terminate())
    this.clear()
    const { gl } = this
    gl.deleteTexture(this.blank)
    gl.deleteTexture(this.level)
    gl.deleteBuffer(this.quad)
    dropMesh(gl, this.ground)
  }
}

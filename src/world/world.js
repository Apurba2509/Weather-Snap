import { buildNoise, SIZE } from './noise.js'
import { heat, skyColours } from './palette.js'
import { bind, buildPrograms, drop, dropMesh, mesh, set, target } from './gl.js'
import { clamp, cross, dot, ease, frustum, invert, lerp, multiply, perspective, project, RAD, smooth, TAU, unit, unproject, viewMatrix, wrap } from './math.js'
import { buildDigits, Reading } from './numerals.js'
import { headingAt } from './scene.js'
import { City } from './city.js'
import { SCREEN } from './glsl.js'
import * as C from './shaders/city.js'
import * as S from './shaders/sky.js'
import * as N from './shaders/numerals.js'
import * as P from './shaders/post.js'
import * as G from './shaders/globe.js'
import { Globe } from './globe.js'
import { globeLatLon, globeVector } from './geo.js'
import { subsolarPoint } from '../lib/astro.js'

const SOURCES = {
  building: [C.BUILDING_V, C.BUILDING_F], buildingLite: [C.BUILDING_V, C.BUILDING_LITE_F], shadow: [C.SHADOW_V, C.SHADOW_F],
  ground: [C.GROUND_V, C.GROUND_F], water: [C.SHAPE_V, C.WATER_F], land: [C.SHAPE_V, C.LAND_F], road: [C.ROAD_V, C.ROAD_F],
  tree: [C.TREE_V, C.TREE_F], treeShadow: [C.TREE_V, C.TREE_SHADOW_F], beacon: [C.BEACON_V, C.BEACON_F],
  cloud: [SCREEN, S.CLOUD_F], sky: [SCREEN, S.SKY_F], bolt: [S.BOLT_V, S.BOLT_F],
  numeral: [N.NUMERAL_V, N.NUMERAL_F], numeralShadow: [N.NUMERAL_V, C.SHADOW_F],
  globe: [SCREEN, G.GLOBE_F], stream: [G.STREAM_V, G.STREAM_F], mark: [G.MARK_V, G.MARK_F],
  down: [SCREEN, P.DOWN_F], up: [SCREEN, P.UP_F], final: [SCREEN, P.FINAL_F],
}

// Speed is bought where it shows least: clouds and reflections first, and the
// picture's own sharpness only at the very end, and only a little.
const LEVELS = [
  { clouds: 940, steps: 32, scene: 1, samples: 4, mirror: 0.6 },
  { clouds: 760, steps: 28, scene: 1, samples: 4, mirror: 0.5 },
  { clouds: 600, steps: 24, scene: 1, samples: 4, mirror: 0.4 },
  { clouds: 480, steps: 21, scene: 1, samples: 2, mirror: 0.3 },
  { clouds: 400, steps: 18, scene: 0.86, samples: 2, mirror: 0.25 },
]
const SHADOWS = 2048
const TALL = 168 // height of the numerals in metres
const AHEAD = 75 // how far in front of the centre they hang

const EASED = ['cover', 'high', 'fog', 'sight', 'rain', 'snow', 'white', 'storm', 'wind', 'temp', 'hour', 'solar', 'lit', 'busy', 'sidereal', 'bare']
const START = {
  hour: 0, solar: 12, sidereal: 0, sun: [0, 0.6, 0.8], moon: [0, -1, 0], cover: 0.3, high: 0.2, fog: 0, sight: 24000, rain: 0, snow: 0,
  white: 0, storm: 0, wind: 8, windTo: [1, 0], temp: 15, lit: 0, busy: 0.6, leaf: [0.05, 0.1, 0.02], bare: 0,
}

const turnY = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]) }
const turnX = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]) }
const turnZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) }
const move = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1])
const grow = (k) => new Float32Array([k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1])

/** A jagged channel from cloud to target, with forks that fade out. */
function forge(from, to) {
  const out = []
  const path = (a, b, rough, times) => {
    let p = [a, b]
    for (let i = 0; i < times; i++) {
      const q = [p[0]]
      for (let k = 1; k < p.length; k++) {
        const len = Math.hypot(...p[k].map((v, j) => v - p[k - 1][j])) * rough
        q.push(p[k].map((v, j) => (v + p[k - 1][j]) / 2 + (Math.random() - 0.5) * len * (j === 1 ? 0.35 : 1)), p[k])
      }
      p = q
    }
    return p
  }
  const main = path(from, to, 0.42, 6)
  for (let i = 1; i < main.length; i++) out.push(...main[i - 1], ...main[i], 1)
  const drop3 = from[1] - to[1]
  for (let i = 0; i < 7; i++) {
    const k = 4 + Math.floor(Math.random() * main.length * 0.72), a = main[k]
    const len = drop3 * (0.12 + Math.random() * 0.26), turn = Math.random() * TAU
    const b = [a[0] + Math.cos(turn) * len * 0.8, Math.max(a[1] - len * 0.8, 20), a[2] + Math.sin(turn) * len * 0.8]
    const fork = path(a, b, 0.5, 4)
    for (let j = 1; j < fork.length; j++) out.push(...fork[j - 1], ...fork[j], 0.26 * (1 - j / fork.length))
  }
  return new Float32Array(out)
}

/** The clouds are carved from noise that takes a moment to make, so it is made off to the side. */
const noiseFromWorker = () => new Promise((resolve) => {
  const w = new Worker(new URL('./noise.worker.js', import.meta.url), { type: 'module' })
  w.onmessage = ({ data }) => { w.terminate(); resolve(data) }
  w.onerror = () => { w.terminate(); resolve(buildNoise()) }
})

export class World {
  static async create(canvas, options = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('WebGL2 is not available')
    gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float')
    const [programs, noise] = await Promise.all([buildPrograms(gl, SOURCES), noiseFromWorker()])
    return new World(gl, canvas, programs, { ...options, noise })
  }

  constructor(gl, canvas, programs, { calm = false, small = false, noise } = {}) {
    Object.assign(this, { gl, canvas, programs, calm, small })
    // Light brighter than white needs float buffers; use the smallest kind that works here.
    this.hdr = [gl.R11F_G11F_B10F, gl.RGBA16F].find((f) => { const t = target(gl, 4, 4, f); drop(gl, t); return t.ok })
    const alpha = target(gl, 4, 4, gl.RGBA16F)
    drop(gl, alpha)
    if (!this.hdr || !alpha.ok) throw new Error('This graphics chip cannot draw in high range')

    this.now = structuredClone(START)
    this.goal = structuredClone(START)
    this.level = small ? 2 : 1
    this.box = { x: 0.1, y: 0.12, w: 0.8, h: 0.36 }
    this.time = 0
    this.frame = 0
    this.slow = 0
    this.changed = 0
    this.before = null
    this.settled = false
    this.field = [0.12, 0.15, 0.06]
    this.side = 1
    this.lat = 0
    this.firs = 0

    // The camera: where the user has turned it, on top of where it wants to be.
    this.yaw = 0; this.pitch = 0; this.zoom = 1
    this.yawGoal = 0; this.pitchGoal = 0; this.zoomGoal = 1
    this.yawSpeed = 0
    this.pan = [0, 0]; this.panGoal = [0, 0]
    this.touch = [0, 1, 0, 0]; this.touchOn = 0; this.touchAt = [0.5, 0.2]
    this.eyeUp = 90
    this.hang = 185
    this.reach = 700
    this.face = null

    this.drift = [0.2, 0.4]
    this.wet = 0
    this.strikes = []
    this.flash = 0
    this.bolt = 0
    this.nextBolt = 2.5
    this.charge = 0
    this.shake = 0
    this.shock = null
    this.spin = { at: 0, goal: 0, speed: 0 }
    this.jump = { at: 0, speed: 0 }
    this.warp = 0

    // Where we are: down in a city, or in orbit. A trip moves between the two.
    this.mode = 'city'
    this.trip = null
    this.launch = 0
    this.lon = 0
    this.lights = 0 // aurora here tonight, 0 to 1
    this.lightsGoal = 0
    this.marks = []
    this.turnGoal = { lat: 20, lon: 60, dist: 3.4 }
    this.idle = 0

    gl.bindVertexArray((this.none = gl.createVertexArray()))
    this.noise = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_3D, this.noise)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG8, SIZE, SIZE, SIZE, 0, gl.RG, gl.UNSIGNED_BYTE, noise)
    gl.generateMipmap(gl.TEXTURE_3D)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    const digits = buildDigits()
    this.digits = Object.fromEntries(Object.entries(digits).map(([k, d]) => [k, { ...d, count: d.indices.length, mesh: mesh(gl, d.vertices, d.indices, 24, [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.FLOAT, false, 12]]) }]))
    this.reading = new Reading(digits)
    this.city = new City(gl, { helpers: small ? 2 : 3 })
    this.globe = new Globe(gl, { small })
    this.city.onChange = () => { this.shadowStale = true; this.firs = Math.max(this.firs, clamp((this.city.base - 700) / 900) * 0.85) }

    this.shadowMap = this.shadowTarget()
    this.boltMesh = this.boltBuffer()
    this.resize()
  }

  // ------------------------------------------------------------- what to show

  set(goal, instant = false) {
    if (this.trip?.place && !this.trip.landed) { this.trip.scene = goal; return }
    Object.assign(this.goal, goal)
    if (instant) { this.now = structuredClone(this.goal); this.shadowStale = true; this.fresh = true }
  }
  setText(text) {
    if (this.trip?.place && !this.trip.landed) { this.trip.text = text; return }
    this.reading.set(text, this.time)
  }
  setPlace(place, { left = false } = {}) {
    this.lat = place.lat
    this.lon = place.lon
    this.side = left ? -1 : 1
    // Firs in the far north and up in the mountains.
    this.firs = clamp((Math.abs(place.lat) - 48) / 14) * 0.75
    this.face = null
    this.city.load(place, { radius: this.small ? 1250 : 2100, detail: this.small ? 0 : 1 })
  }

  /** rect in fractions of the screen, y measured down from the top. */
  layout(box) { this.box = box }

  // ------------------------------------------------------------ taking part

  point(x, y, active) {
    this.touchAt = [x, y]
    this.touchOn = active ? 1 : 0
    this.panGoal = [(x - 0.5) * 2, (y - 0.5) * 2]
  }
  turn(dx, dy) {
    if (this.mode === 'globe') {
      const g = this.turnGoal, k = 62 * (g.dist - 0.85) * (this.canvas.width / this.canvas.height < 0.8 ? 0.62 : 1)
      g.lon -= (dx * k) / Math.max(Math.cos(g.lat * RAD), 0.3)
      g.lat = clamp(g.lat + dy * k * 0.7, -78, 78)
      this.yawSpeed = 0
      this.idle = 0
      return
    }
    this.yawGoal -= dx * 2.6
    this.pitchGoal = clamp(this.pitchGoal + dy * 1.7, -0.06, 1.25)
    this.yawSpeed = 0
  }
  release(speed) { this.yawSpeed = clamp(-speed * 2.6, -2.4, 2.4) }
  /** Out past the edge of the city is space; in past the clouds is a city. */
  zoomBy(k) {
    if (this.trip) return
    if (this.mode === 'globe') {
      const g = this.turnGoal
      g.dist = clamp(1 + (g.dist - 1) * k, 0.3, this.rest() * 1.5)
      this.idle = 0
      if (g.dist < 1.32) { g.dist = 1.34; this.onLand?.(...globeLatLon(unit(this.eye))) }
      return
    }
    this.zoomGoal = clamp(this.zoomGoal * k, 0.42, 4.6)
    if (this.zoomGoal >= 4.6 && k > 1) this.orbit()
  }
  /** How far out the whole planet fits on screen. */
  rest() { return this.canvas.width / this.canvas.height < 0.8 ? 5.3 : 3.35 }
  recentre() { this.yawGoal = Math.round(this.yaw / TAU) * TAU; this.pitchGoal = 0; this.zoomGoal = 1; this.yawSpeed = 0 }

  /** The direction seen at a point on screen, in fractions from the top left. */
  rayFrom(x, y) { return this.inverse ? unproject(this.inverse, x * 2 - 1, 1 - y * 2) : [0, 0, -1] }

  /** What is under a point on the screen: the numerals, or a spot in the city. */
  pick(x, y) {
    const d = this.rayFrom(x, y), e = this.eye
    const a = this.face ?? 0, n = [Math.sin(a), 0, Math.cos(a)], side = [Math.cos(a), 0, -Math.sin(a)]
    const t = (AHEAD - (e[0] * n[0] + e[2] * n[2])) / (d[0] * n[0] + d[2] * n[2])
    if (t > 0) {
      const p = e.map((v, i) => v + d[i] * t)
      const across = dot(p, side), up = p[1] - this.hang + TALL / 2
      if (Math.abs(across) < (this.reading.width * TALL) / 2 + 12 && up > -10 && up < TALL * 1.06) return { hit: 'numerals', at: p }
    }
    const far = d[1] < -0.012 ? Math.min(-e[1] / d[1], 3200) : 1500
    const level = Math.hypot(d[0], d[2]) || 1
    const p = [e[0] + (d[0] / (d[1] < -0.012 ? 1 : level)) * far, 0, e[2] + (d[2] / (d[1] < -0.012 ? 1 : level)) * far]
    p[1] = Math.max(this.city.roofNear(p[0], p[2], 90) * 0.7, 6)
    return { hit: 'city', at: p }
  }

  /**
   * Throws lightning at a point on screen. Returns whether it struck: flashes
   * are held under three a second, which is the limit for photosensitivity.
   */
  strikeAt(x, y) {
    const at = performance.now()
    if (this.calm || this.trip || this.mode !== 'city' || !this.eye || at - (this.struck ?? -1e4) < 420) return false
    const { hit, at: to } = this.pick(x, y)
    this.strike(to, 1)
    this.shock = { x, y: 1 - y, age: 0 }
    this.charge = Math.min(1, this.charge + 0.3)
    this.nextBolt = Math.max(this.nextBolt, 1.6)
    if (hit === 'numerals') { this.spin.goal += TAU * (x < 0.5 ? 1 : -1); this.jump.speed += 95 } else this.jump.speed += 34
    return true
  }

  strike(to, strength) {
    this.struck = performance.now()
    this.flash = strength
    this.bolt = 1
    this.shake = strength
    this.strikes = [{ x: to[0], z: to[2], age: 0, strength }, ...this.strikes].slice(0, 3)
    const from = [to[0] + (Math.random() - 0.5) * 420, 1080, to[2] + (Math.random() - 0.5) * 420]
    const data = forge(from, to)
    const { gl } = this
    gl.bindBuffer(gl.ARRAY_BUFFER, this.boltMesh.data)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
    this.boltMesh.count = data.length / 7
  }

  /**
   * Goes somewhere by way of space: up through the clouds, across the planet,
   * and down again. arrive() is called as soon as the old city is out of sight.
   */
  travel(place, arrive) {
    this.globe.load().catch(() => {})
    if (this.calm || document.hidden) {
      this.trip = null; this.launch = 0; this.warp = 0
      this.enter('city')
      this.onPhase?.('city')
      arrive()
      return
    }
    const old = this.trip
    this.onPhase?.('flying')
    this.trip = { stage: 'up', age: 0, place, arrive, scene: null, text: null, wait: 0 }
    if (this.mode === 'globe') this.depart(false)
    else if (old?.stage === 'down') this.trip.age = this.launch ** (1 / 3)
  }
  /** The opening: the whole planet first, then the long way down to one city. */
  arriveFromSpace(place, arrive) {
    if (this.calm || document.hidden) return this.travel(place, arrive)
    this.mode = 'globe'
    const lat = clamp(place.lat * 0.35 + 12, -30, 40)
    Object.assign(this.globe, { lat, lon: place.lon - 74, dist: this.rest() * 1.04 })
    this.travel(place, arrive)
  }
  /** Leaves for orbit and stays there. */
  orbit() {
    if (this.mode === 'globe' || (this.trip && this.trip.stage !== 'down')) return
    this.globe.load().catch(() => {})
    if (this.calm) {
      this.turnGoal = { lat: clamp(this.lat, -60, 60), lon: this.lon, dist: this.rest() }
      Object.assign(this.globe, this.turnGoal)
      this.trip = null
      this.enter('globe')
      this.onPhase?.('orbit')
      return
    }
    this.trip = { stage: 'up', age: this.launch ** (1 / 3), stay: true }
    this.onPhase?.('flying')
  }
  /** Drops in from above, for when there is nowhere to come from. */
  descend() {
    this.onPhase?.('city')
    if (this.calm) return
    this.trip = { stage: 'down', age: 0, landed: true }
    this.launch = 1
    this.warp = 1
  }
  enter(mode) {
    if (this.mode === mode) return
    this.mode = mode
    this.fresh = true
    this.shadowStale = true
  }
  depart(fromCity) {
    const p = this.trip, g = this.globe
    p.from = globeVector(g.lat, g.lon)
    p.to = globeVector(p.place.lat, p.place.lon)
    p.angle = Math.acos(clamp(dot(p.from, p.to), -1, 1))
    p.time = 1.25 + (p.angle / Math.PI) * 1.7
    p.start = g.dist
    p.peak = Math.max(g.dist, Math.min(1.5 + p.angle * 0.9, this.rest()))
    p.misty = fromCity
    p.stage = 'over'
    p.age = 0
    p.arrive()
  }
  advanceTrip(dt) {
    const p = this.trip, g = this.globe
    if (!p) return
    p.age += dt
    if (p.stage === 'up') {
      const k = clamp(p.age / 1.05)
      this.launch = k ** 3
      this.warp = smooth(0.52, 1, k)
      if (k < 1) return
      g.lat = this.lat; g.lon = this.lon; g.dist = 1.13
      this.enter('globe')
      if (p.stay) { p.stage = 'out'; p.age = 0; this.onPhase?.('orbit'); this.turnGoal = { lat: clamp(this.lat, -60, 60), lon: this.lon, dist: this.rest() } } else this.depart(true)
    } else if (p.stage === 'out') {
      const k = clamp(p.age / 2.1)
      g.dist = lerp(1.13, this.rest(), 1 - (1 - k) ** 3)
      g.lat = lerp(this.lat, this.turnGoal.lat, smooth(0, 1, k))
      this.warp = 1 - smooth(0, 0.32, k)
      if (k === 1) { this.trip = null; this.warp = 0 }
    } else if (p.stage === 'over') {
      // The first time, hold still until there is a planet to look at.
      if (!g.ready && (p.hold = (p.hold ?? 0) + dt) < 4) p.age = 0
      const k = clamp(p.age / p.time), e = k * k * (3 - 2 * k), s = Math.sin(p.angle) || 1
      const at = p.angle < 0.001 ? p.to : p.from.map((v, i) => (v * Math.sin((1 - e) * p.angle) + p.to[i] * Math.sin(e * p.angle)) / s)
      ;[g.lat, g.lon] = globeLatLon(unit(at))
      g.dist = lerp(lerp(p.start, p.peak, smooth(0, 0.5, k)), 1.1, smooth(0.4, 1, k) ** 1.5)
      this.warp = Math.max(p.misty ? 1 - smooth(0, 0.22, k) : 0, smooth(0.84, 1, k))
      if (k < 1) return
      // Wait inside the cloud until there is a city to come down to.
      p.wait += dt
      if ((!this.city.tiles.length && !this.city.failed && p.wait < 6) || (!p.scene && p.wait < 6)) return
      this.trip = { stage: 'down', age: 0, landed: true }
      this.launch = 1
      this.enter('city')
      this.onPhase?.('city')
      if (p.scene) this.set(p.scene, true)
      if (p.text) this.setText(p.text)
      this.charge = 0
      this.recentre()
      this.yaw = this.yawGoal
      this.pitch = 0
      this.zoom = 1
      this.city.replay()
    } else {
      const k = clamp(p.age / 2.7)
      this.launch = (1 - k) ** 3.4
      this.warp = 1 - smooth(0, 0.36, k)
      if (k === 1) { this.trip = null; this.launch = 0; this.warp = 0 }
    }
  }

  // -------------------------------------------------------------- resources

  shadowTarget() {
    const { gl } = this
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOWS, SHADOWS)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    const fb = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0)
    gl.drawBuffers([gl.NONE])
    return { fb, t }
  }
  boltBuffer() {
    const { gl } = this
    const vao = gl.createVertexArray(), quad = gl.createBuffer(), data = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, data)
    for (const [at, size, offset] of [[1, 3, 0], [2, 4, 12]]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 28, offset); gl.vertexAttribDivisor(at, 1) }
    gl.bindVertexArray(null)
    return { vao, quad, data, count: 0 }
  }

  resize() {
    if (this.gone) return
    const { gl, canvas } = this
    const q = LEVELS[this.level]
    const dense = Math.min(window.devicePixelRatio || 1, 2)
    // Even at the lowest setting, never fewer dots than an ordinary screen has.
    const ratio = Math.max(dense * q.scene, Math.min(dense, 1))
    const w = Math.max(2, Math.round(canvas.clientWidth * ratio)), h = Math.max(2, Math.round(canvas.clientHeight * ratio))
    const key = `${w} ${h} ${this.level}`
    if (this.sized === key) return
    this.sized = key
    canvas.width = w
    canvas.height = h
    this.freeTargets()
    const most = Math.min(q.samples, gl.getInternalformatParameter(gl.RENDERBUFFER, this.hdr, gl.SAMPLES)?.[0] ?? 0)
    this.drawn = target(gl, w, h, this.hdr, { depth: true, samples: most })
    this.scene = target(gl, w, h, this.hdr)
    const mw = w * q.mirror, mh = h * q.mirror
    this.mirror = target(gl, mw, mh, gl.RGBA16F, { depth: true, levels: 5, min: gl.LINEAR_MIPMAP_LINEAR })
    const k = Math.min(1, q.clouds / Math.max(w, h))
    this.clouds = [0, 1].map(() => target(gl, w * k, h * k, gl.RGBA16F))
    this.blooms = []
    for (let bw = w / 2, bh = h / 2, i = 0; i < 6 && Math.min(bw, bh) > 6; i++, bw /= 2, bh /= 2) this.blooms.push(target(gl, bw, bh, this.hdr))
    this.fresh = true
  }
  freeTargets() {
    for (const t of [this.drawn, this.scene, this.mirror, ...(this.clouds ?? []), ...(this.blooms ?? [])]) drop(this.gl, t)
  }

  start() {
    if (this.raf || this.gone) return
    let last = performance.now()
    const loop = (at) => {
      this.raf = requestAnimationFrame(loop)
      const gap = at - last
      last = at
      this.watchSpeed(gap)
      this.render(Math.min(gap / 1000, 0.1))
    }
    this.raf = requestAnimationFrame(loop)
  }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0 }

  dispose() {
    this.stop()
    this.gone = true
    const { gl } = this
    this.city.dispose()
    this.globe.dispose()
    this.freeTargets()
    gl.deleteTexture(this.noise)
    drop(gl, this.shadowMap)
    for (const d of Object.values(this.digits)) dropMesh(gl, d.mesh)
    gl.deleteVertexArray(this.boltMesh.vao); gl.deleteBuffer(this.boltMesh.quad); gl.deleteBuffer(this.boltMesh.data)
    gl.deleteVertexArray(this.none)
    for (const { p } of Object.values(this.programs)) gl.deleteProgram(p)
  }

  /**
   * Trade detail for smoothness on slower graphics chips. Screens refresh in
   * whole steps, so one level down may show no gain yet; if two do not help
   * either, the limit is elsewhere (a 30 Hz screen, battery saver), so take it
   * all back and stop trying.
   */
  watchSpeed(gap) {
    if (this.frame < 60 || gap > 250 || this.settled || this.city.pending || this.trip) return
    this.slow = this.slow ? this.slow * 0.95 + gap * 0.05 : gap
    if (this.frame - this.changed < 80) return
    const { before } = this, lowest = this.level === LEVELS.length - 1
    if (before && this.slow > before.slow * 0.9) {
      if (before.tries < 2 && !lowest) { before.tries++; this.level++ } else { this.level = before.level; this.settled = true }
    } else if (this.slow > 21 && !lowest) {
      this.before = { level: this.level, slow: this.slow, tries: 1 }
      this.level++
    } else { this.before = null; return }
    this.changed = this.frame
    this.resize()
  }

  // ------------------------------------------------------------- each frame

  advance(dt) {
    const n = this.now, g = this.goal, k = ease(dt, 4.5)
    const hours = g.hour - n.hour
    if (Math.abs(hours) > 40) { n.hour = g.hour; n.solar = g.solar }
    for (const key of EASED) if (key !== 'solar' && key !== 'sidereal') n[key] += (g[key] - n[key]) * k
    n.solar += (((g.solar - n.solar + 36) % 24) - 12) * k
    n.sidereal += wrap(g.sidereal - n.sidereal) * k
    const was = n.sun
    for (const key of ['sun', 'moon']) n[key] = unit(n[key].map((v, i) => v + (g[key][i] - v) * k))
    n.windTo = n.windTo.map((v, i) => v + (g.windTo[i] - v) * k)
    n.leaf = n.leaf.map((v, i) => v + (g.leaf[i] - v) * k)
    if (dot(was, n.sun) < 0.99999998) this.shadowStale = true
    if (!this.calm) this.time += dt
    this.city.clock += dt
    this.wet += ((n.rain > 0.04 ? clamp(0.45 + n.rain) : 0) - this.wet) * ease(dt, 0.7)

    // The camera follows the hand, then coasts.
    this.yawGoal += this.yawSpeed * dt
    this.yawSpeed *= Math.exp(-dt * 2.2)
    const c = ease(dt, 9)
    this.yaw += (this.yawGoal - this.yaw) * c
    this.pitch += (this.pitchGoal - this.pitch) * c
    this.zoom += (this.zoomGoal - this.zoom) * ease(dt, 5)
    this.pan = this.pan.map((v, i) => v + (this.panGoal[i] - v) * ease(dt, 2.6))

    // Clouds ride the real wind, and race when time is dragged.
    const push = (this.calm ? 0 : dt * (0.0011 + n.wind * 0.00015)) + (Math.abs(hours) < 30 ? Math.abs(hours) * k * 0.02 : 0)
    this.rush = Math.min(1, Math.abs(hours) * 0.5)
    this.drift = this.drift.map((v, i) => v - push * n.windTo[i])

    this.reading.advance(dt)
    const s = this.spin
    s.speed += ((s.goal - s.at) * 9 - s.speed * 3.4) * dt
    s.at += s.speed * dt
    const j = this.jump
    j.speed += (-j.at * 38 - j.speed * 3.2) * dt
    j.at += j.speed * dt

    this.flash *= Math.exp(-dt * 5)
    this.bolt *= Math.exp(-dt * 5.5)
    this.shake *= Math.exp(-dt * 5)
    this.charge = Math.max(0, this.charge - dt * 0.09)
    this.strikes = this.strikes.filter((q) => (q.age += dt) < 8)
    if (this.strikes.some((q) => q.age < 3)) this.shadowStale = true
    if (this.shock && (this.shock.age += dt) > 1.1) this.shock = null

    this.lights += (this.lightsGoal - this.lights) * ease(dt, 0.5)
    this.advanceTrip(dt)
    if ((n.storm > 0.5 || this.charge > 0.75) && !this.calm && !this.trip && this.mode === 'city') {
      this.nextBolt -= dt
      if (this.nextBolt < 0) {
        this.nextBolt = 3.2 + Math.random() * 6
        const a = this.heading + (Math.random() - 0.5) * 1.1, r = 700 + Math.random() * 2300
        const x = -Math.sin(a) * r, z = Math.cos(a) * r
        this.strike([x, Math.max(this.city.roofNear(x, z, 120), 8), z], 0.8)
        this.onStrike?.()
      }
    }
  }

  camera(dt) {
    const { canvas, box, now: n } = this
    const aspect = canvas.width / canvas.height
    const fov = (aspect < 0.8 ? 50 : 41) * RAD, tan = Math.tan(fov / 2)
    // Numerals hang just clear of the skyline, and the camera sits a little below them.
    const roofs = this.city.skyline(1100)
    const up = clamp(44 + roofs * 1.3, 74, 360)
    const slow = ease(dt, 1.4)
    this.eyeUp += (up - this.eyeUp) * slow
    this.hang += (up + 16 + TALL / 2 - this.hang) * slow
    const wide = this.reading.width * TALL
    const need = Math.max(wide / (box.w * 2 * aspect * 0.9), (TALL * 1.08) / (box.h * 2 * 0.86)) / tan
    this.reach += (clamp(need, 420, 2600) - this.reach) * ease(dt, 3)

    const sway = this.calm ? 0 : Math.sin(this.time * 0.07) * 0.05
    const dark = clamp((-Math.asin(clamp(n.sun[1], -1, 1)) / RAD - 5) / 8)
    this.poleward = (this.poleward ?? 0) + (dark * smooth(0.12, 0.4, this.lightsGoal) - (this.poleward ?? 0)) * ease(dt, 0.6)
    this.heading = headingAt(n.solar, this.lat, n.hour * 3600) * (1 - this.poleward) + (this.lat >= 0 ? Math.PI : 0) * this.poleward + this.yaw + sway + this.pan[0] * 0.07
    const climb = smooth(0, 1, this.launch)
    const far = this.reach * this.zoom * (1 + this.launch * 8)
    const low = Math.asin(clamp((this.eyeUp - this.hang) / this.reach, -0.6, 0.3))
    const tilt = lerp(clamp(low + Math.max(this.pitch, -0.05) - this.pan[1] * 0.02 * (this.pitch < 0.2 ? 1 : 0), -0.5, 1.35), 1.2, climb)
    const look = [-Math.sin(this.heading) * Math.cos(tilt), -Math.sin(tilt), Math.cos(this.heading) * Math.cos(tilt)]
    const aim = [Math.sin(this.heading) * AHEAD, this.hang + TALL * 0.03, -Math.cos(this.heading) * AHEAD]
    const eye = aim.map((v, i) => v - look[i] * far)
    const least = this.city.roofNear(eye[0], eye[2]) * 1.12 + 22
    this.lift = (this.lift ?? 0) + (Math.max(0, least - eye[1]) - (this.lift ?? 0)) * ease(dt, 3)
    eye[1] = Math.max(eye[1] + this.lift, 14)
    let ahead = unit(aim.map((v, i) => v - eye[i]))
    if (this.shake > 0.01) ahead = unit(ahead.map((v) => v + (Math.random() - 0.5) * 0.02 * this.shake))

    const sx = (box.x + box.w / 2) * 2 - 1, sy = 1 - (box.y + box.h / 2) * 2
    const lens = perspective(fov, aspect, 4, 80000, sx, sy)
    this.eye = eye
    this.ahead = ahead
    this.right = unit(cross(ahead, [0, 1, 0]))
    this.lens = lens
    this.viewProj = multiply(lens, viewMatrix(eye, ahead))
    this.rotation = multiply(lens, viewMatrix([0, 0, 0], ahead))
    this.inverse = invert(this.rotation)
    this.planes = frustum(this.viewProj)
    const facing = Math.atan2(-look[0], -look[2])
    this.face ??= facing
    this.face += wrap(facing - this.face) * ease(dt, 3)
    // Where the horizon falls on screen, for heat haze and flights.
    const level = unit([ahead[0], 0, ahead[2]])
    this.horizon = project(this.rotation, level)[1] * 0.5 + 0.5
    this.fov = fov
  }

  /** Every value the shaders share, from the weather and the camera. */
  values() {
    const n = this.now
    const brew = this.charge * this.charge * (3 - 2 * this.charge)
    const cover = n.cover + (1 - n.cover) * brew * 0.95
    const storm = Math.max(n.storm, brew)
    const rain = n.snow > 0.1 ? n.rain : Math.max(n.rain, (brew - 0.45) * 1.5)
    const alt = Math.asin(clamp(n.sun[1], -1, 1)) / RAD
    const gloom = clamp(clamp((cover - 0.55) / 0.45) * 0.8 + n.fog * 0.4 + storm * 0.25)
    const sky = skyColours(alt, gloom)
    const night = clamp((-alt - 2) / 9)
    const sunK = smooth(-1.2, 4, alt)
    const phase = (1 - dot(n.sun, n.moon)) / 2
    const moonK = smooth(0.02, 0.2, n.moon[1]) * phase * smooth(-3, -9, alt)
    const bySun = alt > -2
    const key = sky.light.map((v) => v * (bySun ? sunK : moonK * 0.9))
    const keyDir = bySun ? unit([n.sun[0], Math.max(n.sun[1], 0.035), n.sun[2]]) : n.moon[1] > 0 ? n.moon : [0.3, 0.9, 0.2]
    const built = clamp(this.city.density / 0.2)
    const towns = [0.092, 0.049, 0.023].map((v) => v * night * (0.3 + 0.7 * built) * (0.7 + cover * 0.4 + n.fog * 0.6))
    const tint = heat(n.temp)
    // The numerals light up as the sun goes down, before it is properly dark.
    const glow = Math.max(night, smooth(9, -3, alt) * 0.62)
    const strikes = new Float32Array(12)
    this.strikes.forEach((s, i) => strikes.set([s.x, s.z, s.age, s.strength], i * 4))
    const hot = smooth(33, 41, n.temp)
    const mist = Math.max(n.fog * 0.0034, rain * 0.00035)
    return {
      uTime: this.time, uDrift: this.drift, uWind: n.wind, uWindTo: n.windTo, uCover: cover, uHigh: n.high, uRainbow: smooth(0.15, 0.6, this.wet) * smooth(0, 3, alt) * smooth(43, 34, alt) * (1 - storm * 0.7) * (1 - clamp((cover - 0.9) * 10) * 0.75),
      uAurora: [this.lights * night * (1 - cover * 0.85) * (1 - gloom), this.lat >= 0 ? 1 : -1], uStorm: storm, uGloom: gloom,
      uNight: night, uWet: this.calm ? this.wet * 0.7 : this.wet, uSnowy: n.white, uFlash: this.flash, uStrikes: strikes,
      uKeyDir: keyDir, uKey: key, uSunDir: n.sun, uMoonDir: n.moon, uMoonLit: phase * smooth(-0.02, 0.05, n.moon[1]),
      uAmbient: sky.ambient.map((v, i) => v + [0.004, 0.05, 0.022][i] * this.lights * night * (1 - cover)), uZenith: sky.zenith, uMid: sky.mid, uHorizonC: sky.horizon, uGlow: sky.glow, uCityGlow: towns,
      uSunUp: smooth(-3, -0.5, alt),
      uAir: [lerp(n.sight, 5200, clamp(rain * 0.6 + n.snow * 0.8)), mist, lerp(46, 150, rain), smooth(26, 4, alt) * smooth(-17, -7, alt) * (1 - gloom * 0.7)],
      uSign: [Math.sin(this.face) * AHEAD, this.hang + this.jump.at, Math.cos(this.face) * AHEAD, 0.05 + glow * 0.85 + gloom * (1 - glow) * 0.1], uSignC: tint,
      uHeat: tint, uMatter: [smooth(1.5, -3.5, n.temp), hot, clamp(rain * 1.6), glow * 0.92 + gloom * (1 - glow) * 0.14],
      uLit: Math.max(n.lit, gloom > 0.7 && night < 0.1 ? 0.16 * gloom : 0), uTraffic: n.busy, uSide: this.side, uLeaf: n.leaf, uBare: n.bare, uFirs: this.firs, uField: this.field, uWarmth: n.temp,
      uShadowOn: bySun ? sunK * (1 - gloom * 0.55) : moonK * (1 - gloom) * 0.8, uTexel: 1.15 / SHADOWS,
      uRain: Math.max(rain, 0), uSnow: n.snow, uShimmer: smooth(29, 40, n.temp) * smooth(-2, 12, alt) * (1 - gloom),
      uBright: lerp(1, 1.18, night), uStars: this.starTurn(n.sidereal), uFlip: 1, uAge: 0,
      uTouch: [...this.touch.slice(0, 3), this.touch[3]],
    }
  }

  /** Stars wheel around the pole, at the height it really stands here. */
  starTurn(angle) {
    const lat = this.lat * RAD
    const pole = [0, Math.sin(lat), -Math.cos(lat)]
    const south = [0, Math.cos(lat), Math.sin(lat)], west = cross(pole, south)
    const c = Math.cos(angle), s = Math.sin(angle)
    const x = south.map((v, i) => v * c + west[i] * s), y = south.map((v, i) => -v * s + west[i] * c)
    return new Float32Array([x[0], y[0], pole[0], x[1], y[1], pole[1], x[2], y[2], pole[2]])
  }

  screen(into) {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.fb ?? null)
    gl.viewport(0, 0, into?.w ?? this.canvas.width, into?.h ?? this.canvas.height)
    gl.bindVertexArray(this.none)
  }
  pass(name, into, u, t) {
    this.screen(into)
    bind(this.gl, this.programs[name], { ...u, uRes: [into?.w ?? this.canvas.width, into?.h ?? this.canvas.height] }, t)
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3)
  }

  *numerals() {
    const s = this.spin, sway = this.calm ? 0 : 1
    const base = [
      move(Math.sin(this.face) * AHEAD, this.hang - TALL / 2 + this.jump.at + Math.sin(this.time * 0.55) * 2.4 * sway, Math.cos(this.face) * AHEAD),
      turnY(this.face + s.at + Math.sin(this.time * 0.31) * 0.035 * sway),
      turnX(-clamp(this.pitch, 0, 0.9) * 0.62 + s.speed * 0.02), turnZ(s.speed * 0.016), grow(TALL),
    ].reduce(multiply)
    for (const p of this.reading.parts()) {
      const m = multiply(base, move(p.x + p.centre, 0, 0))
      yield [this.digits[p.char], multiply(p.spin ? multiply(m, turnY(p.spin)) : m, move(-p.centre, 0, 0))]
    }
  }
  drawNumerals(program, clip) {
    const { gl } = this
    set(gl, program, 'uClip', clip)
    for (const [d, model] of this.numerals()) {
      set(gl, program, 'uModel', model)
      gl.bindVertexArray(d.mesh.vao)
      gl.drawElements(gl.TRIANGLES, d.count, gl.UNSIGNED_SHORT, 0)
    }
  }

  castShadows(u, t) {
    const { gl, city } = this
    if (u.uShadowOn < 0.01) return
    const L = u.uKeyDir
    const middle = [this.eye[0] * 0.3, 0, this.eye[2] * 0.3]
    const young = this.tilesYoung()
    const shift = this.shadowAt ? Math.hypot(this.shadowAt[0] - middle[0], this.shadowAt[2] - middle[2]) : Infinity
    const turned = this.reading.slots.some((s) => s.turn < 1) || Math.abs(this.spin.speed) > 0.05 || Math.abs(this.jump.speed) > 1
    if (!this.shadowStale && !young && shift < 40 && !turned) return
    if (this.frame % 2 && this.shadowAt && shift < 200) return
    this.shadowStale = false
    this.shadowAt = middle
    const R = this.small ? 800 : 1150
    const view = viewMatrix([middle[0] + L[0] * 2600, middle[1] + L[1] * 2600, middle[2] + L[2] * 2600], [-L[0], -L[1], -L[2]], Math.abs(L[1]) > 0.98 ? [1, 0, 0] : [0, 1, 0])
    // Snap to whole texels, so shadow edges do not crawl as the camera moves.
    const step = (2 * R) / SHADOWS
    view[12] = Math.round(view[12] / step) * step
    view[13] = Math.round(view[13] / step) * step
    const clip = multiply(new Float32Array([1 / R, 0, 0, 0, 0, 1 / R, 0, 0, 0, 0, -2 / 5200, 0, 0, 0, -1, 1]), view)
    this.shadowClip = clip
    this.shadowMat = multiply(new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]), clip)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowMap.fb)
    gl.viewport(0, 0, SHADOWS, SHADOWS)
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 4)
    const v = { ...u, uShadowClip: clip }
    const planes = frustum(clip)
    const age = (p) => (born) => set(gl, p, 'uAge', city.clock - born)
    bind(gl, this.programs.shadow, v, t)
    city.drawBuildings(planes, this.eye, { suburbs: false, major: this.small, age: age(this.programs.shadow) })
    bind(gl, this.programs.numeralShadow, v, t)
    this.drawNumerals(this.programs.numeralShadow, clip)
    if (!this.small) {
      const face = unit([L[0], 0, L[2] || 1e-4])
      bind(gl, this.programs.treeShadow, { ...v, uClip: clip, uFace: face }, t)
      city.drawTrees(age(this.programs.treeShadow))
    }
    gl.disable(gl.POLYGON_OFFSET_FILL)
  }
  tilesYoung() { const { tiles, clock } = this.city; return tiles.some((t) => clock - t.born < 3.2) }

  /** Everything solid, drawn upright or upside down for the reflections. */
  drawSolids(u, t, { flip, planes }) {
    const { gl, city, programs: p } = this
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL)
    gl.enable(gl.CULL_FACE)
    gl.frontFace(flip < 0 ? gl.CW : gl.CCW)
    const v = { ...u, uFlip: flip, uClip: this.viewProj }
    if (flip < 0) v.uShadowOn = 0
    const walls = flip < 0 ? p.buildingLite : p.building
    bind(gl, walls, v, t)
    const drew = city.drawBuildings(planes, this.eye, { major: flip < 0, reach: flip < 0 ? 1900 : Infinity, suburbs: flip > 0, age: (b) => set(gl, walls, 'uAge', city.clock - b) })
    if (flip > 0) this.drew = drew
    gl.disable(gl.CULL_FACE)
    bind(gl, p.numeral, v, t)
    this.drawNumerals(p.numeral, this.viewProj)
    if (flip < 0) return
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    bind(gl, p.tree, { ...v, uFace: unit([-this.ahead[0], 0, -this.ahead[2]]) }, t)
    city.drawTrees((b) => set(gl, p.tree, 'uAge', city.clock - b))
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)
  }

  drawLights(u, t, flip) {
    const { gl, programs: p } = this
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false)
    const v = { ...u, uFlip: flip, uPixel: this.canvas.height / 1000 * (flip < 0 ? 0.5 : 1), uBolt: this.bolt * (0.82 + 0.18 * Math.sin(this.time * 90)) }
    if (u.uNight > 0.02 || u.uGloom > 0.6) { bind(gl, p.beacon, v, t); this.city.drawBeacons() }
    if (this.bolt > 0.01 && this.boltMesh.count) { bind(gl, p.bolt, v, t); gl.bindVertexArray(this.boltMesh.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.boltMesh.count) }
    gl.disable(gl.BLEND); gl.depthMask(true)
  }

  render(dt) {
    const { gl, city, programs: p } = this
    this.frame++
    this.advance(dt)
    if (this.mode === 'globe') return this.renderGlobe(dt)
    this.camera(dt)
    // The pointer parts the clouds it passes over.
    const aim = this.rayFrom(...this.touchAt)
    const kt = ease(dt, 7)
    this.touch = [...unit([0, 1, 2].map((i) => this.touch[i] + (aim[i] - this.touch[i]) * kt)), this.touch[3] + ((this.touchOn && aim[1] > 0 ? 1 : 0) - this.touch[3]) * ease(dt, 3)]

    const u = { ...this.values(), uViewProj: this.viewProj, uEye: this.eye, uInvRot: this.inverse, uPrevRot: this.lastRotation ?? this.rotation, uNear: city.near, uFar: city.where, uFlat: city.flat }
    const t = {
      uNoise: this.noise, uShadow: this.shadowMap.t, uPlan: city.plan ?? city.blank, uFarMask: city.far?.mask ?? city.blank, uHeights: city.far?.heights ?? city.level,
      uMirror: this.mirror.t, uClouds: this.clouds[0].t,
    }
    gl.disable(gl.BLEND)
    this.castShadows(u, t)
    u.uShadowMat = this.shadowMat ?? new Float32Array(16)
    if (!this.shadowMat) u.uShadowOn = 0

    // Clouds: a few steps each time, blended with what was there before.
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE)
    if (this.fresh || this.frame % 2 || this.charge > 0) {
      const [now, was] = [this.clouds[1], this.clouds[0]]
      const keep = this.fresh ? 0 : 0.88 - 0.55 * (this.rush ?? 0)
      this.pass('cloud', now, { ...u, uFrame: (this.frame >> 1) % 64, uSteps: LEVELS[this.level].steps, uKeep: keep }, { ...t, uHistory: was.t })
      this.clouds = [now, was]
      t.uClouds = now.t
      this.lastRotation = this.rotation
      this.fresh = false
    }

    // The city upside down, for water and wet streets.
    const mirrored = city.hasWater || this.wet > 0.03
    u.uMirrorOn = mirrored ? 1 : 0
    if (mirrored) {
      this.screen(this.mirror)
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      const spare = { ...t, uMirror: city.blank }
      this.drawSolids(u, spare, { flip: -1, planes: frustum(multiply(this.viewProj, new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))) })
      this.drawLights(u, spare, -1)
      gl.bindTexture(gl.TEXTURE_2D, this.mirror.t)
      gl.generateMipmap(gl.TEXTURE_2D)
    }

    // The picture itself.
    this.screen(this.drawn)
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const v = { ...u, uRes: [this.drawn.w, this.drawn.h] }
    this.drawSolids(v, t, { flip: 1, planes: this.planes })
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 8)
    bind(gl, p.ground, v, t)
    city.drawGround()
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.depthMask(false)
    bind(gl, p.land, v, t); city.drawFlat('land')
    bind(gl, p.water, v, t); city.drawFlat('water')
    bind(gl, p.land, v, t); city.drawFlat('pave')
    bind(gl, p.road, v, t); city.drawFlat('roads')
    gl.bindVertexArray(this.none)
    bind(gl, p.sky, v, t)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.drawLights(v, t, 1)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.drawn.fb)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.scene.fb)
    gl.blitFramebuffer(0, 0, this.drawn.w, this.drawn.h, 0, 0, this.scene.w, this.scene.h, gl.COLOR_BUFFER_BIT, gl.NEAREST)

    this.finish(u)
  }

  renderGlobe(dt) {
    const { gl, globe: g, programs: p, canvas } = this
    const goal = this.turnGoal
    g.shown += ((g.ready ? 1 : 0) - g.shown) * ease(dt, 3)
    g.live = g.liveReady ? 1 : 0
    g.stream += ((g.lines && g.ready ? 1 : 0) - g.stream) * ease(dt, 1.2)
    if (this.trip) Object.assign(goal, { lat: g.lat, lon: g.lon, dist: this.trip.stage === 'out' ? goal.dist : g.dist })
    else {
      this.idle += dt
      goal.lon += this.yawSpeed * dt * 40
      if (!this.calm) goal.lon += dt * 1.6 * smooth(2, 6, this.idle)
      const k = ease(dt, 7)
      g.lat += (goal.lat - g.lat) * k
      g.lon += (goal.lon - g.lon) * k
      g.dist += (goal.dist - g.dist) * ease(dt, 4)
    }

    const aspect = canvas.width / canvas.height, fov = (aspect < 0.8 ? 50 : 41) * RAD
    const eye = globeVector(g.lat, g.lon).map((v) => v * g.dist), ahead = unit(eye.map((v) => -v))
    // On a tall screen the planet moves up, clear of the words below it.
    this.globeShift = aspect < 0.8 ? 0.2 : 0
    const lens = perspective(fov, aspect, 0.004, 40, 0, this.globeShift)
    const viewProj = multiply(lens, viewMatrix(eye, ahead))
    this.eye = eye
    this.inverse = invert(multiply(lens, viewMatrix([0, 0, 0], ahead)))
    this.right = unit(cross(ahead, [0, 1, 0]))
    const over = subsolarPoint(Date.now() / 1000)
    const sun = globeVector(over.lat, over.lon)
    const pin = globeVector(this.trip?.place?.lat ?? this.lat, this.trip?.place?.lon ?? this.lon)
    const u = {
      uTime: this.time, uViewProj: viewProj, uInvRot: this.inverse, uEye: eye, uSun: sun, uPin: pin, uPinned: smooth(1.35, 2, g.dist), uRes: [this.drawn.w, this.drawn.h],
      uLive: g.live, uShown: g.shown, uHasAurora: g.hasAurora ?? 0, uStorms: g.storms, uStream: g.stream * smooth(1.25, 1.9, g.dist), uDense: Math.min(window.devicePixelRatio || 1, 2),
    }
    const t = { uNoise: this.noise, ...g.t }
    this.screen(this.drawn)
    gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND)
    gl.depthMask(true)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    bind(gl, p.globe, u, t)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (g.lines && u.uStream > 0.01) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
      bind(gl, p.stream, u, t)
      gl.bindVertexArray(g.lines.mesh.vao)
      gl.drawElements(gl.TRIANGLES, g.lines.count, gl.UNSIGNED_INT, 0)
      gl.disable(gl.BLEND)
    }
    this.drawMarks(u, t, viewProj, ahead)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.drawn.fb)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.scene.fb)
    gl.blitFramebuffer(0, 0, this.drawn.w, this.drawn.h, 0, 0, this.scene.w, this.scene.h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    // The mist we fly through is lit by whatever hour it is down there.
    const day = smooth(-0.12, 0.2, dot(sun, unit(eye)))
    this.finish({
      uTime: this.time, uRain: 0, uSnow: 0, uFlash: 0, uNight: 1, uBright: 1, uShimmer: 0,
      uAmbient: [0.03, 0.04, 0.08].map((v, i) => lerp(v, [0.55, 0.66, 0.82][i], day)), uKey: [0, 0, 0], uHorizonC: [0, 0, 0],
    })
  }

  /** Little solid temperatures standing on the planet, always facing us. */
  drawMarks(u, t, viewProj, ahead) {
    const { gl, globe: g, programs: p, canvas } = this
    const spots = []
    if (this.marks.length) {
      const right = this.right, up = cross(right, ahead), back = ahead.map((v) => -v)
      const edge = 1 / g.dist, tall = 0.0205 * (g.dist - 0.4) * (canvas.width / canvas.height < 0.8 ? 0.72 : 1)
      const fade = 1 - smooth(0.02, 0.5, this.warp)
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL)
      bind(gl, p.mark, u, t)
      for (const m of this.marks) {
        const v = m.at ??= globeVector(m.lat, m.lon)
        const face = dot(v, unit(this.eye))
        const size = tall * smooth(edge + 0.03, edge + 0.2, face) * smooth(0, 0.6, g.shown) * fade * (m.label ? 1 : 0.62)
        const [x, y] = project(viewProj, v.map((q) => q * 1.004))
        if (m.label) spots.push([x * 0.5 + 0.5, 0.5 - y * 0.5, size / tall])
        if (size < tall * 0.03) continue
        set(gl, p.mark, 'uHeat', m.colour ??= heat(m.temp))
        set(gl, p.mark, 'uGlowUp', m.label ? 0.8 : 0.1)
        const base = v.map((q, i) => q * 1.012 + up[i] * size * 0.32)
        const basis = new Float32Array([...right, 0, ...up, 0, ...back, 0, ...base, 1])
        const whole = multiply(multiply(basis, turnY(Math.sin(this.time * 0.8 + m.lon) * 0.32)), grow(size))
        const reading = m.reading ??= (() => { const q = new Reading(this.reading.digits); q.set(m.text, -9); q.slots.forEach((s) => { s.turn = 1 }); return q })()
        for (const part of reading.parts()) {
          const d = this.digits[part.char]
          set(gl, p.mark, 'uModel', multiply(whole, move(part.x, 0, 0)))
          gl.bindVertexArray(d.mesh.vao)
          gl.drawElements(gl.TRIANGLES, d.count, gl.UNSIGNED_SHORT, 0)
        }
      }
      gl.disable(gl.DEPTH_TEST)
    }
    this.onMarks?.(spots)
  }

  /** The place on Earth under a point on the screen, if there is one. */
  pickGlobe(x, y) {
    if (this.mode !== 'globe' || !this.inverse) return null
    const d = this.rayFrom(x, y), e = this.eye
    const b = dot(e, d), c = dot(e, e) - 1, k = b * b - c
    if (k < 0 || b > 0) return null
    const t = -b - Math.sqrt(k)
    return globeLatLon(unit(e.map((v, i) => v + d[i] * t)))
  }

  /** Bloom, weather on the lens, and film. */
  finish(u) {
    const { gl } = this
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE)
    let from = this.scene
    this.blooms.forEach((b, i) => { this.pass('down', b, { uStep: [1 / from.w, 1 / from.h], uFirst: i ? 0 : 0.6 }, { uFrom: from.t }); from = b })
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
    for (let i = this.blooms.length - 1; i > 0; i--) this.pass('up', this.blooms[i - 1], { uStep: [1 / this.blooms[i].w, 1 / this.blooms[i].h], uGain: 0.82 }, { uFrom: this.blooms[i].t })
    gl.disable(gl.BLEND)
    const n = this.now
    const slant = dot([n.windTo[0], 0, n.windTo[1]], this.right ?? [1, 0, 0]) * Math.min(n.wind / 60, 0.6)
    this.pass('final', null, {
      ...u, uWarp: this.warp, uEyeAt: this.mode === 'globe' ? [0.5, 0.5 + (this.globeShift ?? 0) / 2] : [this.box.x + this.box.w / 2, lerp(this.horizon + 0.12, 0.5, this.launch)], uSlant: slant, uGround: this.horizon ?? 0.5,
      uGlowing: 0.055 + 0.035 * u.uNight,
      uShock: this.shock ? [this.shock.x, this.shock.y, this.shock.age * 1.7, (1 - this.shock.age / 1.1) ** 2] : [0, 0, 0, 0],
    }, { uScene: this.scene.t, uBloom: this.blooms[0].t, uNoise: this.noise })
  }
}

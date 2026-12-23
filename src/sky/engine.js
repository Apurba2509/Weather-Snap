import { buildNoise, SIZE } from './noise.js'
import { skyColours, heat, luminance } from './palette.js'
import { VERTEX, CLOUDS, SCENE, LENS } from './shaders.js'

// Clouds are soft, so they carry the load: speed is bought there first. The
// scene itself (numerals, hills, stars) stays at the screen's own resolution
// until there is nothing left to give up.
const LEVELS = [
  { clouds: 960, steps: 32, scene: 1 },
  { clouds: 760, steps: 28, scene: 1 },
  { clouds: 600, steps: 24, scene: 1 },
  { clouds: 480, steps: 22, scene: 1 },
  { clouds: 400, steps: 18, scene: 0.85 },
]

function program(gl, fragment) {
  const p = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    gl.attachShader(p, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const logs = gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n')
    throw new Error(`Sky shader failed: ${gl.getProgramInfoLog(p)}\n${logs}`)
  }
  const uniforms = {}
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
  for (let i = 0; i < count; i++) {
    const { name, type } = gl.getActiveUniform(p, i)
    uniforms[name] = { at: gl.getUniformLocation(p, name), type }
  }
  return { p, uniforms }
}

function texture(gl, w, h, filter = gl.LINEAR) {
  const t = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return t
}

function target(gl, w, h, count) {
  const textures = Array.from({ length: count }, () => texture(gl, w, h))
  const fb = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
  textures.forEach((t, i) =>
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0))
  gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i))
  return { fb, textures, w, h }
}

/** What the sky should look like. The engine eases towards whatever is set. */
const START = {
  sunAlt: -12, sunX: -1, moonAlt: -10, moonX: 0, phase: 0.5, hemisphere: 1,
  cover: 0.3, high: 0.2, fog: 0, rain: 0, snow: 0, white: 0, storm: 0, wind: 8, windX: 0.5, temp: 15, hour: 0,
}

export class Sky {
  constructor(canvas, { calm = false, onTone } = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    this.canvas = canvas
    this.calm = calm
    this.onTone = onTone
    this.now = { ...START }
    this.goal = { ...START }
    this.text = ''
    this.box = { x: 0.1, y: 0.15, w: 0.8, h: 0.45 }
    this.horizon = 0.35
    this.pan = [0, 0]
    this.panGoal = [0, 0]
    this.drift = [0, 0]
    this.time = 0
    this.frame = 0
    this.level = 2
    this.slow = 0
    this.changed = 0
    this.before = null
    this.settled = false
    this.flash = 0
    this.nextBolt = 2
    this.bolt = [0, 0]
    this.strike = 0
    this.hit = 0
    this.charge = 0 // storm brewed by clicking
    this.jolt = 0
    this.shock = null
    this.touch = [0, 0, 0]
    this.touchGoal = [0, 0, 0]
    this.warp = 0
    this.flight = null

    this.clouds = program(gl, CLOUDS)
    this.scene = program(gl, SCENE)
    this.lens = program(gl, LENS)
    gl.bindVertexArray(gl.createVertexArray())

    this.noise = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_3D, this.noise)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG8, SIZE, SIZE, SIZE, 0, gl.RG, gl.UNSIGNED_BYTE, buildNoise())
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    this.digits = texture(gl, 4, 4, gl.LINEAR_MIPMAP_LINEAR)
    this.ink = document.createElement('canvas')
    this.resize()
  }

  /** Dive through cloud; the new place takes over while nothing can be seen. */
  fly() {
    if (this.calm || document.hidden) return
    this.flight = { age: this.flight ? Math.min(this.flight.age, 0.35) : 0, scene: null, text: null }
  }

  land() {
    const { scene, text } = this.flight
    this.flight = { age: 0.75, landed: true }
    if (scene) this.set(scene, true)
    if (text) this.setText(text)
    this.charge = 0
    this.fresh = true
  }

  /** From screen fractions (y down) to the space the shaders work in. */
  toSky(x, y) {
    return [(x - 0.5) * 2 * (this.canvas.width / this.canvas.height), (1 - y - this.horizon) * 2]
  }

  point(x, y, active) {
    const [px, py] = this.toSky(x, y)
    this.touchGoal = [px, py, active && py > 0 ? 1 : 0]
    this.panGoal = [(x - 0.5) * 0.07, (0.5 - y) * 0.035]
  }

  /**
   * Throw lightning at a point on screen. Returns whether it struck: flashes
   * are held under three a second, which is the limit for photosensitivity.
   */
  strikeAt(x, y) {
    const at = performance.now()
    const target = this.toSky(x, y)
    if (this.calm || this.flight || target[1] < 0.02 || at - (this.struck ?? -1e4) < 420) return false
    this.struck = at
    this.flash = 1
    this.hit = 1
    this.strike = Math.random() * 10
    this.bolt = target
    this.shock = { x, y: 1 - y, age: 0 }
    this.charge = Math.min(1, this.charge + 0.3)
    this.nextBolt = Math.max(this.nextBolt, 1.5)
    const { box } = this
    if (x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h) this.jolt = 1
    return true
  }

  set(goal, instant = false) {
    if (this.flight && !this.flight.landed) { this.flight.scene = goal; return }
    Object.assign(this.goal, goal)
    if (instant) Object.assign(this.now, this.goal)
  }

  /** rect in fractions of the screen, y measured down from the top. */
  layout(box, horizon) {
    this.box = box
    this.horizon = horizon
    this.drawText()
  }

  setText(text) {
    if (this.flight && !this.flight.landed) { this.flight.text = text; return }
    if (text === this.text) return
    this.text = text
    this.drawText()
  }

  drawText() {
    if (this.gone) return
    const { gl, ink, box, canvas } = this
    const aspect = (box.w * canvas.clientWidth) / Math.max(box.h * canvas.clientHeight, 1)
    if (!Number.isFinite(aspect) || aspect <= 0) return
    const h = Math.round(Math.min(box.h * canvas.height, 4096 / aspect))
    ink.height = h
    ink.width = Math.round(h * aspect)
    const c = ink.getContext('2d', { willReadFrequently: true })
    c.fillStyle = '#000'
    c.fillRect(0, 0, ink.width, h)
    c.fillStyle = '#fff'
    c.textAlign = 'center'
    const font = (px) => `800 ${px}px "Unbounded Variable", "Arial Black", sans-serif`
    c.font = font(100)
    const m = c.measureText(this.text)
    const wide = m.actualBoundingBoxLeft + m.actualBoundingBoxRight
    const tall = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
    const px = Math.min((ink.width * 0.9) / wide, (h * 0.86) / tall) * 100
    c.font = font(px)
    const z = c.measureText(this.text)
    // Stand the numerals on the ground, optically centred on their own ink.
    const x = ink.width / 2 + (z.actualBoundingBoxLeft - z.actualBoundingBoxRight) / 2
    // Small ones (phones, long readings) stand higher, clear of the ridge.
    const spare = 1 - (z.actualBoundingBoxAscent + z.actualBoundingBoxDescent) / (h * 0.86)
    c.fillText(this.text, x, h * (0.95 - spare * 0.12) - z.actualBoundingBoxDescent)
    gl.bindTexture(gl.TEXTURE_2D, this.digits)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ink)
    gl.generateMipmap(gl.TEXTURE_2D)
  }

  resize() {
    if (this.gone) return
    const { gl, canvas } = this
    const { clouds, scene } = LEVELS[this.level]
    const ratio = Math.min(window.devicePixelRatio || 1, 2) * scene
    const w = Math.max(2, Math.round(canvas.clientWidth * ratio))
    const h = Math.max(2, Math.round(canvas.clientHeight * ratio))
    const small = Math.min(1, clouds / Math.max(w, h))
    if (this.sceneT?.w === w && this.sceneT?.h === h && this.cloudT.w === Math.round(w * small)) return
    canvas.width = w
    canvas.height = h
    for (const t of [this.cloudT, this.sceneT]) {
      if (!t) continue
      t.textures.forEach((x) => gl.deleteTexture(x))
      gl.deleteFramebuffer(t.fb)
    }
    this.cloudT = target(gl, Math.round(w * small), Math.round(h * small), 2)
    this.sceneT = target(gl, w, h, 1)
    this.fresh = true
    this.drawText()
  }

  start() {
    if (this.raf) return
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

  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  dispose() {
    this.stop()
    this.gone = true
    const { gl } = this
    for (const t of [this.cloudT, this.sceneT]) {
      t.textures.forEach((x) => gl.deleteTexture(x))
      gl.deleteFramebuffer(t.fb)
    }
    gl.deleteTexture(this.noise)
    gl.deleteTexture(this.digits)
    for (const { p } of [this.clouds, this.scene, this.lens]) gl.deleteProgram(p)
  }

  /**
   * Trade sharpness for smoothness on slower graphics chips. If a step down
   * buys no speed, the limit is elsewhere (a 30 Hz screen, battery saver),
   * so take it back and stop trying.
   */
  watchSpeed(gap) {
    if (this.frame < 30 || gap > 250 || this.settled) return
    this.slow = this.slow ? this.slow * 0.96 + gap * 0.04 : gap
    if (this.frame - this.changed < 90) return
    if (this.before && this.slow > this.before.slow * 0.93) {
      this.level = this.before.level
      this.settled = true
    } else if (this.slow > 24 && this.level < LEVELS.length - 1) {
      this.before = { level: this.level, slow: this.slow }
      this.level++
    } else {
      this.before = null
      return
    }
    this.changed = this.frame
    this.resize()
  }

  advance(dt) {
    const k = 1 - Math.exp(-dt * 4.5)
    const n = this.now
    const hours = this.goal.hour - n.hour
    for (const key in this.goal) n[key] += (this.goal[key] - n[key]) * k
    this.pan = this.pan.map((v, i) => v + (this.panGoal[i] - v) * (1 - Math.exp(-dt * 3)))
    if (!this.calm) this.time += dt
    // Clouds ride the real wind, and race when time is dragged.
    this.rush = Math.min(1, Math.abs(hours) * 0.5)
    const push = (this.calm ? 0 : dt * (0.0012 + n.wind * 0.00016)) + (Math.abs(hours) < 30 ? hours * k * 0.022 : 0)
    this.drift[0] -= push * n.windX
    this.drift[1] += push * 0.6

    this.touch = this.touch.map((v, i) => v + (this.touchGoal[i] - v) * (1 - Math.exp(-dt * (i < 2 ? 7 : 3))))
    this.flash *= Math.exp(-dt * 5)
    this.charge = Math.max(0, this.charge - dt * 0.09)
    this.jolt *= Math.exp(-dt * 4)
    if (this.shock && (this.shock.age += dt) > 1.1) this.shock = null
    if (this.flight) {
      this.flight.age += dt
      const { age, landed } = this.flight
      if (landed) {
        this.warp = (1 - Math.min((age - 0.75) / 1.1, 1)) ** 3
        if (age > 1.85) { this.flight = null; this.warp = 0 }
      } else {
        this.warp = Math.min(age / 0.75, 1) ** 2
        if (age >= 0.75) this.land()
      }
    }
    if ((n.storm > 0.5 || this.charge > 0.75) && !this.calm && !this.flight) {
      this.nextBolt -= dt
      if (this.nextBolt < 0) {
        this.nextBolt = 3.5 + Math.random() * 6
        this.flash = 0.9
        this.hit = 0
        this.struck = performance.now()
        this.strike = Math.random() * 10
        const aspect = this.canvas.width / this.canvas.height
        this.bolt = [(Math.random() * 1.6 - 0.8) * aspect, 0.03]
        this.onStrike?.()
      }
    }
  }

  uniforms() {
    const c = this.charge * this.charge * (3 - 2 * this.charge)
    const n = {
      ...this.now,
      cover: this.now.cover + (1 - this.now.cover) * c * 0.95,
      storm: Math.max(this.now.storm, c),
      rain: this.now.snow > 0.1 ? this.now.rain : Math.max(this.now.rain, (c - 0.45) * 1.5),
    }
    const shake = this.hit * this.flash * this.flash * 0.02
    const pan = this.pan.map((v) => v + (Math.random() - 0.5) * shake)
    const hop = this.jolt * Math.abs(Math.sin(this.jolt * 9)) * 0.09
    const aspect = this.canvas.width / this.canvas.height
    const span = Math.min(aspect * 0.74, 1.7)
    // Height above the horizon, stretched so noon sits near the top of the frame.
    const lift = (alt) => 0.1 + 1.1 * Math.sin((Math.max(alt, -30) * Math.PI) / 180)
    const gloom = Math.min(1, Math.max(0, (n.cover - 0.55) / 0.45) * 0.8 + n.fog * 0.5 + n.storm * 0.25)
    const colours = skyColours(n.sunAlt, gloom)
    const night = Math.min(1, Math.max(0, (-n.sunAlt - 3) / 9))
    const sun = [n.sunX * span, lift(n.sunAlt)]
    const moon = [n.moonX * span, lift(n.moonAlt)]
    const { box } = this
    this.tone(colours, n)
    return {
      uTime: this.time, uHorizon: this.horizon, uDrift: this.drift, uPan: pan,
      uTouch: this.touch, uHit: this.hit, uWarp: this.warp,
      uShock: this.shock ? [this.shock.x, this.shock.y, this.shock.age * 1.7, (1 - this.shock.age / 1.1) ** 2] : [0, 0, 0, 0],
      // After dark the moon takes over as the light in the clouds.
      uSun: night > 0.6 && n.moonAlt > 0 ? moon : sun,
      uMoon: [moon[0], moon[1], n.hemisphere > 0 ? n.phase : 1 - n.phase],
      uLight: colours.light, uAmbient: colours.ambient, uZenith: colours.zenith, uMid: colours.mid,
      uHorizonC: colours.horizon, uGlow: colours.glow, uHeat: heat(n.temp),
      uNight: night, uGloom: gloom, uSunUp: Math.min(1, Math.max(0, (n.sunAlt + 3) / 2)),
      uCover: n.cover, uHigh: n.high, uFog: n.fog, uWhite: n.white, uStorm: n.storm,
      uRain: n.rain, uSnow: n.snow, uSlant: n.windX * Math.min(n.wind / 60, 0.6),
      uFlash: this.flash, uBolt: this.bolt, uStrike: this.strike,
      uFrame: (this.frame >> 1) % 64, uSteps: LEVELS[this.level].steps,
      uBox: [(box.x + box.w / 2 - 0.5) * 2 * aspect, (1 - box.y - box.h / 2 - this.horizon) * 2 + hop, box.w * aspect, box.h],
    }
  }

  /** Tells the page whether text over the sky must be dark or light. */
  tone(colours, n) {
    const over = luminance(colours.zenith) * (1 - n.cover * 0.7) + luminance(colours.ambient) * n.cover * 0.85
    const bright = this.bright ? over > 0.26 : over > 0.32
    if (bright !== this.bright) {
      this.bright = bright
      this.onTone?.(bright)
    }
  }

  draw({ p, uniforms }, into, values, textures) {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.fb ?? null)
    const w = into?.w ?? this.canvas.width, h = into?.h ?? this.canvas.height
    gl.viewport(0, 0, w, h)
    gl.useProgram(p)
    let unit = 0
    for (const [name, { at, type }] of Object.entries(uniforms)) {
      if (textures[name]) {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D, textures[name])
        gl.uniform1i(at, unit++)
      } else if (name === 'uRes') gl.uniform2f(at, w, h)
      else if (type === gl.FLOAT) gl.uniform1f(at, values[name])
      else if (type === gl.FLOAT_VEC2) gl.uniform2fv(at, values[name])
      else if (type === gl.FLOAT_VEC3) gl.uniform3fv(at, values[name])
      else if (type === gl.FLOAT_VEC4) gl.uniform4fv(at, values[name])
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE0)
  }

  render(dt) {
    const { gl } = this
    this.frame++
    this.advance(dt)
    const u = this.uniforms()
    // Blend each noisy cloud frame into the last few: soft clouds, few steps.
    if (!this.fresh) {
      gl.enable(gl.BLEND)
      gl.blendColor(0, 0, 0, 0.14 + 0.6 * this.rush) // no smearing while time races
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA)
    }
    // Slow, soft things only need every other frame.
    if (this.fresh || this.frame % 2 || this.charge > 0) this.draw(this.clouds, this.cloudT, u, { uNoise: this.noise })
    gl.disable(gl.BLEND)
    this.fresh = false
    this.draw(this.scene, this.sceneT, u, {
      uNoise: this.noise, uBack: this.cloudT.textures[0], uFront: this.cloudT.textures[1], uDigits: this.digits,
    })
    this.draw(this.lens, null, u, { uNoise: this.noise, uScene: this.sceneT.textures[0] })
  }
}

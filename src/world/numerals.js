import earcut from 'earcut'
import { GLYPHS } from './glyphs.js'
import { TAU } from './math.js'

const EM = 1 / 700 // digits are one unit tall
export const DEPTH = 0.17
const BEVEL = 0.026
const STEPS = 4

const area = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1] }, 0) / 2

/**
 * Turns a flat outline into a solid with rounded edges.
 * @returns {{vertices: Float32Array, indices: Uint16Array, width: number, centre: number}}
 */
export function solid(glyph) {
  let rings = glyph.contours.map((c) => Array.from({ length: c.length / 2 }, (_, i) => [c[i * 2] * EM, c[i * 2 + 1] * EM]))
  // Outlines must run anticlockwise and holes clockwise, so "outwards" is always on the right.
  if (area(rings[0]) < 0) rings = rings.map((r) => r.slice().reverse())
  const v = [], t = []
  const profile = []
  for (let i = 0; i <= STEPS; i++) {
    const a = ((1 - i / STEPS) * Math.PI) / 2
    profile.push([BEVEL * (1 - Math.cos(a)), DEPTH - BEVEL + BEVEL * Math.sin(a), Math.cos(a), Math.sin(a)])
  }
  for (let i = STEPS; i >= 0; i--) { const [inset, z, out, up] = profile[i]; profile.push([inset, -z, out, -up]) }

  const caps = []
  for (const ring of rings) {
    const n = ring.length
    const normals = ring.map((a, i) => { const b = ring[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l] })
    // At each corner: the direction to shrink along, and whether it is a curve or a true corner.
    const joints = ring.map((_, i) => {
      const a = normals[(i + n - 1) % n], b = normals[i]
      const c = a[0] * b[0] + a[1] * b[1], x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1
      return { mx: x / (1 + c || 1), my: y / (1 + c || 1), sx: x / l, sy: y / l, round: c > 0.86 }
    })
    caps.push(ring.map((p, i) => [p[0] - joints[i].mx * BEVEL, p[1] - joints[i].my * BEVEL]))
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, first = v.length / 6
      for (const [inset, z, out, up] of profile)
        for (const k of [i, j]) {
          const q = joints[k], [nx, ny] = q.round ? [q.sx, q.sy] : normals[i]
          v.push(ring[k][0] - q.mx * inset, ring[k][1] - q.my * inset, z, nx * out, ny * out, up)
        }
      for (let s = 0; s + 1 < profile.length; s++) { const a = first + s * 2; t.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) }
    }
  }
  const flat = caps.flat(2), holes = []
  let seen = 0
  for (const c of caps.slice(0, -1)) holes.push((seen += c.length))
  const faces = earcut(flat, holes)
  for (const side of [1, -1]) {
    const first = v.length / 6
    for (let i = 0; i < flat.length; i += 2) v.push(flat[i], flat[i + 1], DEPTH * side, 0, 0, side)
    for (let i = 0; i < faces.length; i += 3) t.push(first + faces[i], first + faces[i + 1], first + faces[i + 2])
  }
  const xs = rings.flat().map((p) => p[0])
  const lo = Math.min(...xs), hi = Math.max(...xs)
  return { vertices: new Float32Array(v), indices: new Uint16Array(t), width: glyph.width * EM, centre: (lo + hi) / 2, lo, hi }
}

export const buildDigits = () => Object.fromEntries(Object.entries(GLYPHS).map(([k, g]) => [k, solid(g)]))

/** Keeps track of which digits are showing and turns the ones that change. */
export class Reading {
  constructor(digits) { this.digits = digits; this.slots = []; this.text = ''; this.last = -1; this.width = 1; this.middle = 0 }

  set(text, now) {
    const next = [...text].filter((c) => this.digits[c])
    if (next.join('') === this.text) return
    const hurry = now - this.last < 0.14
    this.last = now
    this.text = next.join('')
    // Line digits up from the right, so 9° to 10° only turns what changed.
    const old = this.slots
    this.slots = next.map((char, i) => {
      const was = old[old.length - (next.length - i)]
      if (was?.char === char) return was
      return { char, from: was?.char ?? null, turn: hurry ? 0.62 : 0 }
    })
    this.measure()
  }

  measure() {
    let x = 0
    for (const s of this.slots) { s.x = x; x += this.digits[s.char].width }
    const first = this.slots[0], last = this.slots.at(-1)
    if (!first) { this.width = 1; this.middle = 0; return }
    const lo = this.digits[first.char].lo, hi = last.x + this.digits[last.char].hi
    this.width = hi - lo
    this.middle = (lo + hi) / 2
  }

  advance(dt) { for (const s of this.slots) if (s.turn < 1) s.turn = Math.min(1, s.turn + dt * 2.6) }

  /** What to draw: which solid, where, and how far round it has turned. */
  *parts() {
    for (const s of this.slots) {
      const e = s.turn < 1 ? 1 - (1 - s.turn) ** 3 : 1
      const old = e < 0.5 && s.from
      const char = old ? s.from : s.char
      if (e < 0.5 && !s.from) continue
      yield { char, x: s.x - this.middle, centre: this.digits[char].centre, spin: e < 1 ? (old ? e : e - 1) * TAU * 0.5 : 0 }
    }
  }
}

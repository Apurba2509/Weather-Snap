// The colour of the sky by the sun's height in degrees.
const linear = (hex, k = 1) =>
  [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2 * k)

const key = (alt, zenith, mid, horizon, glow, light, power, ambient) => ({
  alt, zenith: linear(zenith), mid: linear(mid), horizon: linear(horizon),
  glow: linear(glow), light: linear(light, power), ambient: linear(ambient),
})

const KEYS = [
  key(-18, '#050a1c', '#0c1838', '#1d2d55', '#1d2d55', '#9db6ee', 0.22, '#1b2850'),
  key(-10, '#0a1540', '#22306a', '#5a4a80', '#a0527c', '#8c84c8', 0.3, '#28346a'),
  key(-4, '#16286a', '#5c4f96', '#e87a68', '#ff6a3c', '#ff7f6a', 0.8, '#54508c'),
  key(1, '#264a98', '#b07c9a', '#ffa25c', '#ffc070', '#ff9a58', 1.7, '#7c78a8'),
  key(9, '#2766ba', '#78a8d6', '#fbd9a4', '#fff0c4', '#ffdca4', 1.8, '#88a2ca'),
  key(30, '#1658b8', '#4c97de', '#b4dcf4', '#fff8e6', '#fff4e0', 1.8, '#98bbe4'),
  key(90, '#1050b0', '#4490dc', '#aed9f4', '#ffffff', '#fffaf0', 1.9, '#9cc0ea'),
]
const PARTS = ['zenith', 'mid', 'horizon', 'glow', 'light', 'ambient']
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const luminance = ([r, g, b]) => r * 0.2126 + g * 0.7152 + b * 0.0722

export function skyColours(alt, gloom) {
  const a = Math.min(Math.max(alt, -18), 90)
  const i = Math.max(1, KEYS.findIndex((k) => k.alt >= a))
  const lo = KEYS[i - 1], hi = KEYS[i]
  const f = (a - lo.alt) / (hi.alt - lo.alt)
  const out = Object.fromEntries(PARTS.map((p) => [p, mix(lo[p], hi[p], f)]))
  // Under a full deck of cloud the colour drains out of everything.
  const grey = luminance(out.mid)
  const slate = [grey * 0.78, grey * 0.94, grey * 1.12]
  out.zenith = mix(out.zenith, slate.map((v) => v * 0.6), gloom * 0.85)
  out.mid = mix(out.mid, slate.map((v) => v * 0.95), gloom * 0.8)
  out.horizon = mix(out.horizon, slate.map((v) => v * 1.35), gloom * 0.65)
  out.light = out.light.map((v) => v * (1 - gloom * 0.72))
  out.ambient = mix(out.ambient, slate.map((v) => v * 1.25), gloom * 0.7)
  return out
}

const HEAT = [
  [-25, '#b9a0ff'], [-10, '#93b2ff'], [0, '#8fd8ff'], [7, '#86eee0'], [13, '#cdeea6'], [18, '#fdeb7e'],
  [25, '#ffcf3f'], [32, '#ff9226'], [39, '#ff5630'], [46, '#f02a4c'],
]
const HEAT_LINEAR = HEAT.map(([t, hex]) => [t, linear(hex)])

/** Temperature as a colour, in linear light. */
export function heat(c) {
  const t = Math.min(Math.max(c, -25), 46)
  const i = Math.max(1, HEAT_LINEAR.findIndex(([at]) => at >= t))
  const [a, x] = HEAT_LINEAR[i - 1], [b, y] = HEAT_LINEAR[i]
  return mix(x, y, (t - a) / (b - a))
}
export const css = (rgb) => `rgb(${rgb.map((v) => Math.round(Math.min(v, 1) ** (1 / 2.2) * 255)).join(' ')})`

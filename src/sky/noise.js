// A tiling 3D texture the clouds are carved from. R holds the big billowing
// shapes, G the fine erosion. Both are equalised to a flat 0..1 spread, so
// "60% cloud cover" can be used directly as a threshold.
export const SIZE = 64

function hashLattice(period, seed) {
  const out = new Float32Array(period ** 3 * 3)
  let s = seed
  for (let i = 0; i < out.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) | 0
    out[i] = (s >>> 8) / 16777216
  }
  return out
}

function valueNoise(period, seed) {
  const g = hashLattice(period, seed)
  const at = (x, y, z) => g[((z % period) * period * period + (y % period) * period + (x % period)) * 3]
  const mix = (a, b, t) => a + (b - a) * t
  return (x, y, z) => {
    x *= period; y *= period; z *= period
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
    let u = x - i, v = y - j, w = z - k
    u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); w *= w * (3 - 2 * w)
    return mix(
      mix(mix(at(i, j, k), at(i + 1, j, k), u), mix(at(i, j + 1, k), at(i + 1, j + 1, k), u), v),
      mix(mix(at(i, j, k + 1), at(i + 1, j, k + 1), u), mix(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), u), v), w)
  }
}

function billows(period, seed) {
  const g = hashLattice(period, seed)
  return (x, y, z) => {
    x *= period; y *= period; z *= period
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
    let best = 9
    for (let c = k - 1; c <= k + 1; c++)
      for (let b = j - 1; b <= j + 1; b++)
        for (let a = i - 1; a <= i + 1; a++) {
          const n = (((c + period) % period) * period * period + ((b + period) % period) * period + ((a + period) % period)) * 3
          const dx = a + g[n] - x, dy = b + g[n + 1] - y, dz = c + g[n + 2] - z
          const d = dx * dx + dy * dy + dz * dz
          if (d < best) best = d
        }
    return 1 - Math.min(Math.sqrt(best), 1)
  }
}

function equalise(field) {
  const BINS = 2048
  let lo = Infinity, hi = -Infinity
  for (const v of field) { if (v < lo) lo = v; if (v > hi) hi = v }
  const scale = (BINS - 1) / (hi - lo)
  const rank = new Float32Array(BINS)
  for (const v of field) rank[((v - lo) * scale) | 0]++
  for (let i = 1; i < BINS; i++) rank[i] += rank[i - 1]
  return (v) => (rank[((v - lo) * scale) | 0] / field.length) * 255
}

export function buildNoise() {
  const n = SIZE ** 3
  const shape = new Float32Array(n), detail = new Float32Array(n)
  const v4 = valueNoise(4, 11), v8 = valueNoise(8, 23), v16 = valueNoise(16, 5)
  const b4 = billows(4, 7), b8 = billows(8, 41), b16 = billows(16, 97)
  let p = 0
  for (let z = 0; z < SIZE; z++)
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++, p++) {
        const a = x / SIZE, b = y / SIZE, c = z / SIZE
        const m = b8(a, b, c)
        shape[p] = v4(a, b, c) * 0.5 + v8(a, b, c) * 0.2 + b4(a, b, c) * 0.55 + m * 0.25
        detail[p] = m * 0.4 + b16(a, b, c) * 0.5 + v16(a, b, c) * 0.2
      }
  const es = equalise(shape), ed = equalise(detail)
  const out = new Uint8Array(n * 2)
  for (let i = 0; i < n; i++) { out[i * 2] = es(shape[i]); out[i * 2 + 1] = ed(detail[i]) }
  return out
}

export const TAU = Math.PI * 2
export const RAD = Math.PI / 180
export const clamp = (v, lo = 0, hi = 1) => Math.min(Math.max(v, lo), hi)
export const lerp = (a, b, t) => a + (b - a) * t
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
/** Share of the way to go this frame, whatever the frame rate. */
export const ease = (dt, speed) => 1 - Math.exp(-dt * speed)
/** Wraps an angle to -PI..PI. */
export const wrap = (a) => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l] }

// 4x4 matrices, column-major as WebGL wants them.
export function multiply(a, b) {
  const o = new Float32Array(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return o
}

/** shift moves the picture on screen without tilting anything, like a lens shift. */
export function perspective(fovY, aspect, near, far, shiftX = 0, shiftY = 0) {
  const f = 1 / Math.tan(fovY / 2)
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    -shiftX, -shiftY, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ])
}

export function viewMatrix(eye, forward, up = [0, 1, 0]) {
  const r = unit(cross(forward, up)), u = cross(r, forward)
  return new Float32Array([
    r[0], u[0], -forward[0], 0,
    r[1], u[1], -forward[1], 0,
    r[2], u[2], -forward[2], 0,
    -dot(r, eye), -dot(u, eye), dot(forward, eye), 1,
  ])
}

export function invert(m) {
  const o = new Float32Array(16)
  const [a, b, c, d, e, f, g, h, i, j, k, l, p, q, r, s] = m
  const t0 = a * f - b * e, t1 = a * g - c * e, t2 = a * h - d * e, t3 = b * g - c * f, t4 = b * h - d * f, t5 = c * h - d * g
  const u0 = i * q - j * p, u1 = i * r - k * p, u2 = i * s - l * p, u3 = j * r - k * q, u4 = j * s - l * q, u5 = k * s - l * r
  const n = 1 / (t0 * u5 - t1 * u4 + t2 * u3 + t3 * u2 - t4 * u1 + t5 * u0)
  o[0] = (f * u5 - g * u4 + h * u3) * n; o[1] = (c * u4 - b * u5 - d * u3) * n
  o[2] = (q * t5 - r * t4 + s * t3) * n; o[3] = (k * t4 - j * t5 - l * t3) * n
  o[4] = (g * u2 - e * u5 - h * u1) * n; o[5] = (a * u5 - c * u2 + d * u1) * n
  o[6] = (r * t2 - p * t5 - s * t1) * n; o[7] = (i * t5 - k * t2 + l * t1) * n
  o[8] = (e * u4 - f * u2 + h * u0) * n; o[9] = (b * u2 - a * u4 - d * u0) * n
  o[10] = (p * t4 - q * t2 + s * t0) * n; o[11] = (j * t2 - i * t4 - l * t0) * n
  o[12] = (f * u1 - e * u3 - g * u0) * n; o[13] = (a * u3 - b * u1 + c * u0) * n
  o[14] = (q * t1 - p * t3 - r * t0) * n; o[15] = (i * t3 - j * t1 + k * t0) * n
  return o
}

export function project(m, [x, y, z]) {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15]
  return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, w]
}

/** The direction a point on screen looks in, given an inverted lens-and-rotation matrix. */
export function unproject(m, x, y) {
  const at = (r) => m[r] * x + m[4 + r] * y + m[8 + r] + m[12 + r]
  const w = at(3)
  return unit([at(0) / w, at(1) / w, at(2) / w])
}

/** The six planes of what a camera can see, for skipping what it cannot. */
export function frustum(m) {
  const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]]
  const w = row(3)
  return [0, 1, 2].flatMap((i) => { const r = row(i); return [w.map((v, k) => v + r[k]), w.map((v, k) => v - r[k])] })
}
export function boxVisible(planes, x0, y0, z0, x1, y1, z1) {
  for (const [a, b, c, d] of planes)
    if (a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z1 : z0) + d < 0) return false
  return true
}

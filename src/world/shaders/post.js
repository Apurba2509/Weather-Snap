import { HEAD } from '../glsl.js'

export const DOWN_F = `${HEAD}
uniform sampler2D uFrom;
uniform vec2 uStep;
uniform float uFirst;
out vec4 o;
vec3 at(vec2 uv) { return min(textureLod(uFrom, uv, 0.0).rgb, vec3(24.0)); }
vec3 calm(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b)) * uFirst); }
void main() {
  vec2 uv = gl_FragCoord.xy * uStep * 2.0, d = uStep;
  vec3 c = calm(at(uv)) * 0.25;
  c += (calm(at(uv + d * vec2(-1.0, -1.0))) + calm(at(uv + d * vec2(1.0, -1.0))) + calm(at(uv + d * vec2(-1.0, 1.0))) + calm(at(uv + d))) * 0.125;
  c += (calm(at(uv + d * vec2(-2.0, 0.0))) + calm(at(uv + d * vec2(2.0, 0.0))) + calm(at(uv + d * vec2(0.0, -2.0))) + calm(at(uv + d * vec2(0.0, 2.0)))) * 0.0625;
  o = vec4(c, 1.0);
}`

export const UP_F = `${HEAD}
uniform sampler2D uFrom;
uniform vec2 uStep;
uniform float uGain;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy * uStep * 0.5, d = uStep;
  vec3 c = textureLod(uFrom, uv, 0.0).rgb * 0.25;
  c += (textureLod(uFrom, uv + vec2(d.x, 0.0), 0.0).rgb + textureLod(uFrom, uv - vec2(d.x, 0.0), 0.0).rgb + textureLod(uFrom, uv + vec2(0.0, d.y), 0.0).rgb + textureLod(uFrom, uv - vec2(0.0, d.y), 0.0).rgb) * 0.125;
  c += (textureLod(uFrom, uv + d, 0.0).rgb + textureLod(uFrom, uv - d, 0.0).rgb + textureLod(uFrom, uv + d * vec2(1.0, -1.0), 0.0).rgb + textureLod(uFrom, uv + d * vec2(-1.0, 1.0), 0.0).rgb) * 0.0625;
  o = vec4(c * uGain, 1.0);
}`

export const FINAL_F = `${HEAD}
uniform sampler2D uScene, uBloom;
uniform sampler3D uNoise;
uniform vec2 uRes, uEyeAt;                           // uEyeAt: where a flight is heading, on screen
uniform float uTime, uRain, uSnow, uSlant, uFlash, uNight, uWarp, uGlowing, uBright, uShimmer, uGround;
uniform vec4 uShock;                                 // x, y, radius, strength
uniform vec3 uAmbient, uKey, uHorizonC;
out vec4 o;
float hash1(float n) { return fract(sin(n) * 43758.5453); }
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

/** Beads of water on the lens: xy = slope of the surface, z = how much is covered. */
vec3 beads(vec2 q, float t, float amount) {
  vec3 r = vec3(0.0);
  vec2 g = q * 17.0, id = floor(g);
  float n = hash2(id);
  vec2 at = vec2(hash2(id + 2.7), hash2(id + 8.3)) * 0.6 + 0.2;
  float life = fract(t * 0.05 + n * 7.0);
  float size = (0.07 + 0.17 * hash2(id + 4.4)) * smoothstep(0.0, 0.05, life) * smoothstep(1.0, 0.6, life) * step(1.0 - amount * 0.42, n);
  vec2 d = fract(g) - at;
  float m = smoothstep(size, size * 0.6, length(d)) * step(0.01, size);
  r += vec3(d / max(size, 0.01) * m, m);
  g = q * vec2(5.5, 1.6);
  id.x = floor(g.x);
  float col = hash1(id.x * 1.37);
  g.y += t * (0.12 + 0.2 * col) + col * 9.0;
  id.y = floor(g.y);
  n = hash2(id + 0.5);
  if (n > 1.0 - amount * 0.5) {
    vec2 f = fract(g) - vec2(0.5, 0.0);
    float x = (hash2(id + 6.1) - 0.5) * 0.5 + sin(q.y * 14.0 + n * 40.0) * 0.045;
    float y = 0.25 + 0.2 * sin(t * (0.6 + n) + n * 20.0);
    d = (f - vec2(x, y)) / vec2(5.5, 1.6);
    float rad = 0.014 + 0.010 * n;
    m = smoothstep(rad, rad * 0.65, length(d * vec2(1.0, 0.8)));
    r += vec3(d / rad * m, m) * (1.0 - r.z);
    float trail = smoothstep(rad * 0.55, rad * 0.2, abs(d.x)) * step(y, f.y) * smoothstep(1.0, y, f.y);
    r += vec3(d.x / rad * trail * 0.8, 0.0, trail * 0.5) * (1.0 - r.z);
  }
  return r;
}

/** Leaves the picture alone until it gets bright, then rolls off like film. */
vec3 film(vec3 c) {
  vec3 k = max(c - 0.62, 0.0);
  vec3 s = mix(c, 0.62 + 0.38 * (1.0 - exp(-k / 0.52)), step(0.62, c));
  float over = clamp((max(c.r, max(c.g, c.b)) - 1.6) * 0.16, 0.0, 0.55);
  return mix(s, vec3(max(s.r, max(s.g, s.b))), over);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float asp = uRes.x / uRes.y;
  vec2 q = vec2(uv.x * asp, uv.y);
  vec3 b = vec3(0.0);
  if (uRain > 0.02) b = beads(q, uTime, uRain) * smoothstep(0.0, 0.25, uRain) * smoothstep(0.30, 0.46, uv.y);
  vec2 at = uv - b.xy * vec2(1.0 / asp, 1.0) * 0.07;
  if (uShock.w > 0.0) {
    vec2 off = (uv - uShock.xy) * vec2(asp, 1.0);
    float ring = length(off) - uShock.z;
    at -= off / max(length(off), 0.001) * exp(-ring * ring * 260.0) * uShock.w * 0.03;
  }
  if (uShimmer > 0.0) {
    // Hot air rising off the city.
    float low = exp(-pow((uv.y - uGround) * 7.0, 2.0));
    at.x += (textureLod(uNoise, vec3(q * vec2(1.6, 0.9) - vec2(0.0, uTime * 0.05), uTime * 0.03), 0.0).r - 0.5) * 0.0042 * uShimmer * low;
  }
  vec3 c = vec3(0.0);
  float hidden = 0.0;
  if (uWarp > 0.002) {
    float grain = hash2(gl_FragCoord.xy);
    for (float i = 0.0; i < 10.0; i++) {
      float zoom = 1.0 - uWarp * (0.12 + 0.5 * (i + grain) / 10.0);
      c += texture(uScene, clamp(uEyeAt + (at - uEyeAt) * zoom, 0.001, 0.999)).rgb * 0.1;
    }
    vec2 dir = (uv - uEyeAt) * vec2(asp, 1.0);
    float r = length(dir), spin = atan(dir.y, dir.x);
    float mist = textureLod(uNoise, vec3(spin * 0.477, 0.09 / (r + 0.06) + uTime * 0.7, 0.3), 0.0).r;
    mist = mix(0.5, mist, smoothstep(0.03, 0.4, r));
    vec3 vapour = min(uAmbient * 0.9 + uKey * 0.3 + uHorizonC * 0.15 + vec3(0.030, 0.040, 0.075), vec3(0.9)) * (0.55 + 0.6 * mist);
    hidden = smoothstep(0.2, 0.85, uWarp + (mist - 0.5) * 1.4 * uWarp * (1.0 - uWarp));
    c = mix(c, vapour, hidden);
  } else {
    c = texture(uScene, clamp(at, 0.0005, 0.9995)).rgb;
  }
  c = mix(c, texture(uBloom, at).rgb, uGlowing * (1.0 - hidden));
  c *= 1.0 + b.z * (0.18 * b.y + 0.06);
  c += b.z * smoothstep(0.45, 0.8, dot(b.xy, vec2(-0.5, 0.75))) * 0.2 * (1.0 - 0.6 * uNight);

  if (uRain > 0.01) {
    float s = 0.0;
    for (float i = 0.0; i < 3.0; i++) {
      vec2 g = vec2(q.x + q.y * uSlant, q.y) * vec2(38.0 + 30.0 * i, 2.2 + i * 0.9);
      float col = floor(g.x);
      g.y += uTime * (6.5 - i) + hash1(col + i * 31.0) * 20.0;
      float on = step(1.0 - uRain * 0.7, hash2(vec2(col, floor(g.y)) + i));
      s += on * smoothstep(0.14, 0.0, abs(fract(g.x) - 0.5)) * smoothstep(0.0, 0.5, fract(g.y)) * smoothstep(1.0, 0.75, fract(g.y)) * (0.15 - 0.03 * i);
    }
    s *= mix(0.25, 1.0, smoothstep(0.16, 0.42, uv.y));
    c += s * (0.16 + 0.62 * sqrt(max(uAmbient, uKey * 0.3))) + s * uFlash * 0.4;
  }
  if (uSnow > 0.01) {
    float s = 0.0;
    for (float i = 0.0; i < 6.0; i++) {
      float k = 5.0 + i * 4.5;
      vec2 g = vec2(q.x + q.y * uSlant * 1.4, q.y) * k;
      g += vec2(sin(uTime * 0.5 + i * 2.0 + g.y * 0.35) * 0.35, uTime * (1.5 + 0.15 * i));
      vec2 id = floor(g);
      float n = hash2(id + i * 13.0);
      vec2 p = vec2(hash2(id + 1.9), hash2(id + 5.3)) * 0.6 + 0.2;
      float soft = i < 1.0 ? 0.2 : 0.11;
      s += step(1.0 - (0.2 + 0.6 * uSnow), n) * smoothstep(soft, i < 1.0 ? 0.0 : 0.04, length(fract(g) - p)) * (i < 1.0 ? 0.3 : 0.85 - 0.08 * i);
    }
    s *= mix(0.22, 1.0, smoothstep(0.14, 0.4, uv.y));
    c = mix(c, min(uAmbient * 0.8 + 0.28, vec3(1.0)), clamp(s, 0.0, 0.9));
  }
  c *= uBright;
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.42;
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(grey), c, 1.10), 0.0);
  c = pow(film(c), vec3(1.0 / 2.2));
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
  o = vec4(c + (hash2(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 110.0, 1.0);
}`

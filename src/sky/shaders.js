// Three passes: clouds (low resolution, ray-marched), scene, then lens.
// "p" space everywhere: x spans -aspect..aspect, y is 0 at the horizon, 2 = full height.

export const VERTEX = `#version 300 es
void main() {
  vec2 v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0);
}`

const HEAD = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform vec2 uRes;
uniform float uTime, uHorizon;
uniform vec2 uDrift;
uniform sampler3D uNoise;
uniform vec3 uLight, uAmbient;
uniform vec2 uSun, uPan;
float hash(float n) { return fract(sin(n) * 43758.5453); }
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 toP(vec2 frag) { return (frag / uRes - vec2(0.5, uHorizon)) * vec2(uRes.x / uRes.y, 1.0) * 2.0; }
`

export const CLOUDS = `${HEAD}
uniform float uCover, uStorm, uFlash, uFrame, uSteps;
uniform vec2 uBolt;
uniform vec3 uTouch;
layout(location = 0) out vec4 oBack;
layout(location = 1) out vec4 oFront;
const float LO = 1.0, HI = 2.3;

float relief, parted;
float density(vec3 q, float fine) {
  float h = (q.y - LO) / (HI - LO);
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 s = q * vec3(0.105, 0.17, 0.105) + vec3(uDrift.x, 0.0, uDrift.y);
  float base = textureLod(uNoise, s, 0.0).r;
  relief = base;
  float dome = smoothstep(0.0, 0.12, h) * smoothstep(1.0, mix(0.25, 0.7, uCover), h);
  float d = base * mix(dome, 1.0, 0.25) - (1.0 - uCover * 0.98);
  d -= parted * 0.22;
  if (d <= 0.0) return 0.0;
  if (fine <= 0.0) return clamp(d * dome * 5.0, 0.0, 1.0);
  float e = textureLod(uNoise, s * 4.3 + vec3(0.0, -uTime * 0.004, 0.0), 0.0).g;
  d -= (1.0 - e) * fine * (0.34 - 0.18 * uCover);
  return clamp(d * dome * 5.0, 0.0, 1.0);
}

void main() {
  oBack = oFront = vec4(0.0);
  vec2 p = toP(gl_FragCoord.xy) + uPan * 0.5;
  if (p.y < 0.035 || uCover < 0.02) return;
  // Clouds open up around the pointer.
  vec2 away = p - uTouch.xy;
  parted = uTouch.z * exp(-dot(away, away) * (3.0 + 5.0 * textureLod(uNoise, vec3(p * 0.5, uTime * 0.02), 0.0).r));
  vec3 ray = vec3(p, 1.5);
  float len = length(ray);
  float t0 = LO / p.y, t1 = min(HI / p.y, t0 + 14.0);
  float dt = (t1 - t0) / uSteps;
  // Unpatterned, so what noise remains reads as grain and filters away.
  float jitter = fract(hash2(gl_FragCoord.xy * 0.731) + uFrame * 0.61803);
  vec3 sun = normalize(vec3(uSun.x, max(uSun.y, 0.16), 1.5));
  float mu = dot(ray / len, sun);
  float phase = 0.62 + 0.9 * pow(max(mu, 0.0), 6.0) + 2.2 * pow(max(mu, 0.0), 40.0);
  vec4 acc = vec4(0.0);
  vec4 front = vec4(0.0);
  bool past = false;
  float t = t0 + dt * jitter;
  for (float i = 0.0; i < uSteps; i++) {
    if (!past && t > 2.45) { front = acc; past = true; }
    vec3 q = ray * t;
    float d = density(q, 1.0);
    if (d > 0.01) {
      float belly = mix(1.45, 0.4, relief);
      float shade = density(q + sun * 0.14, 1.0) + density(q + sun * 0.36, 0.0) * 0.9 * 1.6 + density(q + sun * 0.8, 0.0) * 2.4;
      float beer = exp(-shade * (0.75 + uStorm)) ;
      float powder = 1.0 - 0.55 * exp(-d * 5.0);
      float h = clamp((q.y - LO) / (HI - LO), 0.0, 1.0);
      vec3 c = uLight * beer * phase * powder + uAmbient * mix(0.42, 0.95, h) * mix(1.0, belly, uCover) * (1.0 - 0.45 * uStorm);
      c += vec3(0.75, 0.82, 1.0) * uFlash * exp(-length(q.xz / q.z - vec2(uBolt.x / 1.5, 1.0)) * 2.2) * 2.2;
      float a = 1.0 - exp(-d * dt * len * 2.6 * (1.0 - parted * 0.8));
      a *= exp(-max(t - 7.0, 0.0) * 0.11);
      acc += vec4(c * a, a) * (1.0 - acc.a);
      if (acc.a > 0.985) break;
    }
    t += dt;
  }
  if (!past) front = acc;
  // Everything behind the numerals = total minus the part in front of them.
  vec4 back = front.a > 0.98 ? acc : vec4((acc - front) / max(1.0 - front.a, 0.02));
  float haze = smoothstep(0.035, 0.2, p.y);
  oBack = vec4(sqrt(clamp(back.rgb * haze, 0.0, 1.0)), clamp(back.a * haze, 0.0, 1.0));
  oFront = vec4(sqrt(clamp(front.rgb * haze, 0.0, 1.0)), clamp(front.a * haze, 0.0, 1.0));
}`

export const SCENE = `${HEAD}
uniform sampler2D uBack, uFront, uDigits;
uniform vec3 uZenith, uMid, uHorizonC, uGlow, uHeat;
uniform vec3 uMoon;
uniform vec4 uBox;
uniform float uNight, uCover, uHigh, uFog, uWhite, uFlash, uStrike, uHit, uSunUp, uGloom;
uniform vec2 uBolt;
out vec4 o;

float n2(vec2 q) { return textureLod(uNoise, vec3(q, 0.37), 0.0).r; }

// Smooth cubic upsampling, with the edges broken up by fine noise so clouds
// keep crisp, curling outlines at any screen size.
vec2 fray(vec2 uv, vec2 p) {
  vec2 q = vec2(p.x, p.y * 1.6) / (0.45 + max(p.y, 0.0)) + uDrift * 6.0;
  vec2 a = textureLod(uNoise, vec3(q * 1.3, 0.37), 0.0).rg;
  vec2 b = textureLod(uNoise, vec3(q * 3.1, 0.61), 0.0).rg;
  return uv + (a - 0.5 + (b - 0.5) * 0.6) * vec2(0.0045, 0.0065);
}

vec4 cloud(sampler2D t, vec2 uv) {
  vec2 size = vec2(textureSize(t, 0));
  vec2 st = uv * size - 0.5, i = floor(st), f = st - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3;
  vec2 lo = (i - 0.5 + w1 / a) / size, hi = (i + 1.5 + w3 / b) / size;
  vec4 soft = (texture(t, lo) * a.x + texture(t, vec2(hi.x, lo.y)) * b.x) * a.y
            + (texture(t, vec2(lo.x, hi.y)) * a.x + texture(t, hi) * b.x) * b.y;
  return clamp(mix(soft, texture(t, uv), 0.6), 0.0, 1.0);
}

vec3 sky(vec2 p) {
  float y = clamp(p.y / 1.35, 0.0, 1.0);
  vec3 c = mix(uHorizonC, uMid, smoothstep(0.0, 0.42, y));
  c = mix(c, uZenith, smoothstep(0.25, 1.0, y));
  float d = length((p - uSun) * vec2(0.75, 1.0));
  float open = 1.0 - 0.8 * uGloom;
  c += uGlow * (exp(-d * 2.6) * 0.42 + exp(-d * 9.0) * 0.55) * open * (1.0 - uNight);
  return c;
}

vec3 stars(vec2 p) {
  vec3 c = vec3(0.0);
  for (float k = 0.0; k < 2.0; k++) {
    vec2 g = p * (26.0 + 30.0 * k) + k * 17.0 + vec2(uTime * 0.004, 0.0);
    vec2 id = floor(g);
    float r = hash2(id);
    if (r > 0.80) {
      vec2 at = vec2(hash2(id + 3.1), hash2(id + 7.7)) * 0.7 + 0.15;
      float m = pow((r - 0.80) / 0.20, 4.0);
      float tw = 0.75 + 0.25 * sin(uTime * (1.0 + r * 3.0) + r * 90.0);
      c += mix(vec3(0.7, 0.82, 1.0), vec3(1.0, 0.86, 0.7), hash2(id + 1.3)) * smoothstep(0.10 + 0.08 * m, 0.0, length(fract(g) - at)) * (0.25 + 2.2 * m) * tw;
    }
  }
  float band = exp(-pow((p.y - 0.75 - p.x * 0.45) * 2.2, 2.0));
  c += vec3(0.16, 0.2, 0.36) * band * pow(n2(p * 0.35), 2.0) * 0.45;
  return c;
}

vec4 moon(vec2 p) {
  vec2 q = (p - uMoon.xy) / 0.085;
  float r = length(q);
  float ang = uMoon.z * 6.28318;
  float full = 0.5 - 0.5 * cos(ang);
  vec3 halo = vec3(0.55, 0.68, 1.0) * exp(-r * 0.55) * 0.35 * full;
  if (r > 1.05) return vec4(halo, 0.0);
  vec3 n = vec3(q, sqrt(max(1.0 - r * r, 0.0)));
  float lit = smoothstep(-0.05, 0.25, dot(n, vec3(sin(ang), 0.0, -cos(ang))));
  float mare = 0.62 + 0.38 * smoothstep(0.25, 0.7, n2(q * 0.09 + 0.3));
  return vec4(halo + vec3(1.0, 0.96, 0.88) * lit * mare, smoothstep(1.05, 0.95, r));
}

float ridge(float x, float k) {
  float s = 0.05 + 0.035 * k;
  float h = n2(vec2(x * s + k * 0.31, 0.11 + k * 0.2)) * 0.7 + n2(vec2(x * s * 3.0, 0.6 + k * 0.1)) * 0.22;
  return h + n2(vec2(x * s * 11.0, k * 0.27)) * 0.06;
}

float numeral(vec2 at) {
  vec2 q = (at - uBox.xy) / uBox.zw * 0.5 + 0.5;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) return 0.0;
  return textureLod(uDigits, vec2(q.x, 1.0 - q.y), 0.0).r;
}

float wander(float y, float seed) {
  float x = 0.0;
  for (float k = 1.0; k < 6.0; k++) {
    float f = y * 3.0 * exp2(k) + seed;
    x += (mix(hash(floor(f) + k * 9.0), hash(floor(f) + 1.0 + k * 9.0), fract(f)) - 0.5) * 0.4 / exp2(k * 0.8);
  }
  return x;
}

// The channel always passes through its target; forks split off on the way.
float bolt(vec2 p) {
  float seed = uStrike * 7.0, end = uBolt.y;
  float path = uBolt.x + wander(p.y, seed) - wander(end, seed);
  float d = abs(p.x - path);
  float light = (0.0032 / (d + 0.0008) + exp(-d * 14.0) * 0.32) * smoothstep(end - 0.012, end + 0.012, p.y);
  for (float k = 1.0; k < 4.0; k++) {
    float root = end + (1.4 - end) * (0.2 + 0.22 * k);
    float down = root - p.y;
    float side = mod(k, 2.0) * 2.0 - 1.0;
    float fork = uBolt.x + wander(root, seed) - wander(end, seed) + side * down * 0.75 + wander(p.y, seed + k * 5.0) - wander(root, seed + k * 5.0);
    light += 0.0011 / (abs(p.x - fork) + 0.0009) * step(0.0, down) * smoothstep(0.42, 0.05, down);
  }
  return light;
}

// Premultiplied, nearest ridge first, so hidden ones are never computed.
vec4 hills(vec2 p) {
  vec4 land = vec4(0.0);
  if (p.y > 0.34) return land;
  for (float i = 3.0; i >= 0.0; i--) {
    float near = i / 3.0;
    float x = p.x + uPan.x * (1.0 + i * 0.9) + i * 3.7;
    float amp = mix(0.26, 0.13, near);
    float top = mix(0.02, -0.17, near) + amp * ridge(x, i);
    if (i > 1.5) top += (hash(floor(x * mix(90.0, 130.0, near - 0.6))) * 0.5 + 0.5) * 0.013 * (0.3 + n2(vec2(x * 0.7, 0.8)));
    float edge = smoothstep(-0.0025, 0.0025, top - p.y);
    if (edge <= 0.0) continue;
    float depth = top - p.y;
    vec3 rock = mix(vec3(0.10, 0.17, 0.22), vec3(0.012, 0.035, 0.034), near) * (uAmbient * 1.1 + uLight * 0.22 + 0.015);
    rock *= (0.75 + 0.5 * n2(vec2(x * 1.3, depth * 3.0 + i * 0.4))) * mix(1.0, exp(-depth * 1.6), near);
    if (uWhite > 0.01) {
      // Snow lies along the crests and thins out downhill in fine streaks,
      // lighter on the wooded ridges, just a dusting on the nearest.
      float streak = n2(vec2(x * 5.0, depth * 7.0 + i)) * 0.45 + n2(vec2(x * 19.0, depth * 17.0 + i)) * 0.55;
      float reach = mix(0.24, 0.05, near);
      float cap = uWhite * mix(0.95, 0.07, smoothstep(0.3, 1.0, near)) * smoothstep(1.1, 0.1, depth / reach + (streak - 0.5) * 0.9);
      vec3 snow = uAmbient * 0.8 + uLight * 0.32;
      snow = mix(snow, vec3(dot(snow, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.95, 1.0, 1.08), 0.5);
      rock = mix(rock, snow, cap);
    }
    float air = (1.0 - near) * mix(0.62, 0.95, uFog) + near * uFog * 0.14 * exp(-depth * 6.0);
    rock = mix(rock, uHorizonC * mix(0.86, 1.0, uFog), clamp(air - depth * 0.7, 0.0, 1.0));
    if (i > 0.5 && i < 2.5 && uNight > 0.05) {
      vec2 g = vec2(x, p.y) * vec2(120.0, 170.0);
      vec2 id = floor(g);
      float on = step(0.9, hash2(id + i * 5.0)) * smoothstep(0.35, 0.8, n2(vec2(x * 0.4, 0.7 + i * 0.1 + p.y * 1.5)));
      rock += vec3(1.0, 0.62, 0.26) * on * smoothstep(0.42, 0.0, length(fract(g) - 0.5)) * uNight * 1.1 * smoothstep(0.0, 0.02, depth) * (1.0 - uFog);
    }
    rock += vec3(0.1, 0.12, 0.18) * uFlash * (1.0 - near);
    land += vec4(rock * edge, edge) * (1.0 - land.a);
    if (land.a > 0.995) break;
  }
  return land;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = toP(gl_FragCoord.xy);
  vec4 land = hills(p);
  if (land.a > 0.995) { o = vec4(sqrt(clamp(land.rgb, 0.0, 1.0)), 1.0); return; }
  vec2 far = p + uPan * 0.25;
  vec3 c = sky(far);

  if (uNight > 0.01 && p.y > 0.0) {
    vec4 m = moon(far);
    c += stars(far) * uNight * (1.0 - m.a) * smoothstep(0.0, 0.5, p.y) * (1.0 - uGloom);
    c = mix(c, c * (1.0 - m.a), uNight) + m.rgb * (0.25 + 0.75 * uNight) * (1.0 - 0.75 * uGloom);
  }
  float sd = length(far - uSun);
  c += (smoothstep(0.075, 0.066, sd) * 3.0 + exp(-sd * 24.0)) * uGlow * uSunUp * (1.0 - 0.9 * uGloom);

  if (p.y > 0.02) {
    // Thin ice cloud, far above everything else.
    vec2 h = far.xy / (far.y + 0.25);
    vec2 q = vec2(h.x * 0.10, 0.22 / (far.y + 0.25)) + uDrift * 0.3;
    float wisp = n2(q * vec2(1.0, 2.6) + n2(q * 1.7) * 0.12) * 0.65 + n2(q * vec2(3.0, 9.0)) * 0.35;
    c = mix(c, uLight * 0.62 + uAmbient * 0.6, smoothstep(0.45, 1.0, wisp) * uHigh * 0.55 * smoothstep(0.02, 0.35, p.y));
  }

  vec2 frayed = fray(uv, p);
  vec4 back = uCover > 0.02 ? cloud(uBack, frayed) : vec4(0.0);
  c = c * (1.0 - back.a) + back.rgb * back.rgb;
  if (uFlash > 0.01 && uHit < 0.5) c += vec3(0.8, 0.85, 1.0) * bolt(p) * uFlash * 1.6;

  // The numerals: a slab of solid colour standing in the valley. Its sides
  // recede towards the vanishing point on the horizon, as a building's would.
  vec2 dp = p + uPan;
  vec2 duv = (dp - uBox.xy) / uBox.zw * 0.5 + 0.5;
  float face = numeral(dp), solid = face;
  vec3 tint = mix(vec3(1.0), uLight / max(max(uLight.r, uLight.g), max(uLight.b, 0.01)), 0.3) * mix(1.0, 0.82, uNight);
  if (all(greaterThan(duv, vec2(-0.1))) && all(lessThan(duv, vec2(1.1)))) {
    vec2 vanish = vec2(uPan.x * 16.0, 0.02 - uPan.y * 10.0);
    float side = 0.0, depth = 0.0;
    bool close = textureLod(uDigits, clamp(vec2(duv.x, 1.0 - duv.y), 0.0, 1.0), 8.0).r > 0.0;
    for (float i = 1.0; i <= 14.0 && close && face < 0.99; i++) {
      float m = numeral(vanish + (dp - vanish) * (1.0 + i * 0.0085));
      if (m > side) { side = m; depth = i / 14.0; }
    }
    vec3 flank = uHeat * uHeat * tint * mix(0.42, 0.24, depth) + uAmbient * 0.07;
    c = mix(c, mix(flank, uHorizonC, 0.05 + uFog * 0.3), side);
    solid = max(face, side);
    float up = clamp(duv.y, 0.0, 1.0);
    vec3 body = uHeat * tint * (0.80 + 0.24 * up);
    // Shadows of passing cloud slide over the face.
    body *= 1.0 - 0.2 * smoothstep(0.35, 0.8, n2(dp * 0.16 + uDrift * 1.5)) * uCover * (1.0 - uGloom);
    body += vec3(0.5, 0.55, 0.7) * uFlash * 0.35;
    body = mix(body, uHorizonC, uFog * 0.4 * (1.0 - up));
    c = mix(c, body, face);
  }

  vec4 front = p.y > 0.4 && uCover > 0.02 ? cloud(uFront, frayed) : vec4(0.0);
  // Cloud may veil the reading but never hide it.
  float k = 1.0 - solid * 0.88;
  c = c * (1.0 - front.a * k) + front.rgb * front.rgb * k;

  c = mix(c, uHorizonC * 1.02, uFog * 0.82 * exp(-max(p.y, 0.0) * 2.0));

  if (uFlash > 0.01 && uHit > 0.5) {
    float near = length(p - uBolt);
    c *= 1.0 - 0.45 * uFlash;
    c += vec3(0.72, 0.8, 1.0) * uFlash * (bolt(p) * 2.0 + exp(-near * 5.0) * 0.9 + 0.012 / (near + 0.01));
  }
  c = c * (1.0 - land.a) + land.rgb;
  o = vec4(sqrt(clamp(c, 0.0, 1.0)), 1.0);
}`

export const LENS = `${HEAD}
uniform sampler2D uScene;
uniform float uRain, uSnow, uSlant, uFlash, uNight, uWarp;
uniform vec4 uShock;
out vec4 o;

// Beads of water: xy = surface slope, z = coverage.
vec3 beads(vec2 q, float t, float amount) {
  vec3 r = vec3(0.0);
  vec2 g = q * 17.0;
  vec2 id = floor(g);
  float n = hash2(id);
  vec2 at = vec2(hash2(id + 2.7), hash2(id + 8.3)) * 0.6 + 0.2;
  float life = fract(t * 0.05 + n * 7.0);
  float size = (0.08 + 0.2 * hash2(id + 4.4)) * smoothstep(0.0, 0.05, life) * smoothstep(1.0, 0.6, life) * step(1.0 - amount * 0.55, n);
  vec2 d = fract(g) - at;
  float m = smoothstep(size, size * 0.6, length(d)) * step(0.01, size);
  r += vec3(d / max(size, 0.01) * m, m);

  g = q * vec2(5.5, 1.6);
  id.x = floor(g.x);
  float col = hash(id.x * 1.37);
  g.y += t * (0.12 + 0.2 * col) + col * 9.0;
  id.y = floor(g.y);
  n = hash2(id + 0.5);
  if (n > 1.0 - amount * 0.6) {
    vec2 f = fract(g) - vec2(0.5, 0.0);
    float x = (hash2(id + 6.1) - 0.5) * 0.5 + sin(q.y * 14.0 + n * 40.0) * 0.045;
    float y = 0.25 + 0.2 * sin(t * (0.6 + n) + n * 20.0);
    d = (f - vec2(x, y)) / vec2(5.5, 1.6);
    float rad = 0.017 + 0.012 * n;
    m = smoothstep(rad, rad * 0.65, length(d * vec2(1.0, 0.8)));
    r += vec3(d / rad * m, m) * (1.0 - r.z);
    float trail = smoothstep(rad * 0.55, rad * 0.2, abs(d.x)) * step(y, f.y) * smoothstep(1.0, y, f.y);
    r += vec3(d.x / rad * trail * 0.8, 0.0, trail * 0.5) * (1.0 - r.z);
  }
  return r;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float asp = uRes.x / uRes.y;
  vec2 q = vec2(uv.x * asp, uv.y);
  vec3 b = vec3(0.0);
  if (uRain > 0.02) b = beads(q, uTime, uRain) * smoothstep(uHorizon - 0.12, uHorizon, uv.y) * smoothstep(0.0, 0.25, uRain);
  vec2 at = uv - b.xy * vec2(1.0 / asp, 1.0) * 0.075;
  // A strike sends a pressure wave across the picture.
  if (uShock.w > 0.0) {
    vec2 off = (uv - uShock.xy) * vec2(asp, 1.0);
    float ring = length(off) - uShock.z;
    at -= off / max(length(off), 0.001) * exp(-ring * ring * 260.0) * uShock.w * 0.035;
  }
  vec3 c = vec3(0.0);
  if (uWarp > 0.002) {
    // Flying to another city: the world rushes past the edges.
    vec2 eye = vec2(0.5, uHorizon + 0.2);
    float grain = hash2(gl_FragCoord.xy);
    for (float i = 0.0; i < 10.0; i++) {
      float zoom = 1.0 - uWarp * (0.25 + 0.5 * (i + grain) / 10.0);
      vec3 t = texture(uScene, clamp(eye + (at - eye) * zoom, 0.001, 0.999)).rgb;
      c += t * t * 0.1;
    }
    vec2 dir = (uv - eye) * vec2(asp, 1.0);
    float r = length(dir), spin = atan(dir.y, dir.x);
    float mist = textureLod(uNoise, vec3(spin * 0.477, 0.09 / (r + 0.06) + uTime * 0.7, 0.3), 0.0).r;
    mist = mix(0.5, mist, smoothstep(0.03, 0.4, r));
    vec3 vapour = min(uAmbient * 0.9 + uLight * 0.3, vec3(0.9)) * (0.55 + 0.6 * mist);
    c = mix(c, vapour, smoothstep(0.2, 0.85, uWarp + (mist - 0.5) * 0.7 * uWarp * (1.0 - uWarp) * 2.0));
  } else {
    c = texture(uScene, clamp(at, 0.001, 0.999)).rgb;
    c *= c;
  }
  c *= 1.0 + b.z * (0.18 * b.y + 0.06);
  c += b.z * smoothstep(0.45, 0.8, dot(b.xy, vec2(-0.5, 0.75))) * 0.22 * (1.0 - 0.6 * uNight);

  float clear = mix(0.05, 1.0, smoothstep(uHorizon - 0.1, uHorizon + 0.02, uv.y));
  if (uRain > 0.01) {
    float s = 0.0;
    for (float i = 0.0; i < 3.0; i++) {
      vec2 g = vec2(q.x + q.y * uSlant, q.y) * vec2(34.0 + 26.0 * i, 2.2 + i * 0.9);
      float col = floor(g.x);
      g.y += uTime * (6.5 - i) + hash(col + i * 31.0) * 20.0;
      float on = step(1.0 - uRain * 0.75, hash2(vec2(col, floor(g.y)) + i));
      s += on * smoothstep(0.16, 0.0, abs(fract(g.x) - 0.5)) * smoothstep(0.0, 0.5, fract(g.y)) * smoothstep(1.0, 0.75, fract(g.y)) * (0.17 - 0.035 * i);
    }
    s *= clear;
    c += s * (0.25 + 0.75 * sqrt(max(uAmbient, uLight * 0.3))) + s * uFlash * 0.4;
  }
  if (uSnow > 0.01) {
    float s = 0.0;
    for (float i = 0.0; i < 6.0; i++) {
      float k = 5.0 + i * 4.5;
      vec2 g = vec2(q.x + q.y * uSlant * 1.4, q.y) * k;
      g += vec2(sin(uTime * 0.5 + i * 2.0 + g.y * 0.35) * 0.35, uTime * (1.5 + 0.15 * i));
      vec2 id = floor(g);
      float n = hash2(id + i * 13.0);
      vec2 at = vec2(hash2(id + 1.9), hash2(id + 5.3)) * 0.6 + 0.2;
      float soft = i < 1.0 ? 0.22 : 0.13;
      s += step(1.0 - (0.2 + 0.6 * uSnow), n) * smoothstep(soft, i < 1.0 ? 0.0 : 0.04, length(fract(g) - at)) * (i < 1.0 ? 0.35 : 0.85 - 0.08 * i);
    }
    c = mix(c, min(uAmbient * 0.8 + 0.28, vec3(1.0)), clamp(s * clear, 0.0, 0.9));
  }
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.35;
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  o = vec4(c + (hash2(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 90.0, 1.0);
}`

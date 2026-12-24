import { HEAD, WORLD, MIRRORED } from '../glsl.js'

const RAY = `
uniform mat4 uInvRot;
uniform vec2 uRes;
vec3 ray(vec2 uv) { vec4 p = uInvRot * vec4(uv * 2.0 - 1.0, 1.0, 1.0); return normalize(p.xyz / p.w); }
`

export const CLOUD_F = `${HEAD}${WORLD}${RAY}
uniform mat4 uPrevRot;
uniform sampler2D uHistory;
uniform float uFrame, uSteps, uKeep, uStorm;
uniform vec4 uTouch;                                 // where the pointer looks, and how strongly
out vec4 o;
const float LO = 1.0, HI = 2.3;                      // the cloud layer, in units of 900 metres
float relief, parted;

float density(vec3 q, float fine) {
  float h = (q.y - LO) / (HI - LO);
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 s = q * vec3(0.105, 0.17, 0.105) + vec3(uDrift.x, 0.0, uDrift.y);
  float base = textureLod(uNoise, s, 0.0).r;
  relief = base;
  float dome = smoothstep(0.0, 0.12, h) * smoothstep(1.0, mix(0.25, 0.7, uCover), h);
  float d = base * mix(dome, 1.0, 0.25) - (1.0 - uCover * 0.98) - parted * 0.22;
  if (d <= 0.0) return 0.0;
  if (fine <= 0.0) return clamp(d * dome * 5.0, 0.0, 1.0);
  float e = textureLod(uNoise, s * 4.3 + vec3(0.0, -uTime * 0.004, 0.0), 0.0).g;
  float e2 = textureLod(uNoise, s * 13.0 + vec3(uTime * 0.003, 0.0, 0.2), 0.0).g;
  d -= (1.0 - e * 0.72 - e2 * 0.28) * fine * (0.36 - 0.18 * uCover);
  return clamp(d * dome * 5.0, 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 dir = ray(uv);
  vec4 acc = vec4(0.0);
  if (dir.y > 0.02 && uCover > 0.015) {
    parted = uTouch.w * exp(-(1.0 - dot(dir, uTouch.xyz)) * (36.0 + 60.0 * textureLod(uNoise, vec3(dir.xz * 0.8, uTime * 0.02), 0.0).r));
    float t0 = LO / dir.y, t1 = min(HI / dir.y, t0 + 15.0);
    float dt = (t1 - t0) / uSteps;
    float jitter = fract(hash2(gl_FragCoord.xy * 0.731) + uFrame * 0.61803);
    vec3 sun = normalize(vec3(uKeyDir.x, max(uKeyDir.y, 0.13), uKeyDir.z));
    float mu = dot(dir, sun);
    float phase = 0.62 + 0.9 * pow(max(mu, 0.0), 6.0) + 2.4 * pow(max(mu, 0.0), 44.0);
    float t = t0 + dt * jitter;
    for (float i = 0.0; i < uSteps; i++) {
      vec3 q = dir * t;
      float d = density(q, 1.0);
      if (d > 0.01) {
        float belly = mix(1.45, 0.42, relief);
        float shade = density(q + sun * 0.14, 1.0) + density(q + sun * 0.36, 0.0) * 1.45 + density(q + sun * 0.8, 0.0) * 2.4;
        float beer = exp(-shade * (0.75 + uStorm));
        float powder = 1.0 - 0.55 * exp(-d * 5.0);
        float h = clamp((q.y - LO) / (HI - LO), 0.0, 1.0);
        vec3 c = uKey * beer * phase * powder + uAmbient * mix(0.42, 0.95, h) * mix(1.0, belly, uCover) * (1.0 - 0.45 * uStorm);
        c += uCityGlow * 1.05 * (1.0 - h) * (0.4 + d);   // the city lights its clouds from below
        vec2 bolt = q.xz - uStrikes[0].xy / 900.0;
        c += vec3(0.75, 0.82, 1.0) * uFlash * exp(-length(bolt) * 1.1) * 2.6;
        float a = 1.0 - exp(-d * dt * 2.7 * (1.0 - parted * 0.8));
        a *= exp(-max(t - 9.0, 0.0) * 0.085);
        acc += vec4(c * a, a) * (1.0 - acc.a);
        if (acc.a > 0.985) break;
      }
      t += dt;
    }
    acc *= smoothstep(0.02, 0.085, dir.y);
  }
  // Blend with earlier frames, looked up where the camera saw this direction then.
  vec4 was = uPrevRot * vec4(dir, 0.0);
  vec2 pv = was.xy / was.w * 0.5 + 0.5;
  bool seen = was.w > 0.0 && all(greaterThan(pv, vec2(0.0))) && all(lessThan(pv, vec2(1.0)));
  o = seen ? mix(acc, textureLod(uHistory, pv, 0.0), uKeep) : acc;
}`

export const SKY_F = `${HEAD}${WORLD}${MIRRORED}${RAY}
uniform sampler2D uClouds;
uniform vec3 uMoonDir;
uniform float uHigh, uSunUp, uMoonLit, uRainbow;
uniform vec2 uAurora;                                // how strong tonight, and which way the pole lies
uniform mat3 uStars;                                 // turns with the Earth
out vec4 o;

/** Smooth cubic enlargement, frayed at the edges by fine noise so clouds stay crisp. */
vec4 cloud(vec2 uv, vec3 dir) {
  vec2 q = dir.xz / (max(dir.y, 0.0) + 0.16) * 0.55 + uDrift * 6.0;
  vec2 a = textureLod(uNoise, vec3(q * 1.3, 0.37), 0.0).rg;
  vec2 b = textureLod(uNoise, vec3(q * 3.7, 0.61), 0.0).rg;
  uv += (a - 0.5 + (b - 0.5) * 0.7) * vec2(0.0042, 0.0066);
  vec2 size = vec2(textureSize(uClouds, 0));
  vec2 st = uv * size - 0.5, i = floor(st), f = st - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 lo = (i - 0.5 + w1 / g0) / size, hi = (i + 1.5 + w3 / g1) / size;
  vec4 soft = (texture(uClouds, lo) * g0.x + texture(uClouds, vec2(hi.x, lo.y)) * g1.x) * g0.y
            + (texture(uClouds, vec2(lo.x, hi.y)) * g0.x + texture(uClouds, hi) * g1.x) * g1.y;
  return max(mix(soft, texture(uClouds, uv), 0.75), 0.0);
}

/** Curtains of light, built up layer by layer from green at the hem to violet above. */
vec3 aurora(vec3 d) {
  vec3 c = vec3(0.0);
  if (d.y < 0.03) return c;
  float lean = dot(normalize(d.xz + 1e-4), vec2(0.0, -uAurora.y)) * 0.5 + 0.5;
  float dither = hash2(gl_FragCoord.xy * 0.713);
  for (float i = 0.0; i < 18.0; i++) {
    vec2 p = d.xz / (d.y + 0.10) * (1.0 + (i + dither) * 0.030) * 0.075;
    float bend = textureLod(uNoise, vec3(p * 0.62, uTime * 0.005), 0.0).r;
    float n = textureLod(uNoise, vec3(p.x + bend * 0.6, p.y * 1.25 + uTime * 0.003, 0.5), 0.0).r;
    float sheet = pow(1.0 - abs(n - 0.5) * 2.0, 7.0);
    float rays = 0.25 + 1.0 * textureLod(uNoise, vec3(p * 5.0, uTime * 0.02), 0.0).g;
    c += mix(vec3(0.06, 1.0, 0.40), vec3(0.58, 0.14, 0.95), smoothstep(2.0, 16.0, i)) * sheet * rays * exp(-i * 0.13);
  }
  return c * 0.145 * smoothstep(0.03, 0.22, d.y) * mix(0.3, 1.0, lean);
}

/** Drops of rain split the light at 42 degrees from the point opposite the sun. */
vec3 rainbow(vec3 d) {
  float r = degrees(acos(clamp(-dot(d, uSunDir), -1.0, 1.0)));
  float a = (r - 39.9) / 2.5, b = (53.6 - r) / 3.4;
  vec3 one = vec3(smoothstep(0.35, 0.72, a) * smoothstep(1.2, 0.9, a), smoothstep(0.12, 0.5, a) * smoothstep(0.88, 0.55, a), smoothstep(-0.15, 0.15, a) * smoothstep(0.55, 0.2, a));
  vec3 two = vec3(smoothstep(0.35, 0.72, b) * smoothstep(1.2, 0.9, b), smoothstep(0.12, 0.5, b) * smoothstep(0.88, 0.55, b), smoothstep(-0.15, 0.15, b) * smoothstep(0.55, 0.2, b));
  return (one + two * 0.28 + 0.09 * smoothstep(40.5, 36.0, r)) * smoothstep(-0.02, 0.06, d.y);
}

vec3 stars(vec3 d) {
  vec3 s = uStars * d, c = vec3(0.0);
  for (float k = 0.0; k < 2.0; k++) {
    vec3 g = s * (62.0 + 74.0 * k), id = floor(g);
    float r = hash2(id.xy + id.z * 7.3 + k * 11.0);
    if (r > 0.86) {
      vec3 at = vec3(hash2(id.yz + 3.1), hash2(id.zx + 7.7), hash2(id.xy + 1.9)) * 0.6 + 0.2;
      float m = pow((r - 0.86) / 0.14, 5.0);
      float d2 = length(fract(g) - at);
      float tw = 0.78 + 0.22 * sin(uTime * (1.4 + r * 4.0) + r * 90.0);
      c += mix(vec3(0.66, 0.8, 1.0), vec3(1.0, 0.82, 0.62), hash2(id.xz + 1.3)) * smoothstep(0.12 + 0.12 * m, 0.0, d2) * (0.22 + 3.2 * m) * tw;
    }
  }
  float band = exp(-pow(dot(s, vec3(0.45, 0.31, -0.84)) / 0.24, 2.0));
  float dust = textureLod(uNoise, s * 0.42, 0.0).r;
  c += vec3(0.15, 0.18, 0.31) * band * dust * dust * (0.35 + 0.65 * textureLod(uNoise, s * 1.7, 0.0).g) * 0.42;
  return c;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 d = ray(uv);
  vec3 c = sky(d);
  float open = 1.0 - uGloom;
  vec4 k = d.y > 0.012 ? cloud(uv, d) : vec4(0.0);
  float gap = 1.0 - min(k.a, 1.0);                   // how much sky shows between the clouds
  if (d.y > -0.03) {
    if (uNight > 0.01) c += stars(d) * uNight * open * smoothstep(0.0, 0.3, d.y) * (1.0 - min(uCityGlow.r * 3.0, 0.45));
    if (uAurora.x > 0.01) c += aurora(d) * uAurora.x;
    // The Moon: lit from wherever the Sun really is, so its phase is always right.
    float m = acos(clamp(dot(d, uMoonDir), -1.0, 1.0)) / 0.0215;
    c += vec3(0.42, 0.54, 0.86) * exp(-m * 0.42) * 0.22 * uMoonLit * open * (0.25 + 0.75 * uNight);
    if (m < 1.06) {
      vec3 right = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0))), up = cross(right, uMoonDir);
      vec2 q = vec2(dot(d, right), dot(d, up)) / 0.0215;
      vec3 n = right * q.x + up * q.y - uMoonDir * sqrt(max(1.0 - dot(q, q), 0.0));
      float lit = smoothstep(-0.04, 0.22, dot(n, uSunDir));
      float mare = 0.5 + 0.5 * smoothstep(0.2, 0.7, n2(q * 0.085 + 0.31) * 0.7 + n2(q * 0.31) * 0.3);
      c = mix(c, c * 0.9 + vec3(1.0, 0.95, 0.86) * lit * mare * (0.5 + 1.5 * uNight), smoothstep(1.03, 0.96, m) * (1.0 - 0.8 * uGloom));
    }
    float a = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
    c += uGlow * (smoothstep(0.0185, 0.0165, a) * 9.0 + exp(-a * 46.0) * 1.4) * uSunUp * (1.0 - 0.93 * uGloom) * gap * gap;
    // Ice crystals in thin high cloud bend a ring around the sun.
    float ring = degrees(a) - 22.0;
    c += mix(vec3(1.0, 0.72, 0.55), vec3(0.8, 0.92, 1.0), smoothstep(-0.8, 1.2, ring)) * exp(-ring * ring * (ring < 0.0 ? 2.2 : 0.30)) * uHigh * uSunUp * open * 0.16;
  }
  if (d.y > 0.012) {
    // Thin ice cloud, far above everything else.
    vec2 q = d.xz / (d.y + 0.12) * 0.065 + uDrift * 0.3;
    float wisp = n2(q * vec2(1.0, 2.6) + n2(q * 1.7) * 0.12) * 0.65 + n2(q * vec2(3.0, 9.0)) * 0.35;
    c = mix(c, uKey * 0.6 + uAmbient * 0.6 + uGlow * 0.12 * (1.0 - uNight), smoothstep(0.45, 1.0, wisp) * uHigh * 0.55 * smoothstep(0.012, 0.16, d.y));
    c = c * gap + k.rgb;
  }
  if (uRainbow > 0.01) c += rainbow(d) * uRainbow * (uKey + 0.15) * 0.24;
  // Mist near the ground swallows the horizon too.
  float veil = 1.0 - exp(-uAir.y * uAir.z * exp(-max(uEye.y, 0.0) / uAir.z) / max(abs(d.y), 0.004));
  veil = max(veil, exp(-max(d.y, 0.0) * uAir.x / 260.0) * 0.7);
  c = mix(c, sky(normalize(vec3(d.x, max(d.y, 0.0) * 0.5 + 0.015, d.z))), clamp(veil, 0.0, 1.0) * smoothstep(0.35, 0.0, d.y));
  o = vec4(c, 1.0);
}`

/** One piece of a lightning channel, always turned to face the camera. */
export const BOLT_V = `${HEAD}${WORLD}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aFrom;
layout(location = 2) in vec4 aTo;                    // xyz, brightness
uniform float uFlip;
out vec2 vC;
out float vHot;
void main() {
  vec3 a = aFrom, b = aTo.xyz;
  vec3 at = mix(a, b, aCorner.y);
  vec3 side = normalize(cross(b - a, at - uEye));
  float wide = (1.1 + 3.6 * aTo.w) * (0.6 + distance(at, uEye) / 1500.0);
  at += side * aCorner.x * wide;
  vC = aCorner;
  vHot = aTo.w;
  gl_Position = uViewProj * vec4(at.x, at.y * uFlip, at.z, 1.0);
}`
export const BOLT_F = `${HEAD}
uniform float uBolt;
in vec2 vC;
in float vHot;
out vec4 o;
void main() {
  float k = exp(-vC.x * vC.x * 5.0);
  o = vec4(mix(vec3(0.42, 0.5, 1.0), vec3(1.0, 0.97, 1.0), k) * k * (0.7 + 9.0 * vHot) * uBolt, 0.0);
}`

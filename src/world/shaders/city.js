import { HEAD, WORLD, LIGHT, MIRRORED } from '../glsl.js'

const RISE = `
uniform float uAge;                                  // seconds since this part of the map arrived
/** The city builds itself outwards from the numerals, with a little spring. */
float rise(vec2 at) {
  float t = clamp((uAge - length(at) * 0.00042) / 1.15, 0.0, 1.0) - 1.0;
  return max(1.0 + t * t * (2.4 * t + 1.4), 0.0);
}
`

// ------------------------------------------------------------- buildings

export const BUILDING_V = `${HEAD}${WORLD}${RISE}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aNorm;
layout(location = 2) in vec2 aWall;
layout(location = 3) in vec4 aPaint;
uniform float uFlip;
out vec3 vAt, vNorm;
out vec3 vWall;
out vec4 vPaint;
flat out int vStyle;
void main() {
  vec3 p = aPos;
  p.y = p.y * rise(p.xz) + hop(p.xz);
  if (uFlip < 0.0) p.y = max(p.y, 0.0);
  vAt = p;
  vNorm = aNorm.xyz;
  vWall = vec3(aWall, aPos.y);
  vPaint = aPaint;
  vStyle = int(aNorm.w * 127.0 + 0.5);
  gl_Position = uViewProj * vec4(p.x, p.y * uFlip, p.z, 1.0);
}`

const buildingShader = (lite) => `${HEAD}${lite ? '#define LITE\n' : ''}${WORLD}${LIGHT}${MIRRORED}
in vec3 vAt, vNorm, vWall;
in vec4 vPaint;
flat in int vStyle;
uniform float uLit;                                  // share of windows lit at this hour
out vec4 o;

float ramp(float x, float lo, float hi) { return floor(x) * (hi - lo) + clamp(fract(x) - lo, 0.0, hi - lo); }
/** A row of panes, averaged over the width of a pixel so it never shimmers. */
float panes(float x, float lo, float hi, float w) { return (ramp(x + w * 0.5, lo, hi) - ramp(x - w * 0.5, lo, hi)) / w; }

void main() {
  vec3 n = normalize(vNorm);
  vec3 view = normalize(vAt - uEye);
  vec3 paint = pow(vPaint.rgb, vec3(2.2));
  paint = mix(vec3(dot(paint, vec3(0.30, 0.59, 0.11))), paint, 0.74);
  float seed = vPaint.a, high = vWall.y, y = vWall.z;
  vec3 c, glow = vec3(0.0);

  if (n.y > 0.4) {
    float grain = n2(vAt.xz * 0.05 + seed) * 0.4 + n2(vAt.xz * 0.21 + seed) * 0.6;
    float pick = hash1(seed * 7.0);
    vec3 deck = pick < 0.16 ? vec3(0.30, 0.135, 0.085) : pick < 0.27 ? vec3(0.10, 0.16, 0.20) : pick < 0.5 ? vec3(0.36, 0.34, 0.31) : vec3(0.22, 0.215, 0.21);
    vec3 top = vStyle == 3 ? paint * (0.62 + 0.55 * grain) : mix(deck, vec3(dot(paint, vec3(0.34))), 0.3) * (0.72 + 0.42 * grain);
    top *= mix(1.0, 0.6, uWet);
    float snow = uSnowy * smoothstep(0.1, 0.5, grain * 0.5 + uSnowy * 0.8);
    top = mix(top, vec3(0.80, 0.85, 0.93), snow);
    c = top * lightOn(vAt, n, mix(0.62, 1.0, smoothstep(0.0, 16.0, y)));
    if (uWet > 0.02) {
      float f = pow(1.0 - max(dot(-view, n), 0.0), 5.0);
      float pool = smoothstep(0.5, 0.7, grain + uWet * 0.2);
      c = mix(c, sky(reflect(view, n)), (0.03 + 0.75 * f) * uWet * (0.35 + 0.65 * pool) * (1.0 - snow));
    }
  } else {
    float open = mix(0.36, 1.0, smoothstep(0.0, 30.0, y));
    bool tower = vStyle == 1;
    vec2 cell = tower ? vec2(2.6, 3.9) : vStyle == 2 ? vec2(9.0, 6.0) : vec2(3.0, 3.3);
    vec2 uv = vec2(vWall.x, y) / cell;
    vec2 w = max(fwidth(uv), vec2(0.001));
    float glass = 0.0;
    if (vStyle != 4) {
      vec4 pane = tower ? vec4(0.07, 0.95, 0.16, 0.96) : vStyle == 2 ? vec4(0.1, 0.9, 0.55, 0.85) : vec4(0.24, 0.76, 0.3, 0.84);
      glass = panes(uv.x, pane.x, pane.y, w.x) * panes(uv.y, pane.z, pane.w, w.y);
      glass *= smoothstep(high - 0.5, high - 1.1, y) * smoothstep(0.4, 1.0, y);
    }
    // Each pane sits at its own slight angle, so towers glitter as you pass.
    vec2 id = floor(uv);
    float near = 1.0 - smoothstep(0.3, 0.8, max(w.x, w.y));
    vec3 pn = normalize(n + (vec3(hash2(id + seed), hash2(id + seed + 4.0), hash2(id + seed + 9.0)) - 0.5) * (tower ? 0.05 : 0.10) * near);
    vec3 r = reflect(view, pn);
    float f = 0.05 + 0.95 * pow(1.0 - max(dot(-view, pn), 0.0), 5.0);
#ifdef LITE
    tower = false;
#endif
    vec3 pane = tower ? mix(around(vec3(r.x, abs(r.y), r.z)), uHorizonC * 0.7 + uAmbient * 0.3, 0.42) * (0.20 + 0.80 * f) + paint * 0.10 * uAmbient : sky(vec3(r.x, abs(r.y), r.z)) * (0.16 + 0.8 * f) + 0.012;

    float dirt = 0.82 + 0.3 * n2(vec2(vWall.x * 0.02 + seed, y * 0.016));
    vec3 wall = paint * dirt * mix(1.0, 0.72, uWet);
#ifndef LITE
    wall *= 1.0 - 0.22 * panes(uv.y, 0.0, 0.09, w.y) * near;                     // floor slabs
    if (vStyle == 0 && hash1(seed * 23.0) < 0.45) {
      // Balconies: a pale rail with shade beneath, every few windows.
      float b = panes(uv.x / 3.0, 0.08, 0.62, w.x / 3.0) * smoothstep(3.0, 3.6, y);
      wall = mix(wall, paint * 1.18, b * panes(uv.y, 0.02, 0.3, w.y) * near);
      glass *= 1.0 - 0.35 * b * near;
    }
    if (vStyle == 0 && y > 2.5 && y < 3.5) {
      float k = hash2(vec2(floor(vWall.x / 7.0), seed * 93.0));
      vec3 cloth = k < 0.2 ? vec3(0.42, 0.05, 0.04) : k < 0.4 ? vec3(0.05, 0.20, 0.30) : k < 0.6 ? vec3(0.46, 0.30, 0.05) : vec3(0.08, 0.24, 0.12);
      wall = mix(wall, cloth, step(k, 0.62) * near * 0.85);
    }
#endif
    c = mix(wall * (lightOn(vAt, n, open) + uKey * 0.10 * (0.4 + 0.6 * open)), pane * mix(0.55, 1.0, open), glass);

    if (uLit > 0.003) {
      // Far away, neighbouring windows merge into bigger ones: still points of light.
      float lod = max(0.0, log2(max(w.x, w.y) * 1.5));
      float l0 = floor(lod);
      vec2 a = floor(uv / exp2(l0)), b = floor(uv / exp2(l0 + 1.0));
      float s = seed * 93.0;
      float ra = hash2(a + s + l0 * 7.0), rb = hash2(b + s + l0 * 7.0 + 7.0);
      float chance = uLit * (0.18 + 0.95 * hash1(seed * 31.0));
      if (tower) chance = max(chance * 0.9, step(hash2(vec2(floor(uv.y), s)), uLit * 0.22) * 0.95);
      float on = mix(step(ra, chance), step(rb, chance), fract(lod));
      vec3 lamp = mix(vec3(1.0, 0.58, 0.24), vec3(1.0, 0.82, 0.56), hash2(a + s + 3.0));
      if (tower) lamp = mix(lamp, vec3(0.72, 0.87, 1.0), step(0.45, hash1(seed * 17.0)) * 0.85);
      float live = power(vAt.xz);
      glow = lamp * on * glass * (0.25 + 1.9 * ra * ra + 0.5 * step(0.93, fract(ra * 57.0))) * live * 1.35;
      // Shopfronts along the street.
      if (vStyle == 0 && y < 4.4 && y > 0.0) {
        float shop = floor(vWall.x / 7.0), k = hash2(vec2(shop, s));
        vec3 sign3 = k < 0.09 ? vec3(1.0, 0.22, 0.16) : k < 0.16 ? vec3(0.22, 0.62, 1.0) : k < 0.19 ? vec3(0.3, 0.95, 0.5) : vec3(1.0, 0.70, 0.38);
        glow += sign3 * step(k, 0.46) * uLit * 1.3 * smoothstep(4.4, 3.4, y) * smoothstep(0.2, 1.0, y) * live;
      }
    }
    // Street light washing up the lower floors.
    c += paint * vec3(1.0, 0.62, 0.32) * uNight * 0.42 * exp(-max(y, 0.0) / 9.0) * power(vAt.xz);
  }
  o = vec4(air(c + glow, vAt), 1.0);
}`
export const BUILDING_F = buildingShader(false)
export const BUILDING_LITE_F = buildingShader(true)

export const SHADOW_V = `${HEAD}${WORLD}${RISE}
layout(location = 0) in vec3 aPos;
uniform mat4 uShadowClip;
void main() {
  vec3 p = aPos;
  p.y = p.y * rise(p.xz) + hop(p.xz);
  gl_Position = uShadowClip * vec4(p, 1.0);
}`
export const SHADOW_F = `${HEAD}
void main() {}`

// ------------------------------------------------- ground, water and roads

const GROUND = `
uniform sampler2D uMirror, uPlan, uFarMask;
uniform vec2 uRes;
uniform float uMirrorOn;
uniform vec4 uNear;                                  // left, top, width, height of the detailed map
uniform vec3 uFar;                                   // left, top, size of the map beyond it

float crowd(vec2 p) {
  vec2 uv = (p - uNear.xy) / uNear.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.3;
  return textureLod(uPlan, uv, 2.6).r;
}

vec3 mirrored(vec3 n, vec3 view, float blur, float stretch) {
  vec3 r = reflect(view, n);
  vec3 c = min(around(vec3(r.x, max(abs(r.y), 0.004), r.z)), vec3(2.6));
  if (uMirrorOn > 0.5) {
    vec2 uv = gl_FragCoord.xy / uRes + vec2(n.x + n.z * 0.35, n.z - n.x * 0.35) * vec2(0.10, stretch);
    vec4 m = textureLod(uMirror, clamp(uv, 0.002, 0.998), blur);
    c = c * (1.0 - m.a) + m.rgb;
  }
  return c;
}

/** Rings where raindrops land, and the wave a strike sends out. */
vec2 disturbed(vec2 p, float far) {
  vec2 s = vec2(0.0);
  if (uWet > 0.3 && far < 900.0) {
    vec2 g = p / 5.0, id = floor(g);
    float t = uTime * 1.3 + hash2(id) * 9.0, k = fract(t);
    vec2 at = fract(g) - 0.5 - (vec2(hash2(id + floor(t)), hash2(id + floor(t) + 7.0)) - 0.5) * 0.5;
    float d = length(at) - k * 0.42;
    s += at / max(length(at), 0.01) * exp(-d * d * 900.0) * (1.0 - k) * 0.35 * smoothstep(900.0, 300.0, far);
  }
  for (int i = 0; i < 3; i++) {
    vec4 q = uStrikes[i];
    if (q.w <= 0.0 || q.z > 4.0) continue;
    vec2 v = p - q.xy;
    float k = (length(v) - q.z * 560.0) / 40.0;
    s += normalize(v) * k * exp(-k * k) * q.w * 0.5 * exp(-q.z);
  }
  return s;
}

vec3 waterAt(vec3 at) {
  vec3 v = at - uEye;
  float far = length(v);
  vec3 view = v / far;
  vec2 p = at.xz;
  float t = uTime;
  vec2 a = texture(uNoise, vec3(p * 0.0031 - uWindTo * t * 0.004, t * 0.012)).rg - 0.5;
  vec2 b = texture(uNoise, vec3(p * 0.017 - uWindTo * t * 0.013, 0.3 + t * 0.03)).rg - 0.5;
  vec2 d = texture(uNoise, vec3(p * 0.061 + uWindTo * t * 0.02, 0.7 - t * 0.05)).rg - 0.5;
  vec2 s = (a * 0.8 + b * 0.9 + d * 0.7) * (0.022 + min(uWind, 60.0) * 0.0011) + disturbed(p, far) * 0.12;
  vec3 n = normalize(vec3(s.x, 1.0, s.y));
  float f = 0.02 + 0.93 * pow(1.0 - max(dot(-view, n), 0.0), 5.0);
  vec3 deep = vec3(0.010, 0.040, 0.050) * (uAmbient * 1.3 + uKey * 0.3) + uCityGlow * 0.06;
  vec3 c = mix(deep, mirrored(n, view, 0.7, 1.15), f);
  vec3 h = reflect(view, normalize(vec3(s.x * 2.4, 1.0, s.y * 2.4)));
  c += uKey * pow(max(dot(h, uKeyDir), 0.0), 420.0) * 1.9 * (1.0 - uGloom) * underCloud(p);
  return c;
}

vec3 grounded(vec3 paint, vec3 at, vec3 n, float slick) {
  vec3 v = at - uEye;
  float far = length(v);
  vec3 view = v / far;
  float grain = n2(at.xz * 0.011) * 0.55 + n2(at.xz * 0.083) * 0.45;
  float snow = uSnowy * smoothstep(0.12, 0.55, grain * 0.55 + uSnowy * 0.8) * (1.0 - slick * 0.62) * smoothstep(0.5, 0.8, n.y);
  vec3 c = mix(paint * mix(1.0, 0.52, uWet), vec3(0.78, 0.84, 0.93), snow) * lightOn(at, n, 1.0 - 0.6 * crowd(at.xz));
  float wet = uWet * (1.0 - snow);
  if (wet > 0.02) {
    float pool = smoothstep(0.46, 0.68, grain + wet * 0.24 + slick * 0.12);
    vec3 wn = normalize(n + vec3(disturbed(at.xz, far), 0.0).xzy * 0.14 * pool);
    float f = 0.03 + 0.9 * pow(1.0 - max(dot(-view, wn), 0.0), 4.0);
    c = mix(c, mirrored(wn, view, mix(3.4, 0.5, pool), 0.5), clamp(f * mix(0.42, 1.0, pool) * wet, 0.0, 0.94));
  }
  return c;
}
`

export const GROUND_V = `${HEAD}${WORLD}
layout(location = 0) in vec2 aPolar;
uniform sampler2D uHeights;
uniform vec3 uFar;
uniform vec2 uFlat;
out vec3 vAt;
void main() {
  vec2 p = aPolar.x * vec2(cos(aPolar.y), sin(aPolar.y));
  float real = smoothstep(uFlat.x, uFlat.y, aPolar.x);
  float y = real > 0.0 ? textureLod(uHeights, (p - uFar.xy) / uFar.z, 0.0).r * real : 0.0;
  vAt = vec3(p.x, y - dot(p, p) / 12742000.0, p.y);
  gl_Position = uViewProj * vec4(vAt, 1.0);
}`

export const GROUND_F = `${HEAD}${WORLD}${LIGHT}${MIRRORED}${GROUND}
in vec3 vAt;
uniform sampler2D uHeights;
uniform vec2 uFlat;
uniform vec3 uField;                                 // open country here, at this time of year
uniform float uWarmth;                               // temperature at the city, for the snow line
out vec4 o;
float land(vec2 p) { return textureLod(uHeights, (p - uFar.xy) / uFar.z, 0.0).r * smoothstep(uFlat.x, uFlat.y, length(p)); }
void main() {
  vec2 p = vAt.xz;
  float out2 = length(p);
  vec4 map = texture(uFarMask, (p - uFar.xy) / uFar.z);
  vec2 in2 = (p - uNear.xy) / uNear.zw;
  bool near = in2.x > 0.0 && in2.y > 0.0 && in2.x < 1.0 && in2.y < 1.0;
  if (!near && map.r > 0.5) { o = vec4(air(waterAt(vAt), vAt), 1.0); return; }
  vec3 n = vec3(0.0, 1.0, 0.0);
  if (out2 > uFlat.x) {
    float e = max(uFar.z / 768.0, distance(vAt, uEye) * 0.004);
    n = normalize(vec3(land(p - vec2(e, 0.0)) - land(p + vec2(e, 0.0)), 2.0 * e, land(p - vec2(0.0, e)) - land(p + vec2(0.0, e))));
    vec2 rough = texture(uNoise, vec3(p * 0.0016, 0.2)).rg - 0.5;
    n = normalize(n + vec3(rough.x, 0.0, rough.y) * 0.5 * smoothstep(0.995, 0.9, n.y));
  }
  float urban = near ? 0.92 : map.b;
  float grain = n2(p * 0.009) * 0.6 + n2(p * 0.05) * 0.4;
  vec3 town = mix(vec3(0.20, 0.185, 0.165), vec3(0.12, 0.14, 0.085), smoothstep(0.45, 0.8, grain)) * (0.7 + 0.5 * grain);
  vec3 paint = mix(uField * (0.7 + 0.6 * grain), town, urban);
  paint = mix(paint, vec3(0.030, 0.052, 0.024) * (0.7 + 0.7 * grain), near ? 0.0 : map.g * 0.8);
  float steep = smoothstep(0.86, 0.62, n.y + (grain - 0.5) * 0.12);
  paint = mix(paint, vec3(0.20, 0.185, 0.17) * (0.6 + 0.8 * n2(p * 0.004 + vAt.y * 0.003)), steep);
  // Snow lies wherever the air is cold enough at that height, right now.
  float cold = smoothstep(1.5, -1.5, uWarmth - vAt.y * 0.0065 + (grain - 0.5) * 5.0) * smoothstep(150.0, 420.0, vAt.y) * smoothstep(0.42, 0.72, n.y);
  paint = mix(paint, vec3(0.82, 0.87, 0.95), cold);
  vec3 c = grounded(paint, vAt, n, 0.0);
  if (uNight > 0.02 && urban > 0.05) {
    float live = power(p);
    c += vec3(1.0, 0.56, 0.24) * paint * (0.34 + 0.5 * crowd(p)) * uNight * urban * live;
    if (!near) {
      // Beyond the detailed map the suburbs carry on as points of light. Cells
      // follow the distance, so there is always about one lamp every few pixels.
      float far = length(p), a = atan(p.y, p.x), l = log(far);
      float da = length(dFdx(p)) / far, dl = length(dFdy(p)) / far;
      vec2 cell = exp2(ceil(log2(vec2(da * 5.0, dl * 2.6))));
      vec2 id = floor(vec2(a, l) / cell);
      vec2 at = (id + 0.5 + (vec2(hash2(id), hash2(id + 9.0)) - 0.5) * 0.4) * cell;
      vec2 off = (vec2(a, l) - at) / vec2(da, dl);
      float r = hash2(id + 3.0);
      vec3 lamp = r < 0.06 ? vec3(1.0, 0.3, 0.2) : r < 0.2 ? vec3(0.85, 0.92, 1.0) : vec3(1.0, 0.62, 0.28);
      c += lamp * step(r, 0.62 * urban) * exp(-dot(off, off) * 0.9) * (0.5 + 1.6 * hash2(id + 7.0)) * uNight * power(p);
    }
  }
  o = vec4(air(c, vAt), 1.0);
}`

export const SHAPE_V = `${HEAD}${WORLD}
layout(location = 0) in vec3 aShape;                 // x, z, kind
out vec3 vAt;
flat out int vKind;
void main() {
  vAt = vec3(aShape.x, 0.0, aShape.y);
  vKind = int(aShape.z + 0.5);
  gl_Position = uViewProj * vec4(vAt, 1.0);
}`

export const WATER_F = `${HEAD}${WORLD}${LIGHT}${MIRRORED}${GROUND}
in vec3 vAt;
flat in int vKind;
out vec4 o;
void main() {
  vec3 c = waterAt(vAt);
  if (vKind == 1) c = mix(c, vec3(0.05, 0.42, 0.52) * lightOn(vAt, vec3(0.0, 1.0, 0.0), 0.9) + vec3(0.0, 0.25, 0.32) * uNight, 0.6);
  o = vec4(air(c, vAt), 1.0);
}`

export const LAND_F = `${HEAD}${WORLD}${LIGHT}${MIRRORED}${GROUND}
in vec3 vAt;
flat in int vKind;
uniform vec3 uLeaf;
out vec4 o;
void main() {
  vec3 grass = mix(uLeaf, vec3(0.07, 0.13, 0.03), 0.5);
  vec3 paint = vKind == 0 ? grass : vKind == 1 ? grass * 0.55 : vKind == 2 ? vec3(0.52, 0.43, 0.29) : vKind == 3 ? vec3(0.24, 0.22, 0.20)
    : vKind == 4 ? vec3(0.8, 0.86, 0.92) : vKind == 5 ? vec3(0.08, 0.16, 0.05) : vKind == 6 ? vec3(0.20, 0.19, 0.08) : vec3(0.13, 0.125, 0.12);
  paint *= 0.62 + 0.75 * (n2(vAt.xz * 0.013) * 0.5 + n2(vAt.xz * 0.12) * 0.5);
  o = vec4(air(grounded(paint, vAt, vec3(0.0, 1.0, 0.0), vKind == 7 ? 0.6 : 0.0), vAt), 1.0);
}`

export const ROAD_V = `${HEAD}${WORLD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUV;                    // metres along, -1..1 across
layout(location = 2) in vec4 aInfo;                  // class, half width x8, seed, lit
out vec3 vAt;
out vec2 vUV;
flat out vec4 vInfo;
void main() {
  vAt = aPos;
  vAt.y += hop(aPos.xz) * 0.6;
  vUV = aUV;
  vInfo = aInfo;
  gl_Position = uViewProj * vec4(vAt, 1.0);
}`

export const ROAD_F = `${HEAD}${WORLD}${LIGHT}${MIRRORED}${GROUND}
in vec3 vAt;
in vec2 vUV;
flat in vec4 vInfo;
uniform float uTraffic, uSide;                       // how busy it is, and which side they drive on
out vec4 o;
float box(vec2 p, vec2 r, vec2 w) { vec2 k = clamp((r + w * 0.5 - abs(p)) / w, 0.0, 1.0); return k.x * k.y; }
void main() {
  int kind = int(vInfo.x + 0.5);
  float half2 = vInfo.y / 8.0, seed = vInfo.z / 255.0;
  float across = vUV.y * half2, along = vUV.x;
  vec2 w = max(vec2(fwidth(along), fwidth(across)), vec2(0.02));
  float fine = 1.0 - smoothstep(1.2, 5.0, w.x);
  vec3 paint = vec3(0.060, 0.061, 0.064) * (0.8 + 0.4 * n2(vAt.xz * 0.06));
  vec3 glow = vec3(0.0);
  if (kind == 6) {
    paint = vec3(0.10, 0.088, 0.075);
    float rail = clamp((0.12 + w.y * 0.5 - abs(abs(across) - 0.75)) / w.y, 0.0, 1.0);
    paint = mix(paint, vec3(0.42, 0.40, 0.38), rail * 0.8);
  } else if (kind == 7) {
    paint = vec3(0.30, 0.27, 0.22);
    glow += vec3(1.0, 0.6, 0.3) * uNight * 0.05 * power(vAt.xz);
  } else {
    float edge = clamp((0.16 + w.y * 0.5 - abs(abs(across) - half2 + 0.7)) / w.y, 0.0, 1.0);
    float mid = clamp((0.13 + w.y * 0.5 - abs(across)) / w.y, 0.0, 1.0) * mix(0.45, step(fract(along / 9.0), 0.45), fine);
    if (kind <= 3) paint = mix(paint, vec3(0.62), max(edge * 0.55, mid * 0.75));

    float live = power(vAt.xz);
    if (uNight > 0.01) {
      // Pools of light under the street lamps.
      float s = along / 31.0;
      vec2 d = vec2((fract(s) - 0.5) * 31.0, abs(across) - half2);
      float pool = mix(0.42, exp(-dot(d, d) / 95.0) * 1.5, fine);
      vec3 lamp = seed > 0.7 ? vec3(0.62, 0.66, 0.70) : vec3(1.0, 0.56, 0.22);
      glow += lamp * pool * uNight * live * (kind <= 2 ? 0.62 : kind == 3 ? 0.46 : kind == 4 ? 0.3 : 0.16);
    }

    // Traffic: each lane is a belt of cars.
    float lanes = max(1.0, floor(half2 / 3.2));
    float side = across < 0.0 ? -1.0 : 1.0;
    float lane = min(floor(abs(across) / 3.2), lanes - 1.0);
    float dir = side * uSide;
    float speed = kind == 0 ? 24.0 : kind == 1 ? 14.0 : kind == 2 ? 12.0 : 9.0;
    float gap = kind == 0 ? 34.0 : kind <= 2 ? 30.0 : 46.0;
    float run = along * dir - uTime * speed * (1.0 - lane * 0.12) + lane * 13.0 + seed * 70.0;
    float cell = floor(run / gap);
    float r = hash2(vec2(cell, lane + seed * 53.0 + side * 3.0));
    float there = step(r, uTraffic * (kind <= 2 ? 0.9 : kind == 3 ? 0.6 : 0.24));
    vec2 car = vec2((fract(run / gap) - 0.3 - 0.4 * fract(r * 17.0)) * gap, abs(across) - (lane + 0.5) * min(3.2, half2 / lanes));
    float body = box(car, vec2(2.3, 0.95), w) * there * fine;
    vec3 coat = r * 7.0 < 2.0 ? vec3(0.7) : fract(r * 31.0) < 0.3 ? vec3(0.03) : fract(r * 57.0) < 0.35 ? vec3(0.55, 0.05, 0.03) : fract(r * 57.0) < 0.6 ? vec3(0.65, 0.42, 0.04) : vec3(0.10, 0.17, 0.30);
    paint = mix(paint, coat, body * (1.0 - uNight * 0.6));
    if (uNight > 0.01 || uGloom > 0.6) {
      float dusk = max(uNight, smoothstep(0.6, 1.0, uGloom) * 0.5);
      vec2 wide = max(w, vec2(0.5));
      float beam = exp(-max(car.x - 2.3, 0.0) / 7.0) * step(2.0, car.x) * exp(-car.y * car.y * 0.55) * 0.5 + box(car - vec2(2.2, 0.0), vec2(0.5, 0.8), wide) * 3.4;
      float tail = box(car + vec2(2.3, 0.0), vec2(0.45, 0.85), wide) * 2.4;
      // From far off the lanes blur into white on one side and red on the other.
      vec3 toUs = vec3(1.0, 0.93, 0.8), away = vec3(1.0, 0.08, 0.04);
      vec3 cars = toUs * beam * there + away * tail * there;
      vec2 ahead = vec2(dFdx(along), dFdy(along)) * dir;
      float facing = step(ahead.y, 0.0);
      vec3 stream = mix(away, toUs, facing) * uTraffic * (kind <= 2 ? 0.34 : 0.1);
      glow += mix(stream, cars, fine) * dusk;
    }
  }
  o = vec4(air(grounded(paint, vAt, vec3(0.0, 1.0, 0.0), 0.85) + glow, vAt), 1.0);
}`

// ------------------------------------------------------ trees and beacons

export const TREE_V = `${HEAD}${WORLD}${RISE}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aTree;                  // x, z, height, seed
uniform vec3 uFace;                                  // the side they turn towards us
uniform mat4 uClip;
uniform float uFlip;
out vec2 vC;
out vec3 vAt;
flat out float vSeed;
flat out vec3 vRight;
void main() {
  float grow = rise(aTree.xy);
  float h = aTree.z * grow, r = h * (0.36 + 0.12 * fract(aTree.w * 13.0));
  vec3 right = normalize(vec3(uFace.z, 0.0, -uFace.x));
  float sway = sin(uTime * (1.1 + aTree.w) + aTree.x * 0.05) * (0.012 + uWind * 0.0011) * aCorner.y * h;
  vec3 p = vec3(aTree.x, hop(aTree.xy), aTree.y) + right * (aCorner.x * r + sway) + vec3(0.0, aCorner.y * h, 0.0);
  vC = aCorner;
  vAt = p;
  vSeed = aTree.w;
  vRight = right;
  gl_Position = uClip * vec4(p.x, p.y * uFlip, p.z, 1.0);
}`
const CROWN = `
/** A lumpy crown on a short trunk, or a fir. Returns how solid the tree is here. */
uniform float uFirs, uBare;
bool fir(float seed) { return fract(seed * 5.3) < uFirs; }
float crown(vec2 c, float seed, out vec2 q) {
  if (fir(seed)) {
    q = vec2(c.x * 1.5, (c.y - 0.42) * 1.2);
    float tier = fract(c.y * 5.0 + seed);
    float wide = (1.0 - c.y) * 0.62 * (0.72 + 0.34 * (1.0 - tier)) + 0.02 * sin(c.y * 60.0 + seed * 50.0);
    return max(min(wide - abs(c.x), c.y - 0.08), c.y < 0.12 ? 0.05 - abs(c.x) : -1.0);
  }
  q = vec2(c.x, (c.y - 0.60) / 0.42);
  float a = atan(q.y, q.x);
  float edge = 0.84 + 0.10 * sin(a * 5.0 + seed * 40.0) + 0.07 * sin(a * 9.0 + seed * 90.0);
  float leaf = edge - length(q);
  if (uBare > 0.01) leaf -= uBare * (0.30 + 0.34 * sin(q.x * 17.0 + seed * 60.0) * sin(q.y * 14.0 + q.x * 9.0 + seed * 30.0));
  float trunk = 0.07 - abs(c.x) + step(0.34, c.y) * -1.0;
  return max(leaf, trunk * 0.8);
}
`
export const TREE_F = `${HEAD}${WORLD}${LIGHT}${CROWN}
in vec2 vC;
in vec3 vAt;
flat in float vSeed;
flat in vec3 vRight;
uniform vec3 uFace, uLeaf;
out vec4 o;
void main() {
  vec2 q;
  float k = crown(vC, vSeed, q);
  float w = fwidth(k);
  float a = clamp(k / max(w, 0.001) + 0.5, 0.0, 1.0);
  if (a < 0.04) discard;
  float z = sqrt(max(1.0 - dot(q, q), 0.0));
  vec3 n = normalize(vRight * q.x + vec3(0.0, q.y, 0.0) + uFace * z);
  float clump = texture(uNoise, vec3(q * 0.09 + vSeed, vSeed)).g;
  vec3 paint = mix(uLeaf, uLeaf.grb * vec3(0.9, 0.8, 0.7), step(0.86, vSeed) * 0.5) * (0.45 + 0.95 * clump) * (0.75 + 0.5 * fract(vSeed * 7.0));
  if (fir(vSeed)) paint = vec3(0.020, 0.048, 0.024) * (0.5 + 1.0 * clump);
  else if (vC.y < 0.3) paint = vec3(0.05, 0.035, 0.025);
  paint = mix(paint, vec3(0.8, 0.85, 0.93), uSnowy * smoothstep(0.05, 0.5, n.y + (clump - 0.5) * 0.8));
  vec3 c = paint * lightOn(vAt + n * 1.5, n, mix(0.35, 1.0, clamp(vC.y, 0.0, 1.0)));
  c += paint * vec3(1.0, 0.6, 0.3) * uNight * 0.35 * power(vAt.xz);
  o = vec4(air(c, vAt), a);
}`
export const TREE_SHADOW_F = `${HEAD}${CROWN}
in vec2 vC;
in vec3 vAt;
flat in float vSeed;
flat in vec3 vRight;
void main() {
  vec2 q;
  if (crown(vC, vSeed, q) < 0.0) discard;
}`

export const BEACON_V = `${HEAD}${WORLD}
layout(location = 0) in vec4 aBeacon;
uniform float uFlip, uPixel;
out float vOn;
out vec3 vAt;
void main() {
  vAt = aBeacon.xyz;
  vAt.y += hop(vAt.xz);
  float beat = fract(uTime * 0.62 + aBeacon.w);
  vOn = (smoothstep(0.0, 0.08, beat) * smoothstep(0.55, 0.2, beat) * 0.92 + 0.08) * power(vAt.xz);
  gl_Position = uViewProj * vec4(vAt.x, vAt.y * uFlip, vAt.z, 1.0);
  gl_PointSize = clamp(uPixel * 5200.0 / gl_Position.w, 2.0, 14.0) ;
}`
export const BEACON_F = `${HEAD}${WORLD}
in float vOn;
in vec3 vAt;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  o = vec4(vec3(1.0, 0.07, 0.04) * a * a * vOn * 5.0 * max(uNight, uGloom * 0.5) * exp(-distance(vAt, uEye) / uAir.x), 0.0);
}`

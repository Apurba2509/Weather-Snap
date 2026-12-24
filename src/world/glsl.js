// Shader code shared by everything that stands in the city's light.

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp sampler2DShadow;
`

export const SCREEN = `#version 300 es
void main() {
  vec2 v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(v * 2.0 - 1.0, 1.0, 1.0);
}`

export const WORLD = `
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform float uTime;
uniform sampler3D uNoise;
uniform vec3 uKeyDir, uKey, uSunDir;                 // main light: the sun, or the moon after dark
uniform vec3 uAmbient, uZenith, uMid, uHorizonC, uGlow, uCityGlow;
uniform float uNight, uGloom, uCover, uWet, uSnowy, uFlash, uWind;
uniform vec2 uDrift, uWindTo;
uniform vec4 uAir;                                   // sight in metres, ground mist, its height, low sun
uniform vec4 uStrikes[3];                            // x, z, seconds since, strength
uniform vec4 uSign;                                  // where the numerals hang, and how strongly they light the city
uniform vec3 uSignC;

float hash1(float n) { return fract(sin(n) * 43758.5453); }
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 q) { return textureLod(uNoise, vec3(q, 0.37), 0.0).r; }

/** The clear sky in any direction, without sun, stars or cloud. */
vec3 sky(vec3 d) {
  float y = clamp(d.y / 0.66, 0.0, 1.0);
  // Low sun colours its own side of the horizon and leaves the other blue.
  vec2 flat2 = normalize(d.xz + 1e-5), sun2 = normalize(uSunDir.xz + 1e-5);
  float side = pow(clamp(dot(flat2, sun2) * 0.5 + 0.5, 0.0, 1.0), 1.4);
  vec3 low = mix(uHorizonC, mix(mix(uHorizonC, uMid, 0.72), uHorizonC, side), uAir.w);
  vec3 c = mix(low, uMid, smoothstep(0.0, 0.44, y));
  c = mix(c, uZenith, smoothstep(0.26, 1.0, y));
  float a = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
  c += uGlow * (exp(-a * 3.4) * 0.34 + exp(-a * 11.0) * 0.5) * (1.0 - 0.8 * uGloom) * (1.0 - uNight);
  c += uCityGlow * exp(-max(d.y, 0.0) * 7.0);
  return c;
}

/** Air between the eye and a point: haze everywhere, mist that pools near the ground. */
vec3 air(vec3 c, vec3 at) {
  vec3 v = at - uEye;
  float far = length(v);
  vec3 d = v / far;
  float clear = exp(-pow(far / uAir.x, 1.3));
  if (uAir.y > 0.0) {
    float h = uAir.z, rise = v.y / h;
    float through = abs(rise) > 0.001 ? (1.0 - exp(-rise)) / rise : 1.0;
    clear *= exp(-uAir.y * exp(-max(uEye.y, 0.0) / h) * through * far);
  }
  vec3 veil = sky(normalize(vec3(d.x, max(d.y, 0.0) * 0.5 + 0.015, d.z)));
  veil += vec3(0.5, 0.56, 0.7) * uFlash * 0.12;
  return mix(veil, c, clear);
}

/** A strike sends a wave through the streets, and everything hops as it passes. */
float hop(vec2 at) {
  float y = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 s = uStrikes[i];
    if (s.w <= 0.0 || s.z > 4.0) continue;
    float k = (distance(at, s.xy) - s.z * 560.0) / 62.0;
    y += s.w * 21.0 * exp(-k * k) * (0.6 + 0.4 * cos(k * 2.0)) * exp(-s.z * 1.05) * smoothstep(0.0, 0.12, s.z);
  }
  return y;
}

/** Lights go out around a strike and come back block by block. */
float power(vec2 at) {
  float on = 1.0;
  for (int i = 0; i < 3; i++) {
    vec4 s = uStrikes[i];
    if (s.w <= 0.0 || s.z > 7.0) continue;
    float d = distance(at, s.xy);
    float hit = step(d, 1150.0) * step(d / 2400.0, s.z);
    float back = 1.3 + hash2(floor(at / 130.0) + 0.5) * 3.2 + d / 700.0;
    float flick = step(0.45, fract(sin(floor(s.z * 26.0) * 12.9 + floor(at.x / 130.0)) * 43758.5));
    on *= mix(1.0, s.z < back ? 0.0 : (s.z < back + 0.35 ? flick : 1.0), hit);
  }
  return on;
}
`

export const LIGHT = `
uniform mat4 uShadowMat;
uniform sampler2DShadow uShadow;
uniform float uShadowOn, uTexel;

float shadow(vec3 at, vec3 n) {
  if (uShadowOn < 0.01) return 1.0;
  vec3 s = (uShadowMat * vec4(at + n * 1.6, 1.0)).xyz;
  vec2 e = abs(s.xy - 0.5);
  float inside = smoothstep(0.5, 0.43, max(e.x, e.y));
  if (inside <= 0.0) return 1.0;
  s.z -= 0.0007;
  float lit = texture(uShadow, s) * 0.28;
  lit += texture(uShadow, s + vec3(uTexel, uTexel * 0.4, 0.0)) * 0.18;
  lit += texture(uShadow, s + vec3(-uTexel, -uTexel * 0.4, 0.0)) * 0.18;
  lit += texture(uShadow, s + vec3(-uTexel * 0.4, uTexel, 0.0)) * 0.18;
  lit += texture(uShadow, s + vec3(uTexel * 0.4, -uTexel, 0.0)) * 0.18;
  return mix(1.0, lit, inside * uShadowOn);
}

/** Shadows of the clouds overhead, sliding across the city. */
float underCloud(vec2 at) {
  vec2 q = (at + uKeyDir.xz / max(uKeyDir.y, 0.25) * 1100.0) / 900.0;
  float b = textureLod(uNoise, vec3(q.x * 0.105 + uDrift.x, 0.27, q.y * 0.105 + uDrift.y), 0.0).r;
  return 1.0 - 0.72 * smoothstep(0.0, 0.22, b - (1.0 - uCover * 0.98)) * (1.0 - uGloom);
}

/** All light arriving at a surface. */
vec3 lightOn(vec3 at, vec3 n, float open) {
  float facing = max(dot(n, uKeyDir), 0.0);
  vec3 c = vec3(0.0);
  if (facing > 0.0) c += uKey * facing * shadow(at, n) * underCloud(at.xz);
  vec3 dome = mix(uHorizonC * 0.42 + uMid * 0.2, uAmbient, n.y * 0.5 + 0.5);
  c += dome * open * 0.92;
  vec3 s = uSign.xyz - at;
  float far = dot(s, s);
  c += uSignC * uSign.w * (0.35 + 0.65 * max(dot(n, s) / sqrt(far), 0.0)) / (1.0 + far / 52000.0);
  if (uFlash > 0.004) {
    vec3 b = vec3(uStrikes[0].x, 330.0, uStrikes[0].y) - at;
    float d2 = dot(b, b);
    c += vec3(0.62, 0.74, 1.0) * uFlash * (0.25 + 0.75 * max(dot(n, b) / sqrt(d2), 0.0)) * (0.35 + 3.4 / (1.0 + d2 / 160000.0));
  }
  return c;
}
`

/** What polished things see around them: sky with cloud above, the city below. */
export const MIRRORED = `
vec3 around(vec3 d) {
  vec3 up = vec3(d.x, abs(d.y), d.z);
  vec3 c = sky(up);
  if (d.y > 0.0) {
    vec2 q = d.xz / (d.y + 0.22) * 0.16 + uDrift;
    float b = n2(q) * 0.75 + n2(q * 3.1) * 0.25;
    float cloud = smoothstep(0.0, 0.3, b - (1.0 - uCover)) * smoothstep(0.02, 0.25, d.y);
    c = mix(c, uKey * 0.5 * (0.5 + 0.5 * n2(q * 2.0 + 0.3)) + uAmbient * 0.75, cloud * 0.85);
    float sun = max(dot(d, uKeyDir), 0.0);
    c += uKey * pow(sun, 420.0) * 7.0 * (1.0 - uGloom);
  } else {
    vec3 floor3 = vec3(0.10, 0.10, 0.095) * (uAmbient + uKey * 0.4) + uCityGlow * 1.6;
    c = mix(floor3, c * 0.8, exp(d.y * 5.0));
  }
  return c;
}
`

import { HEAD } from '../glsl.js'

const SPACE = `
uniform sampler3D uNoise;
uniform float uTime;
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 stars(vec3 s) {
  vec3 c = vec3(0.0);
  for (float k = 0.0; k < 2.0; k++) {
    vec3 g = s * (70.0 + 80.0 * k), id = floor(g);
    float r = hash2(id.xy + id.z * 7.3 + k * 11.0);
    if (r > 0.84) {
      vec3 at = vec3(hash2(id.yz + 3.1), hash2(id.zx + 7.7), hash2(id.xy + 1.9)) * 0.6 + 0.2;
      float m = pow((r - 0.84) / 0.16, 5.0);
      c += mix(vec3(0.66, 0.8, 1.0), vec3(1.0, 0.82, 0.62), hash2(id.xz + 1.3)) * smoothstep(0.11 + 0.12 * m, 0.0, length(fract(g) - at)) * (0.16 + 3.4 * m);
    }
  }
  float band = exp(-pow(dot(s, vec3(0.45, 0.31, -0.84)) / 0.24, 2.0));
  float dust = textureLod(uNoise, s * 0.42, 0.0).r;
  return c + vec3(0.13, 0.15, 0.27) * band * dust * dust * (0.35 + 0.65 * textureLod(uNoise, s * 1.7, 0.0).g) * 0.34;
}
`

export const GLOBE_F = `${HEAD}${SPACE}
uniform mat4 uInvRot;
uniform vec2 uRes;
uniform vec3 uEye, uSun, uPin;
uniform sampler2D uDay, uLights, uLand, uSkyCover, uAurora;
uniform float uLive, uShown, uHasAurora, uPinned;             // satellite clouds, pictures and aurora: here yet?
uniform vec4 uStorms[16];
out vec4 o;
const float TAU2 = 6.2831853, PI2 = 3.14159265;

float aurora(vec3 n) {
  float lat = degrees(asin(clamp(n.y, -1.0, 1.0)));
  float row = (abs(lat) - 41.0) / 49.0;
  if (row < 0.0) return 0.0;
  float u = atan(n.x, n.z) / TAU2;
  return textureLod(uAurora, vec2(u, (row * 0.98 + 0.01) * 0.5 + (lat < 0.0 ? 0.5 : 0.0)), 0.0).r;
}
vec3 curtain(vec3 n, float a) {
  float lon = atan(n.x, n.z);
  float fold = textureLod(uNoise, vec3(lon * 1.4 + uTime * 0.012, n.y * 5.0, uTime * 0.01), 0.0).r;
  float ray2 = textureLod(uNoise, vec3(lon * 7.0 + fold * 0.4, n.y * 2.0, uTime * 0.03), 0.0).g;
  float k = a * (0.35 + 1.1 * fold) * (0.5 + 0.9 * ray2);
  return mix(vec3(0.10, 1.0, 0.42), vec3(0.55, 0.22, 1.0), smoothstep(0.55, 0.95, fold) * 0.6) * k;
}

void main() {
  vec4 q = uInvRot * vec4(gl_FragCoord.xy / uRes * 2.0 - 1.0, 1.0, 1.0);
  vec3 d = normalize(q.xyz / q.w);
  float b = dot(uEye, d), e2 = dot(uEye, uEye);
  float p = sqrt(max(e2 - b * b, 0.0));              // how close this ray passes to the centre
  float w = max(fwidth(p), 1e-5);
  float hit = b < 0.0 ? clamp((1.0 - p) / w + 0.5, 0.0, 1.0) : 0.0;

  // Space, and the sun if it is in view.
  vec3 c = stars(d);
  float s = acos(clamp(dot(d, uSun), -1.0, 1.0));
  c += vec3(1.0, 0.93, 0.82) * (smoothstep(0.024, 0.019, s) * 22.0 + exp(-s * 16.0) * 0.9 + exp(-s * 4.0) * 0.10);

  // The thin shell of air, blue by day and copper along the terminator.
  if (b < 0.0) {
    vec3 near = normalize(uEye - d * b);
    float h = max(p - 1.0, 0.0), up = dot(near, uSun);
    vec3 tint = mix(vec3(1.0, 0.36, 0.10), vec3(0.24, 0.54, 1.0), smoothstep(-0.04, 0.26, up));
    c += tint * (exp(-h / 0.011) * 1.15 + exp(-h / 0.045) * 0.30) * smoothstep(-0.30, 0.12, up) * (1.0 - hit);
    if (uHasAurora > 0.5 && hit < 1.0) c += curtain(near, aurora(near)) * exp(-h / 0.030) * 2.6 * smoothstep(0.12, -0.12, up);
  }

  if (hit > 0.0) {
    float t = -b - sqrt(max(b * b - e2 + 1.0, 0.0));
    vec3 n = normalize(uEye + d * t);
    float lat = asin(clamp(n.y, -1.0, 1.0)), lon = atan(n.x, n.z);
    // The map wraps at the date line; pick whichever copy has no jump in it.
    float u0 = lon / TAU2 + 0.5, u1 = fract(u0 + 0.5) - 0.5;
    vec2 uv = vec2(fwidth(u0) < fwidth(u1) + 1e-5 ? u0 : u1, 0.5 - lat / PI2);
    vec3 east = normalize(vec3(n.z, 0.0, -n.x) + vec3(1e-6, 0.0, 0.0)), north = cross(n, east);
    float shrink = max(cos(lat), 0.12);

    vec3 land = texture(uLand, uv).rgb;
    vec2 px = vec2(1.0 / 2048.0, 1.0 / 1024.0);
    float hx = texture(uLand, uv + vec2(px.x, 0.0)).r - texture(uLand, uv - vec2(px.x, 0.0)).r;
    float hy = texture(uLand, uv + vec2(0.0, px.y)).r - texture(uLand, uv - vec2(0.0, px.y)).r;
    vec3 bump = normalize(n - (east * hx - north * hy) * 1.7);
    float sun = dot(n, uSun), lit = smoothstep(-0.10, 0.16, sun);
    float slope = clamp(dot(bump, uSun) - sun, -0.5, 0.5);

    vec3 day = pow(texture(uDay, uv).rgb, vec3(2.2));
    float grey = dot(day, vec3(0.3, 0.59, 0.11));
    day = mix(vec3(grey), day, 1.22) * 1.22;
    vec3 warm = mix(vec3(1.0, 0.44, 0.20), vec3(1.0, 0.985, 0.96), smoothstep(-0.02, 0.34, sun));
    vec3 col = day * warm * (max(sun, 0.0) * 1.15 + 0.05) * lit * (1.0 + slope * 3.2);

    // Sunlight glancing off the sea.
    float sea = smoothstep(0.35, 0.65, land.g);
    vec3 half3 = normalize(uSun - d);
    float g = max(dot(normalize(n + (textureLod(uNoise, n * 9.0, 0.0).rgr - 0.5) * 0.035), half3), 0.0);
    col += warm * sea * (pow(g, 160.0) * 1.1 + pow(g, 22.0) * 0.16) * lit;

    // Clouds, straight from the weather satellites.
    vec2 toSun = vec2(dot(uSun, east) / (TAU2 * shrink), -dot(uSun, north) / PI2);
    float sky1, sky2;
    if (uLive > 0.01) {
      // Infrared: cold is white. Towards the poles the ground is cold too, so
      // it takes more to count as cloud there, and past 66 degrees nothing is seen.
      float cold = smoothstep(0.42, 1.02, abs(lat));
      vec2 from = mix(vec2(0.66, 0.965), vec2(0.88, 0.995), cold);
      float fine = textureLod(uNoise, n * 7.0, 0.0).g * 0.55 + textureLod(uNoise, n * 19.0, 0.0).g * 0.45 - 0.5;
      sky1 = smoothstep(from.x, from.y, texture(uSkyCover, uv).r + fine * 0.035);
      sky2 = smoothstep(from.x, from.y, texture(uSkyCover, uv + toSun * 0.0065).r);
      float unseen = smoothstep(1.08, 1.22, abs(lat));
      sky1 = mix(sky1, smoothstep(0.5, 0.95, textureLod(uNoise, n * 0.9, 0.0).r * 0.7 + fine * 0.6 + 0.2), unseen);
    } else {
      sky1 = smoothstep(0.52, 0.95, textureLod(uNoise, n * 0.55 + vec3(uTime * 0.0006, 0.0, 0.0), 0.0).r * 0.7 + textureLod(uNoise, n * 2.1, 0.0).g * 0.3);
      sky2 = sky1 * 0.8;
    }
    float night = 1.0 - smoothstep(-0.16, 0.04, sun);
    col *= 1.0 - 0.55 * sky2 * lit;

    // City lights, under the clouds and only after dark.
    vec3 lamps = texture(uLights, uv).rgb;
    float glow = clamp((lamps.r - lamps.b * 0.52 - 0.015) / 0.27, 0.0, 1.4);
    col += mix(vec3(1.0, 0.45, 0.13), vec3(1.0, 0.80, 0.50), glow * 0.7) * pow(glow, 1.7) * 3.1 * night * (1.0 - 0.8 * sky1);
    col += day * vec3(0.35, 0.55, 1.0) * 0.022 * night;

    vec3 white = warm * (max(sun, 0.0) * 1.12 + 0.03) * lit * (0.78 + 0.6 * clamp(sky1 - sky2 + 0.35, 0.0, 1.0)) + vec3(0.006, 0.009, 0.018) * night;
    col = mix(col, white, smoothstep(0.04, 0.92, sky1) * 0.94);

    // Thunderstorms, where they are happening now.
    for (int i = 0; i < 16; i++) {
      if (uStorms[i].w <= 0.0) break;
      float a = 1.0 - dot(n, uStorms[i].xyz);
      if (a > 0.012) continue;
      float beat = floor(uTime * 2.2 + uStorms[i].w * 31.0), r = hash2(vec2(beat, uStorms[i].w * 97.0));
      vec3 off = (vec3(hash2(vec2(beat, 1.0)), hash2(vec2(beat, 2.0)), hash2(vec2(beat, 3.0))) - 0.5) * 0.09;
      float near = 1.0 - dot(n, normalize(uStorms[i].xyz + off));
      col += vec3(0.62, 0.72, 1.0) * step(0.62, r) * exp(-fract(uTime * 2.2 + uStorms[i].w * 31.0) * 5.0) * exp(-near * 2600.0) * (0.4 + sky1) * (0.5 + 2.2 * night);
    }
    if (uHasAurora > 0.5) col += curtain(n, aurora(n)) * 1.5 * smoothstep(0.10, -0.14, sun);

    // Looking through more air towards the edge.
    float rim = pow(1.0 - max(dot(n, -d), 0.0), 3.2);
    col = mix(col, mix(vec3(0.95, 0.40, 0.16), vec3(0.30, 0.58, 1.0), smoothstep(-0.02, 0.30, sun)) * 0.95, rim * 0.82 * smoothstep(-0.22, 0.14, sun));

    // Where we are, or are going.
    float a = acos(clamp(dot(n, uPin), -1.0, 1.0));
    float wave = fract(uTime * 0.55);
    float line = fwidth(a) * 1.3;
    col += vec3(1.0, 0.82, 0.28) * (smoothstep(line * 1.6, 0.0, abs(a - 0.012 - wave * 0.05)) * (1.0 - wave) * 1.5 + smoothstep(0.0065 + line, 0.0065, a) * 2.2) * uPinned;
    c = mix(c, mix(vec3(0.012, 0.03, 0.07) + vec3(0.10, 0.22, 0.46) * rim, col, uShown), hit);
  }
  o = vec4(max(c, 0.0), 1.0);
}`

/** Rivers of air: each line is fixed, and a bright head runs along it. */
export const STREAM_V = `${HEAD}
layout(location = 0) in vec3 aAt;
layout(location = 1) in vec3 aAhead;
layout(location = 2) in vec4 aLine;                  // how far along, side, speed, phase
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform vec2 uRes;
uniform float uDense;
out vec4 vLine;
out float vFace;
void main() {
  vec3 p = aAt * (1.006 + aLine.z * 0.014);
  vec4 a = uViewProj * vec4(p, 1.0), b = uViewProj * vec4(p + aAhead * 0.01, 1.0);
  vec2 dir = normalize((b.xy / b.w - a.xy / a.w) * uRes + 1e-6);
  a.xy += vec2(-dir.y, dir.x) * aLine.y * (0.55 + aLine.z * 1.15) * uDense * 2.0 / uRes * a.w;
  vLine = aLine;
  vec3 v = uEye - p;
  vFace = dot(normalize(v), normalize(aAt));
  gl_Position = a;
}`
export const STREAM_F = `${HEAD}
in vec4 vLine;
in float vFace;
uniform float uTime, uStream;
out vec4 o;
void main() {
  if (vFace < 0.02) discard;
  float behind = fract(uTime * (0.10 + vLine.z * 0.22) + vLine.w) * 1.35 - vLine.x;
  float tail = step(0.0, behind) * exp(-behind * 5.5) * smoothstep(0.0, 0.08, vLine.x) * smoothstep(1.0, 0.9, vLine.x);
  vec3 slow = vec3(0.10, 0.34, 0.75), quick = vec3(0.35, 0.95, 1.0), jet = vec3(1.0, 0.55, 0.85);
  vec3 c = mix(mix(slow, quick, smoothstep(0.1, 0.45, vLine.z)), jet, smoothstep(0.5, 0.95, vLine.z));
  float soft = 1.0 - vLine.y * vLine.y;
  o = vec4(c * tail * soft * (0.22 + 0.95 * vLine.z) * uStream * smoothstep(0.02, 0.3, vFace), 0.0);
}`

/** Small solid temperatures, standing where the weather is wildest. */
export const MARK_V = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
uniform mat4 uViewProj, uModel;
out vec3 vAt, vNorm, vLocal;
void main() {
  vec4 p = uModel * vec4(aPos, 1.0);
  vAt = p.xyz;
  vNorm = mat3(uModel) * aNorm;
  vLocal = aPos;
  gl_Position = uViewProj * p;
}`
export const MARK_F = `${HEAD}
in vec3 vAt, vNorm, vLocal;
uniform vec3 uEye, uSun, uHeat;
uniform float uGlowUp;
out vec4 o;
void main() {
  vec3 n = normalize(vNorm), v = normalize(vAt - uEye);
  float sun = max(dot(n, uSun), 0.0), front = max(dot(n, -v), 0.0);
  float up = 0.5 + 0.5 * vLocal.y;
  vec3 c = uHeat * (0.50 + 0.45 * sun + 0.34 * front) * (0.72 + 0.4 * up);
  c += uHeat * pow(1.0 - front, 2.0) * 0.8 + pow(max(dot(reflect(v, n), uSun), 0.0), 40.0) * 0.7;
  o = vec4(c * (1.0 + uGlowUp * 0.9), 1.0);
}`

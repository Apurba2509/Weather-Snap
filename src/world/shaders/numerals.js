import { HEAD, WORLD, LIGHT, MIRRORED } from '../glsl.js'

export const NUMERAL_V = `${HEAD}${WORLD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
uniform mat4 uModel;
uniform mat4 uClip;
uniform float uFlip;
out vec3 vAt, vNorm, vLocal;
void main() {
  vec4 p = uModel * vec4(aPos, 1.0);
  vAt = p.xyz;
  vNorm = mat3(uModel) * aNorm;
  vLocal = aPos;
  gl_Position = uClip * vec4(p.x, p.y * uFlip, p.z, 1.0);
}`

export const NUMERAL_F = `${HEAD}${WORLD}${LIGHT}${MIRRORED}
in vec3 vAt, vNorm, vLocal;
uniform vec3 uHeat;                                  // the colour of this temperature
uniform vec4 uMatter;                                // ice, molten, wet, glow
out vec4 o;

void main() {
  vec3 n = normalize(vNorm);
  vec3 view = normalize(vAt - uEye);
  vec3 l = vLocal;
  float ice = uMatter.x, molten = uMatter.y, wet = uMatter.z;

  // Rain runs down it in sheets; ice is faceted; still metal is flawless.
  if (wet > 0.01) {
    float run = texture(uNoise, vec3(l.x * 0.9, l.y * 0.16 + uTime * 0.09, l.z * 0.6)).g;
    float run2 = texture(uNoise, vec3(l.x * 2.7, l.y * 0.34 + uTime * 0.17, l.z)).g;
    n = normalize(n + vec3(run - 0.5, (run2 - 0.5) * 0.5, run2 - 0.5) * 0.24 * wet);
  }
  if (ice > 0.01) {
    vec3 facet = texture(uNoise, l * 0.33).rgr - 0.5;
    n = normalize(n + facet * 0.34 * ice);
  }

  // The faces swell very slightly, so the skyline slides across them like chrome.
  float front = smoothstep(0.9, 1.0, abs(dot(n, normalize(vec3(-view.x, 0.0, -view.z)))));
  vec3 bent = normalize(n + vec3(0.0, (l.y - 0.46) * 0.95, 0.0) * front + (texture(uNoise, vec3(l.xy * 0.16, 0.4)).rgr - 0.5) * 0.10 * front);
  vec3 r = reflect(view, bent);
  float f = pow(1.0 - max(dot(-view, n), 0.0), 5.0);
  vec3 seen = around(r);
  vec3 lit = lightOn(vAt, n, 0.75 + 0.25 * n.y);

  // Lacquered metal: its own colour first, the real sky sliding over it.
  // It gets a studio fill from our side, because we usually look at it against the sun.
  float fill = 0.55 + 0.45 * max(dot(-view, n), 0.0);
  vec3 c = uHeat * (lit * 0.55 + (uAmbient * 0.55 + uKey * 0.30 + uHorizonC * 0.22) * fill * (1.0 - uNight));
  c *= 0.70 + 0.24 * smoothstep(0.0, 1.0, l.y);
  c += seen * (uHeat * uHeat * 0.52 + 0.045 + 0.9 * f) * mix(0.85, 1.0, wet) * mix(1.0, 0.7, uNight);
  c = max(mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 1.12), 0.0);
  vec3 h = normalize(uKeyDir - view);
  float sh = shadow(vAt, n);
  c += uKey * (pow(max(dot(n, h), 0.0), 620.0) * 9.0 + pow(max(dot(n, h), 0.0), 46.0) * 0.32) * sh;

  if (ice > 0.01) {
    // Look into the ice: cracks and trapped air at several depths.
    vec3 into = refract(view, n, 0.76);
    float deep = 0.0;
    for (float i = 0.0; i < 4.0; i++) {
      vec3 q = l + into * (0.05 + i * 0.09);
      float k = abs(textureLod(uNoise, q * 0.55 + i * 0.13, 0.0).r - 0.5);
      deep += smoothstep(0.022, 0.0, k) * (0.62 - i * 0.12);
      deep += smoothstep(0.86, 1.0, textureLod(uNoise, q * 1.9, 0.0).g) * 0.12;
    }
    float inside = pow(max(dot(-view, -uKeyDir), 0.0), 3.0);
    vec3 body = mix(vec3(0.16, 0.42, 0.62), vec3(0.62, 0.86, 1.0), 0.35 + 0.4 * n.y) * (uAmbient * 0.75 + uKey * (0.18 + 0.5 * inside * sh) + uSignC * 0.05);
    body += (uAmbient + uKey * 0.5) * deep * 0.75;
    body = mix(body, seen, clamp(0.10 + 0.9 * f, 0.0, 1.0));
    float rime = smoothstep(0.35, 0.95, n.y + (texture(uNoise, l * 1.4).g - 0.5) * 0.9);
    body = mix(body, vec3(0.86, 0.93, 1.0) * lit, rime * 0.8);
    body += uKey * pow(max(dot(n, h), 0.0), 240.0) * 4.0 * sh;
    c = mix(c, body, ice);
  }
  if (molten > 0.01) {
    vec3 q = l * 0.42 + vec3(0.0, uTime * 0.006, 0.0);
    float a = textureLod(uNoise, q, 0.0).r + (textureLod(uNoise, q * 3.1, 0.0).g - 0.5) * 0.35;
    float vein = smoothstep(0.13, 0.0, abs(a - 0.5));
    float beat = 0.8 + 0.2 * sin(uTime * 1.3 + l.x * 3.0);
    c = mix(c, c * vec3(0.42, 0.3, 0.3), molten * (1.0 - vein) * 0.75);
    c += (vec3(2.6, 0.62, 0.08) * vein + vec3(3.4, 1.9, 0.5) * vein * vein * vein) * molten * beat;
  }

  // Snow settles on every ledge.
  float cap = uSnowy * smoothstep(0.5, 0.82, n.y + (texture(uNoise, l * 1.7).g - 0.5) * 0.35);
  c = mix(c, vec3(0.86, 0.91, 1.0) * lit, cap);

  // After dark it is lit from within, brightest along its edges.
  float rim = 1.0 - smoothstep(0.55, 0.999, abs(n.z));
  float flat3 = 0.24 + 0.15 * l.y + 0.07 * (textureLod(uNoise, l * 0.5 + uTime * 0.004, 0.0).r - 0.5);
  c += uHeat * uMatter.w * mix(flat3, 0.95, rim) * (1.0 - cap * 0.7) + uHeat * uHeat * uMatter.w * rim * 0.5;
  c += vec3(0.6, 0.72, 1.0) * uFlash * 0.35 * (0.3 + 0.7 * max(n.y, 0.0));

  // Haze softens it, but the reading always comes through.
  vec3 hazed = air(c, vAt);
  o = vec4(mix(c, hazed, 0.55), 1.0);
}`

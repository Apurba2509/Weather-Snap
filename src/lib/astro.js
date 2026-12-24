// Low-precision sun and moon positions (good to a fraction of a degree),
// enough to put both where they really are above a place at a given moment.
const { sin, cos, tan, asin, acos, atan2, PI } = Math
const RAD = PI / 180
const OBLIQUITY = RAD * 23.4397

const daysSinceJ2000 = (unix) => unix / 86400 + 2440587.5 - 2451545
const declination = (l, b) =>
  asin(sin(b) * cos(OBLIQUITY) + cos(b) * sin(OBLIQUITY) * sin(l))
const rightAscension = (l, b) =>
  atan2(sin(l) * cos(OBLIQUITY) - tan(b) * sin(OBLIQUITY), cos(l))

function sunCoords(d) {
  const m = RAD * (357.5291 + 0.98560028 * d)
  const centre = RAD * (1.9148 * sin(m) + 0.02 * sin(2 * m) + 0.0003 * sin(3 * m))
  const l = m + centre + RAD * 102.9372 + PI
  return { ra: rightAscension(l, 0), dec: declination(l, 0) }
}

function moonCoords(d) {
  const l = RAD * (218.316 + 13.176396 * d)
  const m = RAD * (134.963 + 13.064993 * d)
  const f = RAD * (93.272 + 13.22935 * d)
  const lng = l + RAD * 6.289 * sin(m)
  const lat = RAD * 5.128 * sin(f)
  return { ra: rightAscension(lng, lat), dec: declination(lng, lat), dist: 385001 - 20905 * cos(m) }
}

/** Azimuth is measured from south, positive towards west. Both in radians. */
function horizontal(d, coords, lat, lon) {
  const phi = RAD * lat
  const h = RAD * (280.16 + 360.9856235 * d) + RAD * lon - coords.ra
  return {
    altitude: asin(sin(phi) * sin(coords.dec) + cos(phi) * cos(coords.dec) * cos(h)),
    azimuth: atan2(sin(h), cos(h) * sin(phi) - tan(coords.dec) * cos(phi)),
  }
}

export function sunPosition(unix, lat, lon) {
  const d = daysSinceJ2000(unix)
  return horizontal(d, sunCoords(d), lat, lon)
}

export function moonPosition(unix, lat, lon) {
  const d = daysSinceJ2000(unix)
  return horizontal(d, moonCoords(d), lat, lon)
}

/** 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter. */
export function moonPhase(unix) {
  const d = daysSinceJ2000(unix)
  const s = sunCoords(d)
  const m = moonCoords(d)
  const sunDist = 149598000
  const phi = acos(sin(s.dec) * sin(m.dec) + cos(s.dec) * cos(m.dec) * cos(s.ra - m.ra))
  const inc = atan2(sunDist * sin(phi), m.dist - sunDist * cos(phi))
  const angle = atan2(
    cos(s.dec) * sin(s.ra - m.ra),
    sin(s.dec) * cos(m.dec) - cos(s.dec) * sin(m.dec) * cos(s.ra - m.ra),
  )
  return 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / PI
}

/** The spot on Earth where the sun is straight overhead, in degrees. */
export function subsolarPoint(unix) {
  const d = daysSinceJ2000(unix)
  const { ra, dec } = sunCoords(d)
  const lon = ra / RAD - (280.16 + 360.9856235 * d)
  return { lat: dec / RAD, lon: ((((lon + 180) % 360) + 360) % 360) - 180 }
}

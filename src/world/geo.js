// Everything in the city is measured in metres from the chosen point:
// x runs east, y up, z south.
const EQUATOR = 40075016.686
const RAD = Math.PI / 180

export const tileX = (lon, z) => ((lon + 180) / 360) * 2 ** z
export const tileY = (lat, z) => ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * 2 ** z
export const tileMetres = (lat, z) => (EQUATOR / 2 ** z) * Math.cos(lat * RAD)

/** Map tiles touching a circle around a point, nearest first. */
export function tilesAround(lat, lon, z, radius) {
  const size = tileMetres(lat, z)
  const cx = tileX(lon, z), cy = tileY(lat, z), n = 2 ** z
  const reach = Math.ceil(radius / size)
  const out = []
  for (let y = Math.floor(cy) - reach; y <= Math.floor(cy) + reach; y++) {
    if (y < 0 || y >= n) continue
    for (let x = Math.floor(cx) - reach; x <= Math.floor(cx) + reach; x++) {
      const left = (x - cx) * size, top = (y - cy) * size
      const dx = Math.max(left, 0, -(left + size)), dy = Math.max(top, 0, -(top + size))
      const distance = Math.hypot(dx, dy)
      if (distance <= radius) out.push({ z, x: ((x % n) + n) % n, y, left, top, size, distance })
    }
  }
  return out.sort((a, b) => a.distance - b.distance || Math.hypot(a.left + size / 2, a.top + size / 2) - Math.hypot(b.left + size / 2, b.top + size / 2))
}

/** Unit vector towards a body in the sky; azimuth from south, positive west. */
export const skyVector = ({ altitude, azimuth }) => [
  -Math.cos(altitude) * Math.sin(azimuth),
  Math.sin(altitude),
  Math.cos(altitude) * Math.cos(azimuth),
]

/** The direction the wind blows towards, on the ground. */
export const windVector = (fromDegrees) => [-Math.sin(fromDegrees * RAD), Math.cos(fromDegrees * RAD)]

/** Unit vector from the centre of the Earth. y is north, z faces 0°E 0°N. */
export const globeVector = (lat, lon) => [
  Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD),
]
export const globeLatLon = ([x, y, z]) => [Math.asin(Math.min(Math.max(y, -1), 1)) / RAD, Math.atan2(x, z) / RAD]

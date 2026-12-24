import { globeVector } from '../world/geo.js'

// Five thousand cities, so that a click anywhere on the globe has a name.
let list = null
const country = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })

export const loadCities = () => (list ??= fetch('/earth/cities.txt').then((r) => (r.ok ? r.text() : Promise.reject(r.status))).then(parseCities).catch((e) => { list = null; throw e }))

export const parseCities = (text) => text.split('\n').map((row) => {
  const [name, code, lat, lon, thousands] = row.split(';')
  return { name, code, lat: +lat, lon: +lon, size: +thousands, at: globeVector(+lat, +lon) }
})

const KM = 6371

/** The city someone most likely meant by pointing here: a big one close by, or else the nearest. */
export function cityNear(cities, lat, lon, reach = 120) {
  const p = globeVector(lat, lon)
  let nearest = null, least = Infinity, big = null
  for (const c of cities) {
    const km = Math.acos(Math.min(1, p[0] * c.at[0] + p[1] * c.at[1] + p[2] * c.at[2])) * KM
    if (km < least) { least = km; nearest = c }
    if (km < reach && (!big || c.size > big.size)) big = c
  }
  return big ? { city: big, km: 0 } : { city: nearest, km: least }
}

const ocean = (lat, lon) =>
  lat > 70 ? 'Arctic Ocean' : lat < -58 ? 'Southern Ocean'
    : lon > 25 && lon < (lat < 0 ? 130 : 98) && lat < 26 ? 'Indian Ocean'
      : lon > -70 + Math.max(lat, 0) * -0.35 && lon < 25 ? (lat > 0 ? 'North Atlantic' : 'South Atlantic')
        : lat > 0 ? 'North Pacific' : 'South Pacific'

/** Turns a point on the globe into a place to visit. */
export function placeAt(cities, lat, lon, reach) {
  const { city, km } = cityNear(cities, lat, lon, reach)
  const where = city ? country.of(city.code) ?? '' : ''
  if (city && km === 0) return { name: city.name, region: '', country: where, lat: city.lat, lon: city.lon }
  if (city && km < 350) return { name: `Near ${city.name}`, region: '', country: where, lat, lon }
  return { name: ocean(lat, lon), region: '', country: '', lat, lon }
}

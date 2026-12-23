import { sunPosition } from './astro.js'

const FORECAST = 'https://api.open-meteo.com/v1/forecast'
const AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality'
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search'
const REVERSE = 'https://api.bigdatacloud.net/data/reverse-geocode-client'

const HOURLY = [
  'temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'precipitation',
  'precipitation_probability', 'snowfall', 'snow_depth', 'weather_code', 'cloud_cover',
  'cloud_cover_high', 'pressure_msl', 'visibility', 'wind_speed_10m', 'wind_direction_10m',
  'wind_gusts_10m', 'uv_index',
]

async function getJSON(base, params, signal) {
  const timeout = AbortSignal.timeout(15000)
  const res = await fetch(`${base}?${new URLSearchParams(params)}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!res.ok) throw new Error(`Weather service answered ${res.status}`)
  return res.json()
}

// ---------------------------------------------------------------- places

const toPlace = (r) => ({
  id: r.id, name: r.name, region: r.admin1, country: r.country ?? '',
  lat: r.latitude, lon: r.longitude,
})

export async function searchPlaces(name, signal) {
  const data = await getJSON(GEOCODE, { name, count: 7, language: 'en' }, signal)
  return (data.results ?? []).map(toPlace)
}

const RENAMED = { Calcutta: 'Kolkata', Saigon: 'Ho Chi Minh City', Katmandu: 'Kathmandu', Rangoon: 'Yangon' }
const FALLBACK = { name: 'London', region: 'England', country: 'United Kingdom', lat: 51.5085, lon: -0.1257 }

/** First visit: the city this device's clock is set to. No permission prompt needed. */
export async function guessHome() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!zone.includes('/') || zone.startsWith('Etc')) return FALLBACK
    const city = zone.split('/').pop().replaceAll('_', ' ')
    return (await searchPlaces(RENAMED[city] ?? city))[0] ?? FALLBACK
  } catch {
    return FALLBACK
  }
}

export async function locate() {
  const { coords } = await new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 12000, maximumAge: 600000 }))
  const place = { name: 'Your location', region: '', country: '', lat: coords.latitude, lon: coords.longitude, precise: true }
  try {
    const r = await getJSON(REVERSE, { latitude: place.lat, longitude: place.lon, localityLanguage: 'en' })
    place.name = r.city || r.locality || place.name
    place.region = r.principalSubdivision
    place.country = r.countryName
  } catch { /* the forecast works without a name */ }
  return place
}

// -------------------------------------------------------------- forecast

const cache = new Map()
const FRESH = 10 * 60 * 1000

export async function loadForecast(place, signal) {
  const key = `${place.lat.toFixed(3)},${place.lon.toFixed(3)}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < FRESH) return hit.data

  const where = { latitude: place.lat, longitude: place.lon, timezone: 'auto', timeformat: 'unixtime', past_days: 1 }
  const [weather, air] = await Promise.all([
    getJSON(FORECAST, {
      ...where, forecast_days: 7, hourly: HOURLY.join(),
      daily: 'temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_sum,weather_code',
    }, signal),
    // Air quality is a bonus: never let it take the forecast down with it.
    getJSON(AIR, { ...where, forecast_days: 5, hourly: 'us_aqi' }, signal).catch(() => null),
  ])
  const data = shapeForecast(weather, air)
  cache.set(key, { at: Date.now(), data })
  return data
}

export function shapeForecast(weather, air) {
  const { time, ...hourly } = weather.hourly
  const d = weather.daily
  return {
    zone: weather.timezone,
    start: time[0],
    end: time.at(-1),
    hours: time.length,
    hourly: { ...hourly, us_aqi: air?.hourly?.us_aqi ?? [] },
    days: d.time.map((t, i) => ({
      start: t,
      end: d.time[i + 1] ?? t + 86400,
      high: d.temperature_2m_max[i], low: d.temperature_2m_min[i],
      sunrise: d.sunrise[i], sunset: d.sunset[i],
      rain: d.precipitation_sum[i], code: d.weather_code[i],
    })),
  }
}

/** Weather at any instant: smooth between hours, nearest hour for codes. */
export function sampleAt(data, unix) {
  const x = Math.min(Math.max((unix - data.start) / 3600, 0), data.hours - 1)
  const i = Math.floor(x)
  const f = x - i
  const out = {}
  for (const [key, list] of Object.entries(data.hourly)) {
    const a = list[i]
    const b = list[i + 1] ?? a
    if (a == null) { out[key] = null; continue }
    if (key === 'weather_code') out[key] = f < 0.5 ? a : b
    else if (key === 'wind_direction_10m') out[key] = (a + (((b - a + 540) % 360) - 180) * f + 360) % 360
    else out[key] = a + (b - a) * f
  }
  out.day = data.days.findLast((d) => d.start <= unix) ?? data.days[0]
  return out
}

// ----------------------------------------------------------------- words

const CODES = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light showers', 81: 'Showers', 82: 'Violent showers', 85: 'Snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with heavy hail',
}
export const describe = (code) => CODES[code] ?? 'Unsettled'
export const isStorm = (code) => code >= 95
export const isSnow = (code) => (code >= 71 && code <= 77) || code === 85 || code === 86
export const isFog = (code) => code === 45 || code === 48
export const isWet = (code) => code >= 51 && !isSnow(code)

const kind = (code) =>
  isStorm(code) ? 'Thunderstorms' : isSnow(code) ? 'Snow' : code >= 51 && code <= 57 ? 'Drizzle' : code >= 51 ? 'Rain' : null

/** One plain sentence about the next twelve hours. */
export function outlook(data, unix, clock) {
  const from = Math.min(Math.max(Math.floor((unix - data.start) / 3600), 0), data.hours - 1)
  const to = Math.min(from + 12, data.hours - 1)
  const codes = data.hourly.weather_code
  const at = (i) => clock.hour(data.start + i * 3600)
  const now = kind(codes[from])

  if (now) {
    for (let i = from + 1; i <= to; i++) if (!kind(codes[i])) return `${now} easing off around ${at(i)}.`
    return `${now} on and off for the next ${to - from || 1} hours.`
  }
  for (let i = from + 1; i <= to; i++) {
    const next = kind(codes[i])
    if (next) return `Dry for now. ${next} likely from around ${at(i)}.`
  }
  const temps = data.hourly.temperature_2m
  const change = temps[to] - temps[from]
  if (change <= -5) return `Dry, and ${Math.round(-change)} degrees colder by ${at(to)}.`
  if (change >= 5) return `Dry, and ${Math.round(change)} degrees warmer by ${at(to)}.`
  return `Dry through ${at(to)}, with little change.`
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
export const compass = (deg) => COMPASS[Math.round(deg / 45) % 8]
export const aqiWord = (v) =>
  v <= 50 ? 'Good' : v <= 100 ? 'Moderate' : v <= 150 ? 'Poor for some' : v <= 200 ? 'Unhealthy' : v <= 300 ? 'Very unhealthy' : 'Hazardous'
export const uvWord = (v) => (v < 3 ? 'Low' : v < 6 ? 'Moderate' : v < 8 ? 'High' : v < 11 ? 'Very high' : 'Extreme')

export const degrees = (c, unit) => Math.round(unit === 'F' ? c * 1.8 + 32 : c) || 0
export const showDegrees = (c, unit) => `${degrees(c, unit)}°`.replace('-', '−')

/** Formats times on the clock of the place being viewed, not of this device. */
export function makeClock(timeZone) {
  const f = (options) => {
    const format = new Intl.DateTimeFormat('en-GB', { timeZone, ...options })
    return (unix) => format.format(unix * 1000)
  }
  const time = f({ hour: 'numeric', minute: '2-digit', hour12: true })
  const hour = f({ hour: 'numeric', hour12: true })
  return { time, hour, weekday: f({ weekday: 'long' }), short: f({ weekday: 'short', day: 'numeric' }) }
}

// ------------------------------------------------------- wildest right now

const WORLD = `Kolkata,India,22.57,88.36|Cherrapunji,India,25.28,91.72|Delhi,India,28.65,77.23|Leh,India,34.16,77.58|Jacobabad,Pakistan,28.28,68.44|Dubai,UAE,25.2,55.27|Kuwait City,Kuwait,29.37,47.98|Singapore,Singapore,1.35,103.82|Medan,Indonesia,3.59,98.67|Jakarta,Indonesia,-6.2,106.85|Manila,Philippines,14.6,120.98|Darwin,Australia,-12.46,130.84|Alice Springs,Australia,-23.7,133.88|Sydney,Australia,-33.87,151.21|Wellington,New Zealand,-41.29,174.78|Suva,Fiji,-18.14,178.44|Tokyo,Japan,35.69,139.69|Sapporo,Japan,43.06,141.35|Yakutsk,Russia,62.03,129.73|Oymyakon,Russia,63.46,142.79|Ulaanbaatar,Mongolia,47.91,106.88|Reykjavík,Iceland,64.14,-21.94|Tromsø,Norway,69.65,18.96|Bergen,Norway,60.39,5.32|Longyearbyen,Svalbard,78.22,15.64|London,United Kingdom,51.51,-0.13|Paris,France,48.85,2.35|Zermatt,Switzerland,46.02,7.75|Istanbul,Türkiye,41.01,28.95|Cairo,Egypt,30.06,31.25|Kinshasa,DR Congo,-4.33,15.31|Kampala,Uganda,0.32,32.58|Lagos,Nigeria,6.45,3.39|Antananarivo,Madagascar,-18.91,47.54|Cape Town,South Africa,-33.93,18.42|Johannesburg,South Africa,-26.2,28.04|Timbuktu,Mali,16.77,-3.01|Manaus,Brazil,-3.1,-60.02|São Paulo,Brazil,-23.55,-46.64|La Paz,Bolivia,-16.5,-68.15|Ushuaia,Argentina,-54.81,-68.31|Punta Arenas,Chile,-53.16,-70.91|Bogotá,Colombia,4.61,-74.08|Mexico City,Mexico,19.43,-99.13|Miami,United States,25.77,-80.19|New York,United States,40.71,-74.01|Chicago,United States,41.85,-87.65|Denver,United States,39.74,-104.98|San Francisco,United States,37.77,-122.42|Seattle,United States,47.61,-122.33|Honolulu,United States,21.31,-157.86|Utqiaġvik,United States,71.29,-156.79|Yellowknife,Canada,62.46,-114.35|St. John's,Canada,47.56,-52.71|Nuuk,Greenland,64.18,-51.72`
  .split('|').map((row) => {
    const [name, country, lat, lon] = row.split(',')
    return { name, country, region: '', lat: +lat, lon: +lon }
  })

let wild = null

/** Checks 55 places in one request and picks out the most extreme of them. */
export async function findWildest() {
  if (wild && Date.now() - wild.at < FRESH) return wild.list
  const rows = await getJSON(FORECAST, {
    latitude: WORLD.map((p) => p.lat).join(),
    longitude: WORLD.map((p) => p.lon).join(),
    current: 'temperature_2m,weather_code,wind_speed_10m,precipitation,cloud_cover',
  })
  const list = rankWildest(WORLD.map((place, i) => ({ place, now: rows[i].current })), Date.now() / 1000)
  wild = { at: Date.now(), list }
  return list
}

export function rankWildest(spots, unix) {
  const taken = new Set()
  const picks = []
  const pick = (label, score, detail) => {
    const best = spots
      .filter((s) => !taken.has(s.place.name))
      .map((s) => ({ ...s, score: score(s) }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)[0]
    if (!best) return
    taken.add(best.place.name)
    picks.push({ label, place: best.place, temp: best.now.temperature_2m, detail: detail?.(best.now) })
  }
  pick('Thunderstorm', ({ now }) => (isStorm(now.weather_code) ? now.weather_code + now.precipitation : 0))
  pick('Snowing', ({ now }) => (isSnow(now.weather_code) ? now.weather_code + now.precipitation : 0))
  pick('Heaviest rain', ({ now }) => (isWet(now.weather_code) ? now.precipitation : 0), (n) => `${n.precipitation} mm`)
  pick('Lost in fog', ({ now }) => (isFog(now.weather_code) ? now.weather_code : 0))
  pick('Sun on the horizon', ({ place, now }) => {
    const alt = (sunPosition(unix, place.lat, place.lon).altitude * 180) / Math.PI
    return alt > -5 && alt < 7 && now.cloud_cover < 90 ? 10 - Math.abs(alt - 1) : 0
  })
  pick('Strongest wind', ({ now }) => now.wind_speed_10m, (n) => `${Math.round(n.wind_speed_10m)} km/h`)
  pick('Hottest', ({ now }) => now.temperature_2m + 100)
  pick('Coldest', ({ now }) => 100 - now.temperature_2m)
  return picks
}

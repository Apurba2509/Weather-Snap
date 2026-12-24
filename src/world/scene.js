import { moonPosition, sunPosition } from '../lib/astro.js'
import { isFog, isSnow, isStorm, isWet } from '../lib/weather.js'
import { skyVector, windVector } from './geo.js'
import { clamp, lerp, RAD, smooth, TAU, wrap } from './math.js'

// Share of windows lit, and how busy the streets are, for each hour of the day.
const LIT = [0.26, 0.17, 0.12, 0.1, 0.11, 0.18, 0.32, 0.38, 0.36, 0.34, 0.34, 0.34, 0.34, 0.34, 0.35, 0.37, 0.42, 0.52, 0.62, 0.68, 0.67, 0.6, 0.48, 0.36]
const BUSY = [0.1, 0.06, 0.05, 0.05, 0.09, 0.18, 0.42, 0.72, 0.92, 0.86, 0.72, 0.7, 0.74, 0.7, 0.7, 0.76, 0.9, 1, 0.96, 0.82, 0.64, 0.5, 0.36, 0.2]
const hourly = (list, h) => { const i = Math.floor(h) % 24; return lerp(list[i], list[(i + 1) % 24], h % 1) }

/** Leaves through the year. Tropical trees stay green; northern ones do not. */
function leafColour(lat, unix) {
  const d = new Date(unix * 1000)
  const month = d.getUTCMonth() + d.getUTCDate() / 31
  const m = lat >= 0 ? month : (month + 6) % 12
  const green = [0.052, 0.105, 0.022], fresh = [0.10, 0.19, 0.03], gold = [0.30, 0.13, 0.018], bare = [0.15, 0.115, 0.088]
  const stops = [[0, bare], [2.4, bare], [4, fresh], [6, green], [8.6, green], [9.8, gold], [10.9, gold], [11.7, bare], [12.1, bare]]
  const i = Math.max(1, stops.findIndex(([at]) => at >= m))
  const [a, x] = stops[i - 1], [b, y] = stops[i]
  const seasonal = x.map((v, k) => lerp(v, y[k], (m - a) / (b - a)))
  const much = smooth(30, 44, Math.abs(lat))
  const winter = Math.min(Math.abs(m - 0.9), 12 - Math.abs(m - 0.9))
  return { colour: green.map((v, k) => lerp(v, seasonal[k], much)), bare: much * smooth(2.6, 1.6, winter) }
}

/** Turns a weather reading at a place and moment into settings for the world. */
export function sceneFrom(w, unix, place) {
  const { lat, lon } = place
  const sun = sunPosition(unix, lat, lon), moon = moonPosition(unix, lat, lon)
  const code = w.weather_code ?? 0
  const snowing = isSnow(code), wet = isWet(code)
  const local = clamp((unix - (w.day?.start ?? unix)) / 3600, 0, 23.99)
  const alt = sun.altitude / RAD
  const cover = clamp((w.cloud_cover ?? 0) / 100, wet || snowing ? 0.72 : 0)
  const leaves = leafColour(lat, unix)
  const dusk = Math.max(smooth(5, -5, alt), cover > 0.9 && alt < 14 ? 0.35 : 0)
  return {
    hour: unix / 3600,
    solar: (((unix / 3600 + lon / 15) % 24) + 24) % 24,
    sun: skyVector(sun), moon: skyVector(moon),
    // How far the sky has turned: sidereal time at this longitude.
    sidereal: ((280.16 + 360.9856235 * (unix / 86400 + 2440587.5 - 2451545) + lon) % 360) * RAD,
    cover,
    high: clamp((w.cloud_cover_high ?? 0) / 100) * 0.9,
    fog: isFog(code) ? 1 : clamp(1 - (w.visibility ?? 24000) / 5000) * 0.35,
    sight: clamp((w.visibility ?? 24000) * 1.15, 2600, 46000),
    rain: wet ? clamp(0.28 + Math.sqrt(w.precipitation ?? 0) * 0.3) : 0,
    snow: snowing ? clamp(0.35 + Math.sqrt(w.snowfall ?? 0) * 0.5) : 0,
    white: clamp((w.snow_depth ?? 0) * 14 + (snowing ? 0.4 : 0)),
    storm: isStorm(code) ? 1 : 0,
    wind: w.wind_speed_10m ?? 5,
    windTo: windVector(w.wind_direction_10m ?? 270),
    temp: w.temperature_2m ?? 15,
    lit: hourly(LIT, local) * dusk,
    busy: hourly(BUSY, local),
    leaf: leaves.colour, bare: leaves.bare,
  }
}

/**
 * Where the camera looks: towards the equator, swinging after the sun so that
 * sunrise and sunset sit a third of the way in from the edge of the picture.
 */
export function headingAt(solar, lat, unix) {
  const day = unix / 86400 + 2440587.5 - 2451545
  const tilt = 23.44 * RAD * Math.sin(((day - 79.5) / 365.2422) * TAU)
  const phi = Math.min(Math.abs(lat), 66) * RAD * Math.sign(lat || 1)
  const side = lat >= 0 ? 1 : -1
  // Azimuth of sunset, measured from the way we face, and half the length of the day.
  const set = Math.acos(clamp((-Math.sin(tilt) / Math.cos(phi)) * side, -0.82, 0.94))
  const half = Math.acos(clamp(-Math.tan(phi) * Math.tan(tilt), -0.86, 0.86))
  const reach = set - 23 * RAD, hour = wrap(((solar - 12) / 24) * TAU)
  // Follow the sun across by day; glide back to where it will rise by night.
  const night = (hour > 0 ? hour - half : hour + TAU - half) / (TAU - 2 * half)
  const swing = reach * (Math.abs(hour) <= half ? Math.sin((hour / half) * Math.PI * 0.5) : Math.cos(night * Math.PI))
  return lat >= 0 ? swing : Math.PI - swing
}

const LEFT = new Set(['India', 'United Kingdom', 'UK', 'Japan', 'Australia', 'New Zealand', 'Ireland', 'South Africa', 'Pakistan', 'Bangladesh', 'Sri Lanka', 'Nepal', 'Bhutan', 'Thailand', 'Malaysia', 'Singapore', 'Indonesia', 'Hong Kong', 'Kenya', 'Uganda', 'Tanzania', 'Zambia', 'Zimbabwe', 'Botswana', 'Namibia', 'Mozambique', 'Malawi', 'Mauritius', 'Fiji', 'Jamaica', 'Malta', 'Cyprus'])
export const drivesOnLeft = (country) => LEFT.has(country)

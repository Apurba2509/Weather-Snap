import { WORLD } from './weather.js'

// The whole planet in one go: jet stream, temperature and storms on a coarse
// grid, the weather in the places worth watching, and tonight's aurora.
const FORECAST = 'https://api.open-meteo.com/v1/forecast'
const AURORA = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json'

export const GRID = { west: -180, lonStep: 12, cols: 30, south: -75, latStep: 10, rows: 16 }
export const AURORA_GRID = { lonStep: 2, cols: 180, from: 41, rows: 49 }

async function get(url, params, ms = 20000) {
  const res = await fetch(params ? `${url}?${new URLSearchParams(params)}` : url, { signal: AbortSignal.timeout(ms) })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
  return res.json()
}

async function grid() {
  const lat = [], lon = []
  for (let j = 0; j < GRID.rows; j++) for (let i = 0; i < GRID.cols; i++) { lat.push(GRID.south + j * GRID.latStep); lon.push(GRID.west + i * GRID.lonStep) }
  const rows = await get(FORECAST, {
    latitude: lat.join(), longitude: lon.join(), forecast_hours: 1, timeformat: 'unixtime',
    hourly: 'wind_speed_250hPa,wind_direction_250hPa,temperature_2m,weather_code',
  })
  const pick = (key, dp = 0) => rows.map((r) => (r.hourly[key][0] == null ? 0 : +r.hourly[key][0].toFixed(dp)))
  return { speed: pick('wind_speed_250hPa'), from: pick('wind_direction_250hPa'), temp: pick('temperature_2m', 1), code: pick('weather_code') }
}

async function spots() {
  const rows = await get(FORECAST, {
    latitude: WORLD.map((p) => p.lat).join(), longitude: WORLD.map((p) => p.lon).join(),
    current: 'temperature_2m,weather_code,wind_speed_10m,precipitation,cloud_cover',
  })
  return rows.map(({ current: c }) => [c.temperature_2m, c.weather_code, c.wind_speed_10m, c.precipitation, c.cloud_cover])
}

/** Chance of aurora, 0-100, for a band around each pole. */
export function shapeAurora(points) {
  const { lonStep, cols, from, rows } = AURORA_GRID
  const north = new Array(cols * rows).fill(0), south = new Array(cols * rows).fill(0)
  for (const [lon, lat, value] of points) {
    const row = Math.abs(lat) - from
    if (row < 0 || row >= rows || lon % lonStep) continue
    ;(lat > 0 ? north : south)[row * cols + lon / lonStep] = value
  }
  return { north, south }
}

/** The chance of aurora over one place, 0-100. */
export function auroraAt(aurora, lat, lon) {
  const { lonStep, cols, from, rows } = AURORA_GRID
  const row = Math.round(Math.abs(lat)) - from
  if (!aurora || row < 0) return 0
  const band = lat > 0 ? aurora.north : aurora.south
  const col = Math.round((((lon % 360) + 360) % 360) / lonStep) % cols
  let best = 0
  // Lights a few hundred kilometres away still stand above the horizon.
  for (let i = -4; i <= 4; i++) { const r = row + i; if (r >= 0 && r < rows) best = Math.max(best, band[r * cols + col] * (1 - Math.abs(i) * 0.13)) }
  return best
}

export async function gatherPlanet() {
  const [g, s, a] = await Promise.allSettled([grid(), spots(), get(AURORA).then((j) => shapeAurora(j.coordinates))])
  if (g.status === 'rejected' && s.status === 'rejected') throw g.reason
  return { at: Date.now(), grid: g.value ?? null, spots: s.value ?? null, aurora: a.value ?? null }
}

const KEY = 'planet', FRESH = 45 * 60 * 1000
let asking = null

/** One request for everyone, by way of our own cached endpoint when there is one. */
export function loadPlanet() {
  return (asking ??= (async () => {
    try {
      const kept = JSON.parse(localStorage.getItem(KEY))
      if (kept?.grid && Date.now() - kept.at < FRESH) return kept
    } catch { /* nothing kept */ }
    let planet
    try {
      const res = await fetch('/api/planet', { signal: AbortSignal.timeout(20000) })
      if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error('No endpoint here')
      planet = await res.json()
    } catch { planet = await gatherPlanet() }
    try { localStorage.setItem(KEY, JSON.stringify(planet)) } catch { /* private mode */ }
    return planet
  })().finally(() => { setTimeout(() => { asking = null }, FRESH) }).catch((e) => { asking = null; throw e }))
}

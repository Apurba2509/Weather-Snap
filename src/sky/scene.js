import { sunPosition, moonPosition, moonPhase } from '../lib/astro.js'
import { isStorm, isSnow, isFog, isWet } from '../lib/weather.js'

const DEG = 180 / Math.PI
const clamp = (v, lo = 0, hi = 1) => Math.min(Math.max(v, lo), hi)

/** Turns a weather reading at a place and moment into settings for the sky. */
export function sceneFrom(w, unix, place) {
  const sun = sunPosition(unix, place.lat, place.lon)
  const moon = moonPosition(unix, place.lat, place.lon)
  // We always look towards the equator, so the sun crosses the frame the way
  // it does there: left to right in the north, right to left in the south.
  const side = place.lat >= 0 ? 1 : -1
  const code = w.weather_code ?? 0
  const snowing = isSnow(code)
  const wet = isWet(code)
  const windRad = (w.wind_direction_10m ?? 270) / DEG
  const across = -Math.sin(windRad) * -side
  return {
    hour: unix / 3600,
    sunAlt: sun.altitude * DEG, sunX: Math.sin(sun.azimuth) * side,
    moonAlt: moon.altitude * DEG, moonX: Math.sin(moon.azimuth) * side,
    phase: moonPhase(unix), hemisphere: side,
    cover: clamp((w.cloud_cover ?? 0) / 100, wet || snowing ? 0.7 : 0),
    high: clamp((w.cloud_cover_high ?? 0) / 100) * 0.9,
    fog: isFog(code) ? 1 : clamp(1 - (w.visibility ?? 24000) / 8000) * 0.45,
    rain: wet ? clamp(0.28 + Math.sqrt(w.precipitation ?? 0) * 0.3) : 0,
    snow: snowing ? clamp(0.35 + Math.sqrt(w.snowfall ?? 0) * 0.5) : 0,
    white: clamp((w.snow_depth ?? 0) * 12 + (snowing ? 0.4 : 0)),
    storm: isStorm(code) ? 1 : 0,
    wind: w.wind_speed_10m ?? 5,
    windX: Math.abs(across) < 0.25 ? (across < 0 ? -0.25 : 0.25) : across,
    temp: w.temperature_2m ?? 15,
  }
}

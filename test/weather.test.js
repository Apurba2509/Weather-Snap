import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sunPosition, moonPhase } from '../src/lib/astro.js'
import { sampleAt, outlook, makeClock, showDegrees, rankWildest, shapeForecast } from '../src/lib/weather.js'
import { sceneFrom } from '../src/sky/scene.js'
import { heat, skyColours } from '../src/sky/palette.js'

const DEG = 180 / Math.PI
const START = Date.UTC(2026, 5, 1) / 1000
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`)

function forecast(over = {}) {
  const fill = (v) => Array(48).fill(v)
  return shapeForecast({
    timezone: 'UTC',
    hourly: {
      time: fill(0).map((_, i) => START + i * 3600), temperature_2m: fill(20), weather_code: fill(0),
      wind_direction_10m: fill(0), precipitation: fill(0), ...over,
    },
    daily: {
      time: [START, START + 86400], temperature_2m_max: [25, 26], temperature_2m_min: [15, 16],
      sunrise: [START + 14400, START + 100800], sunset: [START + 72000, START + 158400],
      precipitation_sum: [0, 0], weather_code: [0, 0],
    },
  }, null)
}
const clock = makeClock('UTC')
const series = (fn) => Array.from({ length: 48 }, (_, i) => fn(i))

test('sun stands at the textbook height at solstice noon', () => {
  near(sunPosition(Date.UTC(2026, 5, 21, 12, 2) / 1000, 51.5, 0).altitude * DEG, 61.9, 0.3)
  near(sunPosition(Date.UTC(2026, 11, 21, 11, 58) / 1000, 51.5, 0).altitude * DEG, 15.1, 0.3)
})

test('moon phase matches known new and full moons', () => {
  near(moonPhase(Date.UTC(2026, 11, 24, 1, 28) / 1000), 0.5, 0.02)
  const fresh = moonPhase(Date.UTC(2026, 7, 12, 17, 37) / 1000)
  near(Math.min(fresh, 1 - fresh), 0, 0.02)
})

test('sampling interpolates, and wind turns the short way through north', () => {
  const data = forecast({ temperature_2m: series((i) => i), wind_direction_10m: series((i) => (i % 2 ? 10 : 350)) })
  const w = sampleAt(data, START + 1800)
  assert.equal(w.temperature_2m, 0.5)
  assert.equal(w.wind_direction_10m, 0)
  assert.equal(sampleAt(data, START - 1e6).temperature_2m, 0)
  assert.equal(sampleAt(data, START + 1e7).temperature_2m, 47)
  assert.equal(sampleAt(data, START + 90000).day.high, 26)
})

test('outlook says when rain starts and stops', () => {
  const data = forecast({ weather_code: series((i) => (i >= 5 && i < 8 ? 61 : 0)) })
  assert.equal(outlook(data, START, clock), 'Dry for now. Rain likely from around 5 am.')
  assert.equal(outlook(data, START + 5 * 3600, clock), 'Rain easing off around 8 am.')
  assert.match(outlook(data, START + 47 * 3600, clock), /^Dry/)
})

test('degrees use a real minus sign and never show minus zero', () => {
  assert.equal(showDegrees(-0.2, 'C'), '0°')
  assert.equal(showDegrees(-7, 'C'), '−7°')
  assert.equal(showDegrees(0, 'F'), '32°')
})

test('wildest list never repeats a place or invents weather', () => {
  const spot = (name, now) => ({ place: { name, lat: 0, lon: 0 }, now: { temperature_2m: 20, weather_code: 0, wind_speed_10m: 5, precipitation: 0, cloud_cover: 100, ...now } })
  const picks = rankWildest([spot('A', { weather_code: 95 }), spot('B', { temperature_2m: 44 }), spot('C', { temperature_2m: -30 }), spot('D', { wind_speed_10m: 80 })], START)
  assert.deepEqual(picks.map((p) => [p.label, p.place.name]), [['Thunderstorm', 'A'], ['Strongest wind', 'D'], ['Hottest', 'B'], ['Coldest', 'C']])
})

test('the sun crosses left to right in the north, right to left in the south', () => {
  const w = sampleAt(forecast(), START)
  const morning = START + 7 * 3600
  assert.ok(sceneFrom(w, morning, { lat: 50, lon: 0 }).sunX < 0)
  assert.ok(sceneFrom(w, START + 9 * 3600, { lat: -34, lon: 0 }).sunX > 0)
})

test('colours stay finite at every extreme', () => {
  for (const t of [-80, -25, 0, 46, 60]) assert.ok(heat(t).every(Number.isFinite))
  for (const alt of [-90, -18, 0, 90])
    for (const part of Object.values(skyColours(alt, 1))) assert.ok(part.every((v) => v >= 0 && Number.isFinite(v)))
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildSuburbs, buildTile, guessHeight, signedArea, toPolygons } from '../src/world/citymesh.js'
import { globeLatLon, globeVector, skyVector, tileMetres, tilesAround, windVector } from '../src/world/geo.js'
import { invert, multiply, perspective, project, unproject, viewMatrix } from '../src/world/math.js'
import { GLYPHS } from '../src/world/glyphs.js'
import { buildDigits, DEPTH, Reading } from '../src/world/numerals.js'
import { headingAt } from '../src/world/scene.js'
import { cityNear, parseCities, placeAt } from '../src/lib/cities.js'
import { AURORA_GRID, auroraAt, GRID, shapeAurora } from '../src/lib/planet.js'
import { subsolarPoint } from '../src/lib/astro.js'
import { buildStreams, sampler } from '../src/world/globe.js'

const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`)

// ---- where things are

test('map tiles cover the circle asked for, nearest first', () => {
  const tiles = tilesAround(22.57, 88.36, 14, 2100)
  const size = tileMetres(22.57, 14)
  near(size, 2258, 5)
  assert.equal(tiles[0].distance, 0)
  assert.ok(tiles.every((t) => t.distance <= 2100))
  for (const [x, y] of [[0, 0], [2000, 0], [-2000, 0], [0, 2000], [0, -2000]])
    assert.ok(tiles.some((t) => x >= t.left && x <= t.left + size && y >= t.top && y <= t.top + size))
})

test('tiles wrap at the date line and stop at the poles', () => {
  assert.ok(tilesAround(-17, 179.999, 14, 2000).every((t) => t.x >= 0 && t.x < 2 ** 14))
  assert.ok(tilesAround(85.05, 0, 14, 500).every((t) => t.y >= 0))
})

test('sun and wind point the right way on the ground', () => {
  // Sun due west and low; wind from the north blows south.
  const [x, y, z] = skyVector({ altitude: 0, azimuth: Math.PI / 2 })
  near(x, -1, 1e-9); near(y, 0, 1e-9); near(z, 0, 1e-9)
  const [wx, wz] = windVector(0)
  near(wx, 0, 1e-9); near(wz, 1, 1e-9)
})

test('globe positions survive the round trip', () => {
  for (const [lat, lon] of [[22.6, 88.4], [-54.8, -68.3], [0, 180], [71, -156]]) {
    const [a, b] = globeLatLon(globeVector(lat, lon))
    near(a, lat, 1e-6); near(Math.cos((b - lon) * Math.PI / 180), 1, 1e-9)
  }
})

test('the sun is overhead where it should be', () => {
  const p = subsolarPoint(Date.UTC(2026, 11, 21, 12, 0) / 1000)
  near(p.lat, -23.43, 0.1)
  near(p.lon, -0.5, 1.2)
  near(subsolarPoint(Date.UTC(2026, 5, 21, 0, 0) / 1000).lat, 23.43, 0.1)
})

test('a point on screen and back again', () => {
  const lens = perspective(0.7, 1.7, 4, 8000, 0.1, 0.4), ahead = [0.6, 0, -0.8]
  const all = multiply(lens, viewMatrix([0, 0, 0], ahead))
  const d = unproject(invert(all), 0.3, -0.2)
  const [x, y] = project(all, d.map((v) => v * 500))
  near(x, 0.3, 1e-4); near(y, -0.2, 1e-4)
})

test('the camera never spins suddenly between one minute and the next', () => {
  const day = Date.UTC(2026, 11, 24) / 1000
  for (const lat of [22, 60, 78, -34, 0]) {
    let last = headingAt(0, lat, day)
    for (let m = 1; m <= 1440; m++) {
      const now = headingAt((m / 60) % 24, lat, day + m * 60)
      assert.ok(Math.abs(now - last) < 0.03, `jumped at ${m} minutes, latitude ${lat}`)
      last = now
    }
  }
})

// ---- the city

const layer = (...features) => ({ length: features.length, feature: (i) => features[i] })
const shape = (type, properties, ...rings) => ({ type, properties, loadGeometry: () => rings.map((r) => r.map(([x, y]) => ({ x, y }))) })
const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
const area = { left: -500, top: -500, size: 1000 }

test('outlines and holes are told apart', () => {
  const outer = square(0, 0, 10).slice(0, 4).map(([x, y]) => ({ x, y })), hole = square(2, 2, 3).slice(0, 4).map(([x, y]) => ({ x, y })).reverse()
  assert.ok(signedArea(outer) > 0)
  const [p, ...rest] = toPolygons([outer, hole])
  assert.equal(rest.length, 0)
  assert.equal(p.holes.length, 1)
})

test('walls face outwards and roofs face up', () => {
  const tile = buildTile({ building: layer(shape(3, { render_height: 40 }, square(2000, 2000, 120))) }, area, { lat: 0, lon: 0 })
  const f = new Float32Array(tile.buildings.vertices), i8 = new Int8Array(tile.buildings.vertices), idx = new Uint32Array(tile.buildings.indices)
  assert.equal(tile.stats.buildings, 1)
  let roofs = 0, walls = 0
  const middle = [-500 + (2060 / 4096) * 1000, 0, -500 + (2060 / 4096) * 1000]
  for (let t = 0; t < 30; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => f[idx[t + k] * 7 + j]))
    const n = [0, 1, 2].map((j) => i8[idx[t] * 28 + 12 + j] / 127)
    const u = b.map((v, j) => v - a[j]), w = c.map((v, j) => v - a[j])
    const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    assert.ok(cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] > 0, 'triangle winds against its own normal')
    if (n[1] > 0.5) { roofs++; near(a[1], 40, 1e-3) }
    else { walls++; assert.ok((a[0] - middle[0]) * n[0] + (a[2] - middle[2]) * n[2] > 0, 'wall faces inwards') }
  }
  assert.ok(roofs === 2 && walls === 8)
})

test('buildings the map outlines twice are drawn once, and unknown heights are sensible', () => {
  const tile = buildTile({ building: layer(shape(3, { render_height: 90, hide_3d: true }, square(900, 900, 200)), shape(3, { render_height: 90 }, square(900, 900, 200))) }, area)
  assert.equal(tile.stats.buildings, 1)
  for (const a of [20, 100, 400, 2000, 9000]) for (const s of [0.01, 0.4, 0.97]) { const h = guessHeight(a, s, 0.3); assert.ok(h > 3 && h < 80, `${a} m² gave ${h} m`) }
})

test('no tree grows in a building, on a road or in water', () => {
  const tile = buildTile({
    building: layer(shape(3, { render_height: 12 }, square(1000, 1000, 900))),
    landcover: layer(shape(3, { class: 'wood' }, square(200, 200, 3600))),
    water: layer(shape(3, { class: 'lake' }, square(2600, 2600, 800))),
  }, area)
  const trees = new Float32Array(tile.trees), unit = 1000 / 4096
  assert.ok(trees.length > 400)
  for (let i = 0; i < trees.length; i += 4) {
    const x = (trees[i] + 500) / unit, y = (trees[i + 1] + 500) / unit
    for (const [a, b] of [[1000, 1900], [2600, 3400]]) assert.ok(!(x > a + 8 && x < b - 8 && y > a + 8 && y < b - 8), `tree at ${x}, ${y}`)
  }
})

test('things just outside a tile do not spill into it', () => {
  const tile = buildTile({ building: layer(shape(3, { render_height: 12 }, square(-60, -60, 50)), shape(3, { render_height: 12 }, square(2000, 2000, 60))) }, area)
  const plan = new Uint8Array(tile.plan)
  assert.ok(plan.reduce((s, v) => s + (v > 0), 0) < 200)
})

test('an empty tile and open sea are fine', () => {
  const tile = buildTile({}, area)
  assert.equal(tile.buildings.count, 0)
  const sea = buildTile({ water: layer(shape(3, { class: 'ocean' }, square(-64, -64, 4224))) }, area)
  assert.equal(sea.water.count, 6)
  const none = buildSuburbs({ mask: new Uint8ClampedArray(512 * 512 * 4), heights: new Float32Array(768 * 768), where: [-20000, -20000, 40000], near: [-2000, -2000, 4000, 4000], flat: [4000, 8000], lat: 0, lon: 0, amount: 50 })
  assert.equal(none.count, 0)
})

// ---- the numerals

test('digits are closed solids whose normals all face out', () => {
  for (const [name, d] of Object.entries(buildDigits())) {
    assert.ok(d.vertices.every(Number.isFinite), name)
    const p = (i, at = 0) => [0, 1, 2].map((k) => d.vertices[d.indices[i] * 6 + at + k])
    // Adding up slices towards the normals only gives the true volume if none point in.
    let volume = 0
    for (let i = 0; i < d.indices.length; i += 3) {
      const [a, b, c] = [p(i), p(i + 1), p(i + 2)], n = p(i, 3)
      const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k])
      const x = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      const out = Math.sign(x[0] * n[0] + x[1] * n[1] + x[2] * n[2])
      volume += (out * (a[0] * x[0] + a[1] * x[1] + a[2] * x[2])) / 6
    }
    const ink = Math.abs(GLYPHS[name].contours.reduce((s, c) => s + signedArea(Array.from({ length: c.length / 2 }, (_, i) => ({ x: c[i * 2] / 700, y: c[i * 2 + 1] / 700 }))), 0))
    near(volume / (ink * DEPTH * 2), 1, 0.06)
  }
})

test('only the digits that change turn over', () => {
  const r = new Reading(buildDigits())
  assert.ok(Number.isFinite(r.width))
  r.set('27°', 0)
  r.slots.forEach((s) => { s.turn = 1 })
  r.set('28°', 5)
  assert.deepEqual(r.slots.map((s) => s.turn), [1, 0, 1])
  r.set('−4°', 10)
  assert.equal(r.slots.length, 3)
  assert.ok([...r.parts()].length <= 3)
})

// ---- the planet

test('a click lands on a sensible place', async () => {
  const cities = parseCities(await readFile(new URL('../public/earth/cities.txt', import.meta.url), 'utf8'))
  assert.ok(cities.length > 4000)
  assert.equal(placeAt(cities, 22.6, 88.3, 120).name, 'Kolkata')
  assert.equal(placeAt(cities, 22.6, 88.3, 120).country, 'India')
  assert.equal(placeAt(cities, -45, -130, 120).name, 'South Pacific')
  assert.equal(placeAt(cities, 35, -45, 120).name, 'North Atlantic')
  assert.ok(cityNear(cities, 51.5, -0.1).city.name === 'London')
})

test('aurora is read from the right side of the right pole', () => {
  const a = shapeAurora([[20, 70, 40], [200, -68, 25], [21, 70, 99], [20, 10, 50]])
  assert.equal(a.north.length, AURORA_GRID.cols * AURORA_GRID.rows)
  assert.equal(auroraAt(a, 70, 20), 40)
  assert.equal(auroraAt(a, -68, -160), 25)
  assert.equal(auroraAt(a, 10, 20), 0)
  assert.equal(auroraAt(null, 70, 20), 0)
})

test('wind lines follow the wind and stay on the globe', () => {
  const n = GRID.cols * GRID.rows
  const west = { speed: new Array(n).fill(200), from: new Array(n).fill(270) } // from the west
  const { vertices, indices } = buildStreams(west, 40)
  assert.equal(indices.length, 40 * 45 * 6)
  assert.ok(vertices.every(Number.isFinite))
  const [a] = globeLatLon(vertices.slice(0, 3)), [b] = globeLatLon(vertices.slice(20 * 10, 20 * 10 + 3))
  near(a, b, 0.5) // due east keeps its latitude
  const lon = (i) => globeLatLon(vertices.slice(i * 10, i * 10 + 3))[1]
  assert.ok((((lon(2) - lon(0)) + 540) % 360) - 180 > 0, 'blows east')
  assert.equal(sampler(west.speed)(12.3, 179.9), 200)
})

import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { loadCities, placeAt } from '../lib/cities.js'

/** What you see from space: names beside the temperatures, and one under the pointer. */
export default function Orbit({ marks, planet, onPick, ref }) {
  const tags = useRef([])
  const tip = useRef(null)
  const cities = useRef(null)
  const [name, setName] = useState('')

  useEffect(() => { loadCities().then((c) => { cities.current = c }, () => {}) }, [])

  useImperativeHandle(ref, () => ({
    // Runs every frame, so it writes to the page directly.
    place(spots) {
      const taken = []
      spots.forEach(([x, y, size], i) => {
        const el = tags.current[i]
        if (!el) return
        // Two names on the same spot are unreadable: the first one keeps it.
        const px = x * innerWidth, py = y * innerHeight
        if (size > 0.4 && taken.some(([a, b]) => Math.abs(a - px) < 128 && Math.abs(b - py) < 40)) size = 0
        else if (size > 0.4) taken.push([px, py])
        el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`
        el.style.opacity = Math.max(0, size * 1.6 - 0.6).toFixed(2)
        el.style.pointerEvents = size > 0.7 ? 'auto' : 'none'
        el.tabIndex = size > 0.7 ? 0 : -1
      })
    },
    hover(at, x, y, dist) {
      const el = tip.current
      if (!el) return
      const p = at && cities.current && placeAt(cities.current, at[0], at[1], Math.min(Math.max((dist - 1) * 70, 45), 220))
      el.style.opacity = p ? 1 : 0
      if (!p) return
      el.style.transform = `translate(${x}px, ${y}px)`
      setName([p.name, p.country].filter(Boolean).join(', '))
    },
    async pick(lat, lon, dist = 3) {
      const list = cities.current ?? await loadCities().catch(() => [])
      onPick(placeAt(list, lat, lon, Math.min(Math.max((dist - 1) * 70, 45), 220)))
    },
  }), [onPick])

  const jet = planet?.grid ? Math.max(...planet.grid.speed) : 0
  const storms = planet?.grid ? planet.grid.code.filter((c) => c >= 95).length + (planet.spots ?? []).filter((s) => s[1] >= 95).length : 0
  const aurora = planet?.aurora ? Math.max(...planet.aurora.north, ...planet.aurora.south) : 0

  return (
    <div className="orbit">
      {marks?.map((m, i) => (
        <button key={m.label} className="tag" ref={(el) => { tags.current[i] = el }} onClick={() => onPick(m.place)}>
          <b>{m.label}</b>
          <span>{m.place.name}</span>
        </button>
      ))}
      <p className="tip" ref={tip} aria-hidden="true">{name}</p>
      <section>
        <h1>Earth, right now</h1>
        <p>
          Real clouds from the weather satellites.
          {jet > 0 && ` The jet stream is running at ${Math.round(jet)} km/h.`}
          {storms > 0 && ` ${storms} of the spots we check ${storms > 1 ? 'have' : 'has'} a thunderstorm.`}
          {aurora >= 10 && ` Aurora up to ${aurora}% likely near the poles.`}
        </p>
        <p className="how">{matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'} anywhere on the planet to land there.</p>
      </section>
    </div>
  )
}

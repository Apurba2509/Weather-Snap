import { useEffect, useRef, useState } from 'react'
import { World } from '../world/world.js'
import { groundColour } from '../world/field.js'
import { drivesOnLeft } from '../world/scene.js'
import { auroraAt } from '../lib/planet.js'

const CONTROLS = 'button, a, input, dialog, footer, .ground, [role=slider]'

/**
 * The living world behind the page.
 * place  where to go; the flight starts at once, and waits in cloud for scene
 * scene  weather and time there, or null until it is known
 * stage  the element the numerals should fill
 */
export default function WorldCanvas({ place, scene, text, stage, marks, planet, intro, api, on }) {
  const canvas = useRef(null)
  const latest = useRef(on)
  const [world, setWorld] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => { latest.current = on }, [on])

  useEffect(() => {
    const el = canvas.current
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    const small = (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700) || (navigator.deviceMemory ?? 8) < 4
    let engine, gone = false
    const undo = []
    const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); undo.push(() => target.removeEventListener(type, fn, options)) }
    const tell = (name, ...args) => latest.current[name]?.(...args)

    World.create(el, { calm, small }).then((w) => {
      if (gone) return w.dispose()
      engine = w
      if (import.meta.env.DEV) window.world = w
      w.onStrike = () => tell('strike')
      w.onPhase = (phase) => tell('phase', phase)
      w.onMarks = (spots) => tell('marks', spots)
      w.onLand = (lat, lon) => tell('pick', lat, lon)

      const measure = () => {
        const s = stage.current?.getBoundingClientRect(), c = el.getBoundingClientRect()
        if (!s || !c.width || !c.height) return
        w.resize()
        w.layout({ x: (s.left - c.left) / c.width, y: (s.top - c.top) / c.height, w: s.width / c.width, h: s.height / c.height })
      }
      const watch = new ResizeObserver(measure)
      watch.observe(el)
      watch.observe(stage.current)
      undo.push(() => watch.disconnect())
      measure()

      // Drag to look around, click to strike or to land, scroll or pinch to move.
      const hands = new Map()
      let moved = 0, speed = 0, last = 0, gap = 0
      const spread = () => { const [a, b] = [...hands.values()]; return Math.hypot(a.x - b.x, a.y - b.y) }
      const strike = (x, y) => { if (w.strikeAt(x, y)) tell('strike', 0.05) }
      listen(window, 'pointerdown', (e) => {
        if (e.button || e.target.closest?.(CONTROLS)) return
        hands.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (hands.size === 1) { moved = 0; speed = 0; last = e.timeStamp }
        if (hands.size === 2) { gap = spread(); moved = 99 }
        tell('touch')
      })
      listen(window, 'pointermove', (e) => {
        const x = e.clientX / innerWidth, y = e.clientY / innerHeight, free = !e.target.closest?.(CONTROLS)
        if (e.pointerType !== 'touch') w.point(x, y, free)
        const h = hands.get(e.pointerId)
        if (!h) {
          if (w.mode === 'globe' && e.pointerType !== 'touch') tell('hover', free && !w.trip ? w.pickGlobe(x, y) : null, e.clientX, e.clientY, w.globe.dist)
          return
        }
        const dx = e.clientX - h.x, dy = e.clientY - h.y
        h.x = e.clientX; h.y = e.clientY
        if (hands.size === 2) { const now = spread(); w.zoomBy(gap / Math.max(now, 1)); gap = now; return }
        moved += Math.hypot(dx, dy)
        if (moved < 6) return
        el.classList.add('held')
        tell('hover', null)
        w.turn(dx / innerWidth, dy / innerHeight)
        const dt = Math.max(e.timeStamp - last, 1)
        speed = speed * 0.7 + (dx / innerWidth / dt) * 1000 * 0.3
        last = e.timeStamp
      })
      const up = (e) => {
        if (!hands.delete(e.pointerId)) return
        el.classList.remove('held')
        if (e.type === 'pointercancel') return
        const x = e.clientX / innerWidth, y = e.clientY / innerHeight
        if (moved >= 6) { if (!hands.size && e.timeStamp - last < 90) w.release(speed) }
        else if (w.mode === 'globe') { const at = !w.trip && w.pickGlobe(x, y); if (at) tell('pick', ...at) }
        else strike(x, y)
      }
      listen(window, 'pointerup', up)
      listen(window, 'pointercancel', up)
      listen(window, 'wheel', (e) => {
        if (e.target.closest?.('dialog')) return
        e.preventDefault()
        w.zoomBy(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.0024))
        tell('touch')
      }, { passive: false })
      listen(document.documentElement, 'pointerleave', () => { w.touchOn = 0; tell('hover', null) })
      listen(document, 'visibilitychange', () => (document.hidden ? w.stop() : w.start()))
      listen(el, 'webglcontextlost', (e) => { e.preventDefault(); w.stop(); setFailed(true) })
      // For keyboards: aim somewhere on the numerals.
      api.current = {
        strike: () => strike(0.3 + Math.random() * 0.4, w.box.y + w.box.h * (0.3 + Math.random() * 0.4)),
        orbit: () => w.orbit(),
      }
      if (!document.hidden) w.start()
      setWorld(w)
    }).catch((error) => { console.warn(error); if (!gone) { setFailed(true); tell('phase', 'city') } })

    return () => {
      gone = true
      undo.forEach((f) => f())
      api.current = null
      engine?.dispose()
      setWorld(null)
    }
  }, [stage, api])

  const here = useRef(null)
  // Must run before the effects below, so the new weather waits for the landing.
  useEffect(() => {
    if (!world) { here.current = null; return }
    if (!place || here.current === place) return
    const first = !here.current
    here.current = place
    const arrive = () => {
      world.setPlace(place, { left: drivesOnLeft(place.country) })
      groundColour(place.lat, place.lon).then((c) => { if (here.current === place) world.field = c }, () => {})
    }
    if (!first) world.travel(place, arrive)
    else if (intro) world.arriveFromSpace(place, arrive)
    else { arrive(); world.descend() }
  }, [world, place, intro])

  const started = useRef(null)
  useEffect(() => {
    if (!scene || !world) return
    world.set(scene, started.current !== world && !world.trip?.place)
    started.current = world
  }, [world, scene])
  useEffect(() => { if (world && scene && text) world.setText(text) }, [world, scene, text])
  useEffect(() => { if (world && marks) world.marks = marks.map((m) => ({ ...m })) }, [world, marks])
  useEffect(() => { if (world && planet) world.globe.setPlanet(planet) }, [world, planet])
  useEffect(() => {
    if (world && place) world.lightsGoal = planet ? Math.min(1, Math.max(0, (auroraAt(planet.aurora, place.lat, place.lon) - 3) / 22)) : 0
  }, [world, planet, place])

  return (
    <>
      <canvas ref={canvas} className={`sky ${world ? 'shown' : ''}`} aria-hidden="true" />
      {failed && <div className="sky plain shown" aria-hidden="true"><b>{text}</b></div>}
    </>
  )
}

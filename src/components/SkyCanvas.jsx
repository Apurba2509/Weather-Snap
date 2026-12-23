import { useEffect, useRef, useState } from 'react'
import { Sky } from '../sky/engine.js'

/** The living backdrop. `stage` is the element the numerals should fill. */
export default function SkyCanvas({ scene, text, stage, onTone, onStrike }) {
  const canvas = useRef(null)
  const sky = useRef(null)
  const strike = useRef(onStrike)
  const [failed, setFailed] = useState(false)

  useEffect(() => { strike.current = onStrike }, [onStrike])

  useEffect(() => {
    const el = canvas.current
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    let engine
    try {
      engine = new Sky(el, { calm, onTone })
    } catch (error) {
      console.warn(error)
      setFailed(true)
      return
    }
    sky.current = engine
    engine.onStrike = () => strike.current?.()
    if (import.meta.env.DEV) window.sky = engine

    const measure = () => {
      const s = stage.current?.getBoundingClientRect()
      const c = el.getBoundingClientRect()
      if (!s || !c.width || !c.height) return
      engine.resize()
      engine.layout(
        { x: (s.left - c.left) / c.width, y: (s.top - c.top) / c.height, w: s.width / c.width, h: s.height / c.height },
        1 - (s.bottom - c.top) / c.height + 0.015,
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(stage.current)
    addEventListener('scroll', measure, { passive: true })
    document.fonts.load('800 100px "Unbounded Variable"', '0123456789°−').then(measure, measure)

    const move = (e) => {
      if (calm || e.pointerType === 'touch') return
      engine.panGoal = [(e.clientX / innerWidth - 0.5) * 0.07, (0.5 - e.clientY / innerHeight) * 0.035]
    }
    const visible = () => (document.hidden ? engine.stop() : engine.start())
    const lost = (e) => { e.preventDefault(); engine.stop(); setFailed(true) }
    addEventListener('pointermove', move)
    document.addEventListener('visibilitychange', visible)
    el.addEventListener('webglcontextlost', lost)
    visible()
    return () => {
      observer.disconnect()
      removeEventListener('scroll', measure)
      removeEventListener('pointermove', move)
      document.removeEventListener('visibilitychange', visible)
      el.removeEventListener('webglcontextlost', lost)
      engine.dispose()
      sky.current = null
    }
  }, [stage, onTone])

  const started = useRef(false)
  useEffect(() => {
    if (!scene || !sky.current) return
    sky.current.set(scene, !started.current)
    started.current = true
  }, [scene])
  useEffect(() => { sky.current?.setText(text) }, [text])

  return (
    <>
      <canvas ref={canvas} className="sky" aria-hidden="true" />
      {failed && <div className="sky plain" aria-hidden="true"><b>{text}</b></div>}
    </>
  )
}

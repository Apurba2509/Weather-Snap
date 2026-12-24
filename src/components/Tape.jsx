import { useCallback, useEffect, useRef } from 'react'
import { heat, css } from '../world/palette.js'
import { showDegrees } from '../lib/weather.js'

const HOUR = 15 // pixels
const HEIGHT = 128
const CURVE = [46, 90]
const FLOOR = 106

/** A week of weather on a strip. Drag it under the needle to move through time. */
export default function Tape({ data, time, unit, clock, label, onScrub, onJump }) {
  const canvas = useRef(null)
  const drag = useRef(null)
  const glide = useRef(0)

  const draw = useCallback(() => {
    const el = canvas.current
    const width = el.clientWidth
    const ratio = Math.min(devicePixelRatio || 1, 2)
    if (el.width !== Math.round(width * ratio)) {
      el.width = Math.round(width * ratio)
      el.height = HEIGHT * ratio
    }
    const c = el.getContext('2d')
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    c.clearRect(0, 0, width, HEIGHT)
    const at = (unix) => width / 2 + ((unix - time) / 3600) * HOUR
    const temps = data.hourly.temperature_2m
    const known = temps.filter((t) => t != null)
    const lo = Math.min(...known), hi = Math.max(...known)
    const y = (t) => CURVE[1] - ((t - lo) / Math.max(hi - lo, 4)) * (CURVE[1] - CURVE[0])
    const from = Math.max(0, Math.floor((time - data.start) / 3600 - width / 2 / HOUR) - 1)
    const to = Math.min(data.hours - 1, from + Math.ceil(width / HOUR) + 3)
    const font = (weight, size) => { c.font = `${weight} ${size}px "Onest Variable", sans-serif` }

    for (const day of data.days) {
      const x0 = at(day.start), x1 = at(day.end)
      if (x1 < 0 || x0 > width) continue
      // Daylight glows; night is left dark. Polar days may have no sunrise at all.
      if (day.sunset > day.sunrise) {
        c.fillStyle = 'rgb(255 255 255 / .075)'
        c.fillRect(at(day.sunrise), 30, at(day.sunset) - at(day.sunrise), FLOOR - 30)
      }
      c.fillStyle = 'rgb(255 255 255 / .4)'
      c.fillRect(Math.round(x0), 4, 1, FLOOR - 4)
      const name = clock.short(day.start + 43200)
      const temp = `${showDegrees(day.high, unit)} / ${showDegrees(day.low, unit)}`
      font(650, 15)
      const w1 = c.measureText(name).width
      font(450, 14)
      const total = w1 + c.measureText(temp).width + 34
      const x = Math.min(Math.max(x0 + 10, 16), x1 - total)
      font(650, 15); c.fillStyle = '#fff'; c.fillText(name, x, 20)
      font(450, 14); c.fillStyle = 'rgb(255 255 255 / .78)'; c.fillText(temp, x + w1 + 10, 20)
    }

    for (let i = from; i <= to; i++) {
      const wet = data.hourly.precipitation[i]
      if (wet > 0) {
        const h = Math.min(7 + Math.sqrt(wet) * 15, 54)
        c.fillStyle = data.hourly.snowfall[i] > 0 ? 'rgb(240 248 255 / .85)' : 'rgb(96 178 255 / .8)'
        c.beginPath()
        c.roundRect(at(data.start + i * 3600) - HOUR / 2 + 1.5, FLOOR - h, HOUR - 3, h, [4, 4, 0, 0])
        c.fill()
      }
    }

    c.lineWidth = 3.5
    c.lineCap = 'round'
    for (let i = from; i < to; i++) {
      if (temps[i] == null || temps[i + 1] == null) continue
      c.strokeStyle = css(heat((temps[i] + temps[i + 1]) / 2))
      c.beginPath()
      c.moveTo(at(data.start + i * 3600), y(temps[i]))
      c.lineTo(at(data.start + (i + 1) * 3600), y(temps[i + 1]))
      c.stroke()
    }

    c.fillStyle = 'rgb(255 255 255 / .28)'
    c.fillRect(0, FLOOR, width, 1)
    c.textAlign = 'center'
    for (const day of data.days) {
      for (const h of [6, 12, 18]) {
        const x = at(day.start + h * 3600)
        if (x < -30 || x > width + 30) continue
        c.fillStyle = 'rgb(255 255 255 / .5)'
        c.fillRect(Math.round(x), FLOOR, 1, 6)
        if (Math.abs(x - width / 2) < 30) continue
        font(450, 13); c.fillStyle = 'rgb(255 255 255 / .72)'
        c.fillText(clock.hour(day.start + h * 3600), x, HEIGHT - 6)
      }
    }
    c.textAlign = 'left'

    const x = Math.min(Math.max((time - data.start) / 3600, 0), data.hours - 1.001)
    const i = Math.floor(x)
    if (temps[i] != null && temps[i + 1] != null) {
      const t = temps[i] + (temps[i + 1] - temps[i]) * (x - i)
      c.beginPath()
      c.arc(width / 2, y(t), 7, 0, 7)
      c.fillStyle = css(heat(t)); c.fill()
      c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke()
    }
  }, [data, time, unit, clock])

  useEffect(() => { draw() }, [draw])
  useEffect(() => {
    const observer = new ResizeObserver(draw)
    observer.observe(canvas.current)
    document.fonts.ready.then(draw)
    return () => observer.disconnect()
  }, [draw])
  useEffect(() => () => cancelAnimationFrame(glide.current), [])

  const down = (e) => {
    if (e.button) return
    cancelAnimationFrame(glide.current)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, time, moved: 0, speed: 0, last: e.clientX, at: e.timeStamp }
  }
  const move = (e) => {
    const d = drag.current
    if (!d) return
    d.moved = Math.max(d.moved, Math.abs(e.clientX - d.x))
    const gap = e.timeStamp - d.at
    if (gap > 0) d.speed = d.speed * 0.6 + ((e.clientX - d.last) / gap) * 0.4
    d.last = e.clientX
    d.at = e.timeStamp
    if (d.moved > 4) onScrub(d.time - ((e.clientX - d.x) / HOUR) * 3600)
  }
  const up = (e) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved <= 4) {
      const box = e.currentTarget.getBoundingClientRect()
      onJump(time + ((e.clientX - box.left - box.width / 2) / HOUR) * 3600)
      return
    }
    // Let go mid-swing and the tape coasts to a stop.
    let speed = e.timeStamp - d.at > 80 ? 0 : Math.min(Math.max(d.speed, -1.6), 1.6)
    let t = d.time - ((e.clientX - d.x) / HOUR) * 3600
    let last = performance.now()
    const coast = (now) => {
      const dt = Math.min(now - last, 50)
      last = now
      speed *= Math.exp(-dt / 320)
      if (Math.abs(speed) < 0.02) return
      t -= ((speed * dt) / HOUR) * 3600
      onScrub(t)
      glide.current = requestAnimationFrame(coast)
    }
    glide.current = requestAnimationFrame(coast)
  }
  const key = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -24, PageUp: 24 }[e.key]
    if (step) onJump(time + step * 3600)
    else if (e.key === 'Home') onJump(data.start)
    else if (e.key === 'End') onJump(data.end)
    else return
    e.preventDefault()
  }

  return (
    <div className="tape">
      <canvas
        ref={canvas} role="slider" tabIndex={0} aria-label="Time"
        aria-valuemin={0} aria-valuemax={data.hours - 1}
        aria-valuenow={Math.round((time - data.start) / 3600)} aria-valuetext={label}
        onPointerDown={down} onPointerMove={move} onPointerUp={up}
        onPointerCancel={() => { drag.current = null }} onKeyDown={key}
      />
      <i className="needle" />
    </div>
  )
}

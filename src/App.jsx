import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, Search, Volume2, VolumeX, Zap } from 'lucide-react'
import SkyCanvas from './components/SkyCanvas.jsx'
import Tape from './components/Tape.jsx'
import Finder from './components/Finder.jsx'
import { sceneFrom } from './sky/scene.js'
import { Ambience } from './lib/sound.js'
import {
  aqiWord, compass, describe, guessHome, loadForecast, locate, makeClock, outlook, sampleAt, showDegrees, uvWord,
} from './lib/weather.js'

const nowUnix = () => Date.now() / 1000
const load = (key) => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode */ } }

function placeFromLink() {
  const q = new URLSearchParams(location.search)
  const lat = parseFloat(q.get('lat')), lon = parseFloat(q.get('lon'))
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null
  return { name: q.get('place') || 'Somewhere', country: q.get('in') ?? '', region: '', lat, lon }
}
function linkTo(place) {
  // A shared link should never give away someone's own position.
  const q = place.precise ? '' : `?${new URLSearchParams({ place: place.name, in: place.country, lat: place.lat.toFixed(3), lon: place.lon.toFixed(3) })}`
  history.replaceState(null, '', location.pathname + q)
}

export default function App() {
  const stage = useRef(null)
  const sound = useRef(null)
  const loading = useRef(null)
  const tween = useRef(0)
  const strikeSky = useRef(null)
  const [view, setView] = useState(null) // { place, data }
  const [time, setTime] = useState(nowUnix)
  const [live, setLive] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [finding, setFinding] = useState(false)
  const [busy, setBusy] = useState('Finding your sky')
  const [error, setError] = useState('')
  const [unit, setUnit] = useState(() => (load('unit') === 'F' ? 'F' : 'C'))
  const [audible, setAudible] = useState(false)
  const [bright, setBright] = useState(false)

  const open = useCallback(async (place) => {
    loading.current?.abort()
    const abort = (loading.current = new AbortController())
    setBusy(`Flying to ${place.name}`)
    setError('')
    try {
      const data = await loadForecast(place, abort.signal)
      if (abort.signal.aborted) return
      cancelAnimationFrame(tween.current)
      setView({ place, data })
      setTime(nowUnix())
      setLive(true)
      setPlaying(false)
      save('place', place)
      linkTo(place)
      document.title = `${place.name} · Weather Snap`
    } catch {
      if (abort.signal.aborted) return
      setError(`Couldn’t load the weather for ${place.name}. Check your connection and try again.`)
    }
    setBusy('')
  }, [])

  useEffect(() => {
    let current = true
    Promise.resolve(placeFromLink() ?? load('place') ?? guessHome()).then((p) => current && open(p))
    return () => { current = false; loading.current?.abort() }
  }, [open])

  // Keep "now" moving, and fetch again once the forecast is stale.
  useEffect(() => {
    if (!live || !view) return
    const id = setInterval(() => {
      setTime(nowUnix())
      loadForecast(view.place).then((data) => {
        if (data !== view.data) setView((v) => (v === view ? { ...v, data } : v))
      }, () => {})
    }, 30000)
    return () => clearInterval(id)
  }, [live, view])

  const clamp = useCallback((t) => (view ? Math.min(Math.max(t, view.data.start), view.data.end) : t), [view])

  const scrub = useCallback((t) => {
    cancelAnimationFrame(tween.current)
    setPlaying(false)
    setLive(false)
    setTime(clamp(t))
  }, [clamp])

  const travel = useCallback((goal, thenLive = false) => {
    cancelAnimationFrame(tween.current)
    setPlaying(false)
    setLive(false)
    const to = clamp(goal), from = time, began = performance.now()
    const length = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : Math.min(1400, 350 + Math.abs(to - from) / 120)
    const step = (at) => {
      const f = Math.min(Math.max((at - began) / length, 0), 1)
      setTime(from + (to - from) * (1 - (1 - f) ** 3))
      if (f < 1) tween.current = requestAnimationFrame(step)
      else if (thenLive) setLive(true)
    }
    tween.current = requestAnimationFrame(step)
  }, [clamp, time])

  useEffect(() => {
    if (!playing || !view) return
    let last = performance.now()
    let id = requestAnimationFrame(function step(at) {
      const dt = Math.min(at - last, 60) / 1000
      last = at
      setTime((t) => {
        const next = t + dt * 3600 * 2.2
        return next >= view.data.end ? view.data.start : next
      })
      id = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(id)
  }, [playing, view])

  const clock = useMemo(() => makeClock(view?.data.zone), [view?.data.zone])
  const w = useMemo(() => view && sampleAt(view.data, time), [view, time])
  const scene = useMemo(() => view && sceneFrom(w, time, view.place), [view, w, time])

  useEffect(() => { if (audible && scene) sound.current?.set(scene) }, [audible, scene])
  useEffect(() => () => sound.current?.close(), [])

  const toggleSound = () => {
    sound.current ??= new Ambience()
    sound.current.play(!audible)
    setAudible(!audible)
  }
  const togglePlay = () => {
    cancelAnimationFrame(tween.current)
    setLive(false)
    setPlaying(!playing)
  }
  const changeUnit = () => {
    const next = unit === 'C' ? 'F' : 'C'
    setUnit(next)
    save('unit', next)
  }
  const pick = (place) => { setFinding(false); open(place) }
  const useLocation = async () => {
    setFinding(false)
    setBusy('Finding you')
    setError('')
    try {
      open(await locate())
    } catch {
      setBusy('')
      setError('Couldn’t get your location. Allow it in the browser, or search for a city.')
    }
  }

  const reading = w ? showDegrees(w.temperature_2m, unit) : ''
  const moment = view && `${clock.weekday(time)}, ${clock.time(time)}`
  const strike = useCallback((delay) => sound.current?.thunder(delay), [])
  const whoosh = useCallback(() => sound.current?.whoosh(), [])
  const trip = view && `${view.place.lat},${view.place.lon}`

  return (
    <div className={`app ${bright ? 'bright' : ''} ${view ? 'ready' : ''}`}>
      <SkyCanvas scene={scene} text={reading} stage={stage} trip={trip} onTone={setBright} onStrike={strike} onFly={whoosh} api={strikeSky} />

      <header>
        <span className="brand">Weather Snap</span>
        <button className="find" onClick={() => setFinding(true)}><Search /> <span>Find a city or a storm</span></button>
        <div className="tools">
          <button className="icon zap" aria-label="Strike lightning" title="Strike lightning, or click anywhere in the sky" onClick={() => strikeSky.current?.()}><Zap /></button>
          <button className="icon" aria-pressed={audible} aria-label="Sound of the weather" title="Sound of the weather" onClick={toggleSound}>
            {audible ? <Volume2 /> : <VolumeX />}
          </button>
          <button className="icon unit" onClick={changeUnit} aria-label={`Switch to ${unit === 'C' ? 'Fahrenheit' : 'Celsius'}`}>°{unit}</button>
        </div>
      </header>

      <main>
        <div className="stage" ref={stage} />
        <p className="status" role="status">{error || busy}</p>
        {view && (
          <section className="ground" key={trip}>
            <div className="where">
              <h1>{view.place.name}<span className="hidden"> {reading}</span></h1>
              <p className="sum">
                <b>{describe(w.weather_code)}.</b> {outlook(view.data, time, clock)}
              </p>
            </div>
            <dl>
              <Fact name="Feels like" value={showDegrees(w.apparent_temperature, unit)} />
              <Fact name="Wind" value={`${Math.round(w.wind_speed_10m)}`} suffix={`km/h ${compass(w.wind_direction_10m)}`} />
              <Fact name="Humidity" value={`${Math.round(w.relative_humidity_2m)}%`} />
              <Fact name="Rain chance" value={w.precipitation_probability == null ? '–' : `${Math.round(w.precipitation_probability)}%`} />
              <Fact name="UV" value={Math.round(w.uv_index ?? 0)} suffix={uvWord(w.uv_index ?? 0)} />
              <Fact name="Air quality" value={w.us_aqi == null ? '–' : Math.round(w.us_aqi)} suffix={w.us_aqi == null ? '' : aqiWord(w.us_aqi)} />
              <Fact name="Sunrise" value={w.day.sunset > w.day.sunrise ? clock.time(w.day.sunrise) : '–'} />
              <Fact name="Sunset" value={w.day.sunset > w.day.sunrise ? clock.time(w.day.sunset) : '–'} />
            </dl>
          </section>
        )}
      </main>

      {view && (
        <footer>
          <div className="deck">
            <button className="icon" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play the week'} title={playing ? 'Pause' : 'Play the week'}>
              {playing ? <Pause /> : <Play />}
            </button>
            <time>{moment}</time>
            <button className="now" disabled={live} onClick={() => travel(nowUnix(), true)}>{live ? 'Live' : 'Back to now'}</button>
          </div>
          <Tape data={view.data} time={time} unit={unit} clock={clock} label={`${moment}, ${reading}`} onScrub={scrub} onJump={travel} />
          <p className="credit"><span className="hint">Click the sky to throw lightning. Keep going to brew a storm. </span>Weather data by <a href="https://open-meteo.com/">Open-Meteo</a></p>
        </footer>
      )}

      {finding && <Finder unit={unit} onPick={pick} onLocate={useLocation} onClose={() => setFinding(false)} />}
    </div>
  )
}

function Fact({ name, value, suffix }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}{suffix && <small> {suffix}</small>}</dd>
    </div>
  )
}

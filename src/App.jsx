import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, Earth, Pause, Play, Search, Volume2, VolumeX, Zap } from 'lucide-react'
import WorldCanvas from './components/WorldCanvas.jsx'
import Orbit from './components/Orbit.jsx'
import Tape from './components/Tape.jsx'
import Finder from './components/Finder.jsx'
import { sceneFrom } from './world/scene.js'
import { Ambience } from './lib/sound.js'
import { loadPlanet } from './lib/planet.js'
import {
  aqiWord, compass, describe, guessHome, loadForecast, locate, makeClock, outlook, sampleAt, showDegrees, uvWord, wildestOf, WORLD,
} from './lib/weather.js'

const nowUnix = () => Date.now() / 1000
const load = (key, from = localStorage) => { try { return JSON.parse(from.getItem(key)) } catch { return null } }
const save = (key, value, to = localStorage) => { try { to.setItem(key, JSON.stringify(value)) } catch { /* private mode */ } }

function placeFromLink() {
  const q = new URLSearchParams(location.search)
  const lat = parseFloat(q.get('lat')), lon = parseFloat(q.get('lon'))
  if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) return null
  return { name: q.get('place') || 'Somewhere', country: q.get('in') ?? '', region: '', lat, lon }
}
function linkTo(place) {
  // A shared link should never give away someone's own position.
  const q = place.precise ? '' : `?${new URLSearchParams({ place: place.name, in: place.country, lat: place.lat.toFixed(3), lon: place.lon.toFixed(3) })}`
  history.replaceState(null, '', location.pathname + q)
}
const fingers = matchMedia('(pointer: coarse)').matches
/** The long way down from space, once per visit. */
const intro = !load('seen', sessionStorage)

export default function App() {
  const stage = useRef(null)
  const sound = useRef(null)
  const loading = useRef(null)
  const tween = useRef(0)
  const world = useRef(null)
  const orbit = useRef(null)
  const shown = useRef(null)
  const [place, setPlace] = useState(null) // where we are, or are flying to
  const [view, setView] = useState(null) // { place, data } once the forecast is in
  const [phase, setPhase] = useState('flying') // city, orbit, or on the way between
  const [planet, setPlanet] = useState(null)
  const [time, setTime] = useState(nowUnix)
  const [live, setLive] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [finding, setFinding] = useState(false)
  const [note, setNote] = useState('')
  const [unit, setUnit] = useState(() => (load('unit') === 'F' ? 'F' : 'C'))
  const [audible, setAudible] = useState(false)
  const [hint, setHint] = useState(() => !load('hinted'))

  useEffect(() => { shown.current = view }, [view])

  const open = useCallback(async (next) => {
    loading.current?.abort()
    const abort = (loading.current = new AbortController())
    setNote('')
    setPlaying(false)
    setPlace(next) // the flight sets off while the forecast loads
    try {
      const data = await loadForecast(next, abort.signal)
      if (abort.signal.aborted) return
      cancelAnimationFrame(tween.current)
      setView({ place: next, data })
      setTime(nowUnix())
      setLive(true)
      save('place', next)
      linkTo(next)
      document.title = `${next.name} · Weather Snap`
    } catch {
      if (abort.signal.aborted) return
      setNote(`Couldn’t load the weather for ${next.name}. Check your connection and try again.`)
      if (shown.current) setPlace({ ...shown.current.place })
    }
  }, [])

  useEffect(() => {
    let current = true
    Promise.resolve(placeFromLink() ?? load('place') ?? guessHome()).then((p) => current && open(p))
    save('seen', true, sessionStorage)
    return () => { current = false; loading.current?.abort() }
  }, [open])

  // The rest of the planet can wait until the first landing.
  useEffect(() => {
    if (planet || phase === 'flying') return
    const id = setTimeout(() => loadPlanet().then(setPlanet, () => {}), phase === 'orbit' ? 0 : 2500)
    return () => clearTimeout(id)
  }, [planet, phase])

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
    const length = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : Math.min(2200, 450 + Math.abs(to - from) / 60)
    const step = (at) => {
      const f = Math.min(Math.max((at - began) / length, 0), 1)
      setTime(from + (to - from) * (f < 0.5 ? 4 * f ** 3 : 1 - (2 - 2 * f) ** 3 / 2))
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
        const next = t + dt * 3600 * 1.7
        return next >= view.data.end ? view.data.start : next
      })
      id = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(id)
  }, [playing, view])

  const clock = useMemo(() => makeClock(view?.data.zone), [view?.data.zone])
  const w = useMemo(() => view && sampleAt(view.data, time), [view, time])
  const landed = view && view.place === place
  const scene = useMemo(() => (landed ? sceneFrom(w, time, view.place) : null), [landed, view, w, time])
  // The wildest places get a name; the rest just stand there and show their temperature.
  const marks = useMemo(() => {
    if (!planet?.spots) return null
    const out = []
    const add = (place, temp, label) => {
      if (!label && out.some((m) => Math.hypot(m.lat - place.lat, (m.lon - place.lon) * Math.cos(place.lat / 57.3)) < 9)) return
      out.push({ label, place, temp, lat: place.lat, lon: place.lon, text: showDegrees(temp, unit) })
    }
    for (const m of wildestOf(planet.spots)) add(m.place, m.temp, m.label)
    WORLD.forEach((p, i) => add(p, planet.spots[i][0]))
    return out
  }, [planet, unit])

  useEffect(() => {
    if (audible && scene) sound.current?.set(phase === 'city' ? scene : { wind: 4, rain: 0 })
  }, [audible, scene, phase])
  useEffect(() => () => sound.current?.close(), [])
  useEffect(() => {
    if (phase !== 'orbit') return
    const key = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]') && shown.current) setPlace({ ...shown.current.place }) }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [phase])

  const calmHint = useCallback(() => setHint((h) => { if (h) save('hinted', true); return false }), [])
  const on = useMemo(() => ({
    strike: (delay) => sound.current?.thunder(delay),
    phase: (p) => { setPhase(p); if (p === 'flying') sound.current?.whoosh() },
    marks: (spots) => orbit.current?.place(spots),
    hover: (...a) => orbit.current?.hover(...a),
    pick: (lat, lon) => orbit.current?.pick(lat, lon),
    touch: calmHint,
  }), [calmHint])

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
  const pick = useCallback((next) => { setFinding(false); open(next) }, [open])
  const findMe = async () => {
    setFinding(false)
    setNote('Finding you')
    try {
      open(await locate())
    } catch {
      setNote('Couldn’t get your location. Allow it in the browser, or search for a city.')
    }
  }

  const reading = w ? showDegrees(w.temperature_2m, unit) : ''
  const moment = view && `${clock.weekday(time)}, ${clock.time(time)}`
  const city = phase === 'city' && landed
  const named = useMemo(() => marks?.filter((m) => m.label), [marks])

  return (
    <div className={`app ${phase}`}>
      <WorldCanvas place={place} scene={scene} text={landed ? reading : ''} stage={stage} marks={marks} planet={planet} intro={intro} api={world} on={on} />
      <i className="scrim" />

      <header>
        <span className="brand">Weather Snap</span>
        <button className="find" onClick={() => setFinding(true)}><Search /> <span>Find a city <span className="wide">or a storm</span></span></button>
        <div className="tools">
          {phase === 'orbit'
            ? <button className="icon" aria-label={`Back down to ${place?.name}`} title={`Back down to ${place?.name}`} onClick={() => setPlace({ ...place })}><ArrowDownToLine /></button>
            : <button className="icon" aria-label="Go up to orbit" title="Go up to orbit" disabled={!city} onClick={() => world.current?.orbit()}><Earth /></button>}
          <button className="icon zap" aria-label="Strike lightning" title="Strike lightning, or click anywhere" disabled={!city} onClick={() => world.current?.strike()}><Zap /></button>
          <button className="icon" aria-pressed={audible} aria-label="Sound of the weather" title="Sound of the weather" onClick={toggleSound}>
            {audible ? <Volume2 /> : <VolumeX />}
          </button>
          <button className="icon unit" onClick={changeUnit} aria-label={`Switch to ${unit === 'C' ? 'Fahrenheit' : 'Celsius'}`}>°{unit}</button>
        </div>
      </header>

      <div className="stage" ref={stage} />
      <p className="note" role="status">{note}</p>
      {phase === 'flying' && (
        <div className="bound" key={place?.name ?? 'start'}>
          <strong>{place?.name ?? 'Finding your sky'}</strong>
          {place?.country && place.country !== place.name && <span>{place.country}</span>}
        </div>
      )}
      {phase === 'orbit' && <Orbit ref={orbit} marks={named} planet={planet} onPick={pick} />}

      {city && (
        <main key={`${place.lat},${place.lon}`}>
          {hint && <p className="hint">{fingers ? 'Drag to look around. Tap to throw lightning. Pinch out to leave the planet.' : 'Drag to look around. Click to throw lightning. Scroll out to leave the planet.'}</p>}
          <section className="ground">
            <div className="where">
              <h1>{place.name}<span className="hidden"> {reading}</span></h1>
              <p className="sum"><b>{describe(w.weather_code)}.</b> {outlook(view.data, time, clock)}</p>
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
          <footer>
            <div className="deck">
              <button className="icon" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play the week'} title={playing ? 'Pause' : 'Play the week'}>
                {playing ? <Pause /> : <Play />}
              </button>
              <time>{moment}</time>
              <button className="now" disabled={live} onClick={() => travel(nowUnix(), true)}>{live ? 'Live' : 'Back to now'}</button>
            </div>
            <Tape data={view.data} time={time} unit={unit} clock={clock} label={`${moment}, ${reading}`} onScrub={scrub} onJump={travel} />
          </footer>
        </main>
      )}
      <p className="credit">
        {phase === 'orbit'
          ? <>Clouds: modified EUMETSAT data by <a href="https://github.com/matteason/live-cloud-maps">Matt Eason</a>. Surface: NASA. Aurora: NOAA. Wind: Open-Meteo.</>
          : <>City © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://openfreemap.org">OpenFreeMap</a>, OpenMapTiles. Weather: <a href="https://open-meteo.com/">Open-Meteo</a></>}
      </p>

      {finding && <Finder unit={unit} onPick={pick} onLocate={findMe} onClose={() => setFinding(false)} />}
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

import { useEffect, useRef, useState } from 'react'
import { LocateFixed, X } from 'lucide-react'
import { searchPlaces, showDegrees, wildestOf } from '../lib/weather.js'
import { loadPlanet } from '../lib/planet.js'
import { heat, css } from '../world/palette.js'

export default function Finder({ unit, onPick, onLocate, onClose }) {
  const dialog = useRef(null)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState(null)
  const [wild, setWild] = useState(null)
  const [problem, setProblem] = useState('')
  const name = query.trim()

  useEffect(() => { dialog.current.showModal() }, [])

  useEffect(() => {
    let live = true
    loadPlanet().then((p) => live && setWild(p.spots ? wildestOf(p.spots) : []), () => live && setWild([]))
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (name.length < 2) return
    const abort = new AbortController()
    const wait = setTimeout(async () => {
      try {
        const list = await searchPlaces(name, abort.signal)
        setFound({ name, list })
        setProblem('')
      } catch {
        if (!abort.signal.aborted) setProblem('Search is not responding. Check your connection and try again.')
      }
    }, 220)
    return () => { clearTimeout(wait); abort.abort() }
  }, [name])

  const list = name.length < 2 ? null : found?.list
  const submit = (e) => {
    e.preventDefault()
    if (found?.name === name && found.list[0]) onPick(found.list[0])
  }

  return (
    <dialog ref={dialog} className="finder" aria-label="Choose a place" onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="finder-body">
        <form onSubmit={submit}>
          <input id="place" autoFocus autoComplete="off" spellCheck="false" placeholder="Any city on Earth"
            aria-label="City" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" className="icon" aria-label="Close" onClick={() => dialog.current.close()}><X /></button>
        </form>
        {problem && <p role="alert">{problem}</p>}

        {list ? (
          <ul>
            {list.map((p) => (
              <li key={p.id}>
                <button onClick={() => onPick(p)}>
                  <strong>{p.name}</strong>
                  <span>{[p.region, p.country].filter((x) => x && x !== p.name).join(', ')}</span>
                </button>
              </li>
            ))}
            {!list.length && found.name === name && <li><p>No place called “{name}”. Try another spelling.</p></li>}
          </ul>
        ) : (
          <>
            <button className="locate" onClick={onLocate}><LocateFixed /> Use my location</button>
            <h2>Wildest skies right now</h2>
            {!wild && <p>Checking the weather in 55 places…</p>}
            {wild?.length === 0 && <p>Couldn’t check just now. Search still works.</p>}
            <ul className="wild">
              {wild?.map((w) => (
                <li key={w.label}>
                  <button onClick={() => onPick(w.place)}>
                    <em style={{ color: css(heat(w.temp)) }}>{showDegrees(w.temp, unit)}</em>
                    <strong>{w.label}{w.detail && `, ${w.detail}`}</strong>
                    <span>{w.place.name}, {w.place.country}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </dialog>
  )
}

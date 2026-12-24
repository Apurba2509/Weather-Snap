# Weather Snap

The weather for any city on Earth, shown as the city itself: its real streets and buildings in 3D, under its real sky, right now.

**Live:** https://weather-snap-one.vercel.app

![Weather Snap showing New York at sunset: a giant blue 2° above Manhattan, the Empire State Building and the Hudson, with a week of weather along the bottom](docs/new-york.webp)

Scroll out and you leave the planet. The clouds are from the weather satellites, the lines are the jet stream, the green is tonight's aurora forecast. Click anywhere to fly there.

![Earth from orbit, with Africa and Arabia in daylight, Europe's city lights still on, wind lines and a green aurora over the pole](docs/orbit.webp)

<table>
  <tr>
    <td width="50%"><img src="docs/kolkata.webp" alt="Kolkata at golden hour under a yellow 24°"><br><b>Kolkata</b> at golden hour. The tower is The 42, and the water on the right is the Hooghly.</td>
    <td width="50%"><img src="docs/leh.webp" alt="Leh in the snow with a number made of cracked ice"><br><b>Leh</b> at −8°. Below freezing the number turns to ice. The mountains are the real ones.</td>
  </tr>
  <tr>
    <td><img src="docs/yellowknife.webp" alt="Yellowknife at night under a green aurora"><br><b>Yellowknife</b>, live, on a night when NOAA put the chance of aurora at 99%.</td>
    <td><img src="docs/dubai.webp" alt="Lightning striking Dubai at night, with the Burj Khalifa behind the number"><br><b>Dubai</b>, just after a click. The blocks around the strike have lost their power.</td>
  </tr>
</table>

It works on phones too:

<p align="center"><img src="docs/phones.webp" width="760" alt="Three phone screens: Tokyo at dusk, Earth from orbit, and Sydney harbour"></p>

These are straight from the app, with the real forecast on 24 December 2026.

## What you can do

- **Drag** to look around the city. **Scroll** to move closer, or all the way out to orbit.
- **Drag the tape** to move through the week. The sun crosses the sky, shadows sweep the streets, windows light up at dusk. Or press play.
- **Click** to throw lightning. The shockwave runs through the buildings, and at night the neighbourhood loses power. Hit the number and it spins. Keep going and a storm builds.
- **Fly** between cities. The route is the real great circle, so Kolkata to New York goes over the pole.
- **Sound** of the wind, rain and thunder, generated in the browser.

## What is real

| You see | Where it comes from |
| --- | --- |
| Buildings, streets, rivers, parks, bridges | [OpenStreetMap](https://www.openstreetmap.org/copyright), as vector tiles from [OpenFreeMap](https://openfreemap.org) |
| Mountains | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS |
| Forecast, air quality, jet stream | [Open-Meteo](https://open-meteo.com/) |
| Sun, moon and its phase, stars, length of shadows | Worked out for the place and the minute |
| Snow line on the mountains | Today's temperature, less 6.5° for every kilometre up |
| Clouds from space | [Live cloud maps](https://github.com/matteason/live-cloud-maps), modified EUMETSAT data |
| Aurora | [NOAA](https://www.swpc.noaa.gov/products/aurora-30-minute-forecast) |
| Earth's surface and city lights | NASA Blue Marble and Black Marble |
| City names on the globe | [GeoNames](https://www.geonames.org/) (CC BY 4.0) |

And what is not: where the map does not give a building's height it is estimated from its footprint, gaps in dense districts are filled with plain blocks, wall colours are typical for the region, the ground close to the centre is drawn flat, and the traffic and lit windows follow the time of day rather than real cars and people.

## Run it

```bash
npm install
npm run dev
```

No API keys and no `.env` file.

| Command | Does |
| --- | --- |
| `npm run build` | Production build in `dist` |
| `npm test` | Unit tests |
| `npm run lint` | ESLint |

## How it is built

React and Vite for the page. The 3D is WebGL2 written by hand, with no 3D library.

| Path | What is there |
| --- | --- |
| `src/world/world.js` | The renderer: camera, passes, flights, lightning, and trading detail for speed |
| `src/world/city.worker.js`, `citymesh.js` | Turn map tiles into 3D, off the main thread |
| `src/world/city.js` | Loads a city and keeps it on the graphics card |
| `src/world/globe.js` | The planet: satellite pictures, wind lines, aurora |
| `src/world/numerals.js` | Digits as solid objects that turn when they change |
| `src/world/shaders/` | Buildings, water, streets, sky, clouds, ice, bloom and film |
| `src/world/scene.js` | Turns a weather reading into settings for the world |
| `src/lib/` | Weather, planet data, astronomy, city names, sound |
| `src/components/` | Canvas, time tape, place finder, orbit view |
| `api/planet.js` | Vercel function: gathers the data for the globe once and caches it for everyone |

It renders at the screen's own resolution and lowers cloud and reflection detail first if the graphics chip is slow. Phones get a smaller city. Without WebGL2 the page falls back to a flat sky with the same readings. With reduced motion turned on there is no lightning, flying or drifting. Lightning is held under three flashes a second.

## Good to know

- Open-Meteo's free API is for **non-commercial use**.
- "Use my location" sends your coordinates to Open-Meteo, loads the map around you from OpenFreeMap, and asks [BigDataCloud](https://www.bigdatacloud.com/) for the town name. It is never put in the link.

## License

MIT © 2025 Apurba Das

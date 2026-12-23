# Weather Snap

The weather for any city, shown as the actual sky above it.

![Weather Snap](preview.png)

There are no icons and no cards. The page is a real-time 3D sky: the sun and moon are where they really are over that city, the clouds are as thick as the forecast says and drift with the wind, and rain, snow, fog and lightning appear when they are in the data. The temperature stands in the valley as a solid object, coloured by how hot it is.

- **Drag the tape** to move through the week and watch the sky change with it, or press play. Arrow keys work too.
- **Find a storm.** The finder checks 55 places around the world and lists the wildest weather happening right now.
- **Click the sky** to throw lightning. Hit the number and it jolts; keep clicking and you brew a storm.
- **Move the cursor** to part the clouds and look around the number. Changing city flies you there.
- **Sound** of the wind, rain and thunder, generated in the browser.
- Celsius or Fahrenheit, shareable links, local time for every city, air quality and UV.

## Run it

```bash
npm install
npm run dev
```

No API key and no `.env` file needed.

| Command | Does |
| --- | --- |
| `npm run build` | Production build in `dist` |
| `npm test` | Unit tests |
| `npm run lint` | ESLint |

## How it is built

React and Vite, plus WebGL2 written by hand with no 3D library.

| Path | What is there |
| --- | --- |
| `src/lib/weather.js` | Forecast, search, air quality, and turning numbers into sentences |
| `src/lib/astro.js` | Sun and moon positions, moon phase |
| `src/lib/sound.js` | Synthesised wind, rain and thunder |
| `src/sky/scene.js` | Turns a weather reading into settings for the sky |
| `src/sky/shaders.js` | Ray-marched clouds, sky, hills, numerals, rain on glass |
| `src/sky/engine.js` | Renderer; lowers its own resolution on slow graphics chips |
| `src/components/` | Time tape, place finder, canvas |

Without WebGL2 the page falls back to a flat sky with the same readings. It also respects the reduced motion setting: no lightning flashes and no drifting.

## Data

Weather, air quality and city search come from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Its free API is for **non-commercial use**. "Use my location" sends the coordinates to Open-Meteo, and to [BigDataCloud](https://www.bigdatacloud.com/) to look up the town name.

## License

MIT © 2025 Apurba Das

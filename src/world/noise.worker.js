import { buildNoise } from './noise.js'

const noise = buildNoise()
self.postMessage(noise, [noise.buffer])

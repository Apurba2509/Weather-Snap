// Wind, rain and thunder, synthesised from noise. Nothing to download.
export class Ambience {
  constructor() {
    const ctx = (this.ctx = new AudioContext())
    this.out = ctx.createGain()
    this.out.gain.value = 0
    this.out.connect(ctx.destination)
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    this.wind = this.voice('lowpass', 320, 1.5)
    this.rain = this.voice('bandpass', 2600, 0.4)
    // A slow wobble keeps the wind from sounding like a fan.
    const lfo = ctx.createOscillator()
    const depth = ctx.createGain()
    lfo.frequency.value = 0.13
    depth.gain.value = 130
    lfo.connect(depth).connect(this.wind.filter.frequency)
    lfo.start()
  }

  voice(type, frequency, q) {
    const { ctx } = this
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    source.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = q
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(filter).connect(gain).connect(this.out)
    source.start()
    return { filter, gain }
  }

  play(on) {
    if (on) this.ctx.resume()
    this.out.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.4)
    this.on = on
  }

  set({ wind, rain }) {
    const t = this.ctx.currentTime
    this.wind.gain.gain.setTargetAtTime(Math.min(0.14 + wind / 110, 0.6), t, 0.6)
    this.rain.gain.gain.setTargetAtTime(rain * 0.22, t, 0.6)
  }

  /** Air rushing past, for the flight between cities. */
  whoosh() {
    if (!this.on) return
    const { ctx } = this
    const t = ctx.currentTime
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 0.8
    filter.frequency.setValueAtTime(180, t)
    filter.frequency.exponentialRampToValueAtTime(1800, t + 0.75)
    filter.frequency.exponentialRampToValueAtTime(140, t + 1.9)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.7, t + 0.7)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.9)
    source.connect(filter).connect(gain).connect(this.out)
    source.start(t)
    source.stop(t + 2)
  }

  thunder(delay = 0.4 + Math.random() * 1.4) {
    if (!this.on) return
    const { ctx } = this
    const t = ctx.currentTime + delay
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    source.playbackRate.value = 0.4
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(420, t)
    filter.frequency.exponentialRampToValueAtTime(60, t + 3)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.9, t + 0.08)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 3.6)
    source.connect(filter).connect(gain).connect(this.out)
    source.start(t)
    source.stop(t + 4)
  }

  close() { this.ctx.close() }
}

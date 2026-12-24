// The colour of open country anywhere on Earth, read off a satellite picture:
// tan in the desert, green in Bengal, white on the ice.
let picture = null

const load = () => (picture ??= new Promise((resolve, reject) => {
  const img = new Image()
  img.onload = () => {
    const c = document.createElement('canvas')
    c.width = 1024
    c.height = 512
    const g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0, 1024, 512)
    resolve(g)
  }
  img.onerror = () => { picture = null; reject(new Error('No satellite picture')) }
  img.src = '/earth/day-small.webp'
}))

export async function groundColour(lat, lon) {
  const g = await load()
  const x = Math.round(((lon + 180) / 360) * 1024), y = Math.round(((90 - lat) / 180) * 512)
  const { data } = g.getImageData(Math.min(Math.max(x - 3, 0), 1017), Math.min(Math.max(y - 3, 0), 505), 7, 7)
  const sum = [0, 0, 0]
  let n = 0
  for (let i = 0; i < data.length; i += 4) {
    const [r, green, b] = [data[i], data[i + 1], data[i + 2]]
    if (b > green * 1.12 && b > r * 1.2) continue // sea
    sum[0] += r; sum[1] += green; sum[2] += b; n++
  }
  if (n < 4) return [0.11, 0.14, 0.06]
  return sum.map((v) => Math.min((v / n / 255) ** 2.2 * 1.25 + 0.012, 0.8))
}

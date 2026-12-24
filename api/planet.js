import { gatherPlanet } from '../src/lib/planet.js'

// Weather for the whole globe takes several hundred lookups. They are made here
// once and shared: the CDN serves everyone the same answer for half an hour.
const FRESH = 20 * 60 * 1000
let kept = null

export async function GET() {
  try {
    if (!kept || Date.now() - kept.at > FRESH) kept = await gatherPlanet()
    return Response.json(kept, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400' } })
  } catch (error) {
    if (kept) return Response.json(kept, { headers: { 'Cache-Control': 'public, s-maxage=120' } })
    return Response.json({ error: String(error?.message ?? error) }, { status: 502, headers: { 'Cache-Control': 'no-store' } })
  }
}

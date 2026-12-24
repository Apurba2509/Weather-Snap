import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/** Runs the functions in /api during development, the way Vercel does when live. */
const functions = {
  name: 'local-functions',
  configureServer(server) {
    server.middlewares.use('/api/planet', async (_, res) => {
      const { GET } = await server.ssrLoadModule('/api/planet.js')
      const reply = await GET()
      res.statusCode = reply.status
      reply.headers.forEach((v, k) => res.setHeader(k, v))
      res.end(await reply.text())
    })
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), functions],
  worker: { format: 'es' },
})

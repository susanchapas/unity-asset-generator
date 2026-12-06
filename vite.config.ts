import { Readable } from 'node:stream'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

function apiDev(): Plugin {
  return {
    name: 'api-dev',
    configureServer(server) {
      const env = loadEnv(server.config.mode, server.config.envDir || server.config.root, '')
      for (const key of ['GEMINI_API_KEY', 'LOCAL_LLM_URL', 'LOCAL_LLM_MODEL', 'LOCAL_LLM_API_KEY']) {
        if (!process.env[key] && env[key]) process.env[key] = env[key]
      }
      server.middlewares.use('/api/generate', async (req, res) => {
        const controller = new AbortController()
        res.on('close', () => {
          if (!res.writableEnded) controller.abort()
        })
        try {
          const { default: handler } = await server.ssrLoadModule('/api/generate.ts')
          const request = new Request(`http://${req.headers.host}${req.url}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: req.method === 'POST' ? (Readable.toWeb(req) as ReadableStream) : undefined,
            duplex: 'half',
            signal: controller.signal,
          } as RequestInit)
          const response: Response = await handler.fetch(request)
          if (res.writableEnded || res.destroyed) return
          res.statusCode = response.status
          res.setHeader('Content-Type', 'application/json')
          res.end(await response.text())
        } catch (e) {
          if (res.writableEnded || res.destroyed) return
          console.error('[api/generate]', e)
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : 'Internal server error' }))
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), apiDev()],
})

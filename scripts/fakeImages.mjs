/**
 * A small fake of the picture services, for the headless self-test: Unsplash and Pexels search,
 * Unsplash's "photo used" call, OpenAI's image generation and Gemini's image output, plus the
 * picture files themselves. It speaks the real reply formats and never calls the real services.
 *
 *   const fake = await startFakeImages()
 *   // Unsplash: fake.url + '/unsplash'   Pexels: fake.url + '/pexels/v1'
 *   // OpenAI:   fake.url + '/openai/v1'  Google: fake.url + '/google/v1beta'
 */
import { createServer } from 'node:http'

/** a real 1×1 PNG */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)
/** the same picture with zero bytes after its end, so its base64 is long like a real one */
const PNG_B64 = Buffer.concat([PNG, Buffer.alloc(120)]).toString('base64')

export async function startFakeImages() {
  /** what reached the fake: the service, the path, and whether a key came with it */
  const requests = []
  let base = ''

  const unsplashPhoto = (n) => ({
    id: `u${n}`,
    width: 3000,
    height: 2000,
    alt_description: `herbal tea in a glass cup ${n}`,
    urls: { regular: `${base}/img/unsplash-${n}.png`, small: `${base}/img/unsplash-${n}.png` },
    links: {
      html: `https://unsplash.com/photos/u${n}`,
      download_location: `${base}/unsplash/photos/u${n}/download`
    },
    user: { name: 'Ana Leaf', links: { html: 'https://unsplash.com/@ana' } }
  })
  const pexelsPhoto = (n) => ({
    id: 900 + n,
    width: 3000,
    height: 2000,
    url: `https://www.pexels.com/photo/tea-${n}/`,
    photographer: 'Sam Brew',
    photographer_url: 'https://www.pexels.com/@sam',
    alt: `chamomile flowers ${n}`,
    src: { large2x: `${base}/img/pexels-${n}.png`, medium: `${base}/img/pexels-${n}.png` }
  })

  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://fake')
      const path = url.pathname
      const send = (status, body, type = 'application/json') => {
        res.writeHead(status, { 'content-type': type, 'x-ratelimit-remaining': '49' })
        res.end(type === 'application/json' ? JSON.stringify(body) : body)
      }
      const auth = String(req.headers.authorization ?? req.headers['x-goog-api-key'] ?? '')
      const service = path.split('/')[1] ?? ''
      requests.push({ service, method: req.method, path, keyed: auth.length > 0 })

      if (path.startsWith('/img/')) return send(200, PNG, 'image/png')
      if (!auth) return send(401, { errors: ['OAuth error: The access token is invalid'] })

      if (path === '/unsplash/search/photos') {
        if (!auth.startsWith('Client-ID ')) return send(401, { errors: ['no Client-ID'] })
        return send(200, {
          total: 2,
          total_pages: 1,
          results: [unsplashPhoto(1), unsplashPhoto(2)]
        })
      }
      if (/^\/unsplash\/photos\/[^/]+\/download$/.test(path))
        return send(200, { url: `${base}/img/x.png` })
      if (path === '/pexels/v1/search')
        return send(200, {
          total_results: 2,
          page: 1,
          per_page: 24,
          photos: [pexelsPhoto(1), pexelsPhoto(2)]
        })

      if (req.method === 'POST' && path === '/openai/v1/images/generations') {
        let body
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          return send(400, { error: { message: 'invalid JSON' } })
        }
        if (!body.prompt || !body.model)
          return send(400, { error: { message: 'prompt and model are required' } })
        if (!/^\d+x\d+$/.test(body.size ?? '')) return send(400, { error: { message: 'bad size' } })
        return send(200, { created: 1, data: [{ b64_json: PNG_B64 }] })
      }
      if (req.method === 'POST' && /^\/google\/v1beta\/models\/[^/]+:generateContent$/.test(path))
        return send(200, {
          candidates: [
            { content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG_B64 } }] } }
          ]
        })
      return send(404, { error: { message: `no route ${path}` } })
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  base = `http://127.0.0.1:${port}`
  return {
    url: base,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
    closeAllConnections: () => server.closeAllConnections()
  }
}

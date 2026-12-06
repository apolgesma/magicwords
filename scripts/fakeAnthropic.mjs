/**
 * A small fake of the Anthropic Messages API, for tests and for the headless self-test.
 * It speaks the real wire format (JSON and server-sent events), so the real SDK talks to it
 * unchanged, and it refuses the requests the real API refuses for current models, so the app
 * cannot quietly depend on something the live service would reject.
 *
 *   const fake = await startFakeAnthropic()
 *   new Anthropic({ apiKey: 'test', baseURL: fake.url })
 *
 * It never calls the real service and needs no key.
 */
import { createServer } from 'node:http'

const FORBIDDEN_PARAMS = ['temperature', 'top_p', 'top_k']

/** ~3.5 characters per token, the same guess the app uses */
const tokens = (s) => Math.ceil(s.length / 3.5)

function systemText(body) {
  if (typeof body.system === 'string') return body.system
  if (Array.isArray(body.system)) return body.system.map((b) => b.text ?? '').join('\n')
  return ''
}

function userText(body) {
  return (body.messages ?? [])
    .map((m) =>
      typeof m.content === 'string'
        ? m.content
        : (m.content ?? []).map((b) => b.text ?? '').join('')
    )
    .join('\n')
}

const between = (s, a, b) => {
  const i = s.indexOf(a)
  if (i < 0) return ''
  const j = s.indexOf(b, i + a.length)
  return s.slice(i + a.length, j < 0 ? undefined : j).trim()
}

// ---------------------------------------------------------------- scripted answers

const WORD_SWAPS = {
  quick: 'swift',
  big: 'large',
  happy: 'glad',
  dog: 'hound',
  farmer: 'grower',
  fox: 'vixen',
  helps: 'assists'
}

function swapWords(text) {
  let changed = false
  const out = text.replace(/\b[A-Za-z]+\b/g, (w) => {
    const swap = WORD_SWAPS[w.toLowerCase()]
    if (!swap) return w
    changed = true
    return w[0] === w[0].toUpperCase() ? swap[0].toUpperCase() + swap.slice(1) : swap
  })
  return changed ? out : out.replace(/^(\S+)/, '$1 truly')
}

function fakeEdit(system, text) {
  if (system.includes('half its length')) {
    const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text]
    return sentences
      .slice(0, Math.max(1, Math.ceil(sentences.length / 2)))
      .join('')
      .trim()
  }
  if (system.includes('one and a half'))
    return `${swapWords(text)} Moreover, this is explained in a little more detail here.`
  return swapWords(text)
}

function fakeSpin(text) {
  const spins = []
  for (const [word, alt] of Object.entries(WORD_SWAPS)) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(text))
      spins.push({ original: word, alternatives: [alt, `${alt}ish`] })
  }
  return JSON.stringify({ spins })
}

function titleCase(s) {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase())
}

function fakeAnswer(task, system, user) {
  switch (task) {
    case 'ping':
      return 'ok'
    case 'synonyms':
      return JSON.stringify({ synonyms: ['swift', 'speedy', 'brisk'] })
    case 'edit':
      return `<result>${fakeEdit(system, between(user, '<text>', '</text>'))}</result>`
    case 'spin':
      return fakeSpin(between(user, '<text>', '</text>'))
    case 'titles': {
      const kw = between(user, 'Main keyword:', '\n') || 'topic'
      return JSON.stringify({
        titles: [
          `How to Use ${titleCase(kw)}: A Simple Guide`,
          `${titleCase(kw)}: 7 Tips That Work`,
          `What Is ${titleCase(kw)}?`,
          `The Benefits of ${titleCase(kw)}`,
          `${titleCase(kw)} Explained for Beginners`
        ]
      })
    }
    case 'outline': {
      const n = Number(/exactly (\d+) body sections/.exec(system)?.[1] ?? 4)
      const kw = between(user, 'Main keyword:', '\n') || 'topic'
      return JSON.stringify({
        sections: Array.from({ length: n }, (_, i) => ({
          heading:
            i === 0 ? `What Is ${titleCase(kw)}?` : `Step ${i}: Working With ${titleCase(kw)}`,
          points: [`Point A of section ${i + 1}`, `Point B of section ${i + 1}`]
        }))
      })
    }
    case 'draft': {
      const kw = between(user + system, 'Main keyword:', '\n') || 'topic'
      const heading = /Start with the line "## ([^"]+)"/.exec(user)?.[1]
      if (!heading)
        return `${titleCase(kw)} is a practical subject that many readers want to understand. This opening explains it in plain words.`
      return `## ${heading}\n\nThis section explains ${kw} clearly. It stays on one idea and uses plain words.\n\nA second short paragraph adds a useful detail about ${kw} without repeating the first.`
    }
    case 'meta': {
      const title = between(user, 'Title:', '\n') || 'Title'
      return JSON.stringify({
        metaTitle: title.slice(0, 58),
        metaDescription:
          'A clear, practical guide that explains the topic step by step, with simple advice you can use today and answers to common questions.',
        faq: [
          { question: 'What is this about?', answer: 'It explains the topic in plain words.' },
          { question: 'Who is it for?', answer: 'Anyone who wants a quick, clear answer.' },
          { question: 'How long does it take?', answer: 'Only a few minutes to read.' }
        ]
      })
    }
    case 'phrases':
      return JSON.stringify({
        phrases: [
          { phrase: 'in order to', alternatives: ['so as to', 'to'] },
          { phrase: 'a lot of', alternatives: ['many', 'plenty of'] },
          { phrase: 'take care of', alternatives: ['look after', 'care for'] }
        ]
      })
    case 'imageprompt':
      return JSON.stringify({
        prompt:
          'A glass teapot of chamomile tea on a wooden kitchen table, soft morning light, natural photograph, no text.',
        query: 'chamomile tea',
        alt: 'Chamomile tea brewing in a glass teapot'
      })
    case 'research': {
      const seed = between(user, 'Seed keyword:', '\n') || 'topic'
      return JSON.stringify({
        groups: [
          {
            topic: 'Basics',
            intent: 'informational',
            keywords: [`what is ${seed}`, `${seed} for beginners`, `${seed} guide`]
          },
          { topic: 'Buying', intent: 'transactional', keywords: [`best ${seed}`, `${seed} price`] }
        ],
        questions: [`How does ${seed} work?`, `Is ${seed} worth it?`],
        related: [`${seed} tips`, `${seed} benefits`]
      })
    }
    case 'review': {
      const article = between(user, '<article>', '</article>')
      const first = (article.match(/[^.!?\n#][^.!?\n]*[.!?]/) ?? [''])[0].trim()
      return JSON.stringify({
        summary: 'The article is clear but the opening could answer the question faster.',
        findings: first
          ? [
              {
                excerpt: first,
                problem: 'The opening does not answer the question directly.',
                suggestion: 'Lead with the answer.',
                rewrite: `In short: ${first}`
              }
            ]
          : [],
        gaps: ['Costs', 'Common mistakes']
      })
    }
    default:
      return `Unknown task: ${task}`
  }
}

// ------------------------------------------------------------------------- server

/**
 * @param {object} [opts]
 * @param {(ctx: {task: string, system: string, user: string, body: any}) => (string | {text?: string, stopReason?: string, status?: number, error?: any, usage?: object, delayMs?: number} | undefined)} [opts.respond]
 *   override the answer; return undefined to use the built-in one
 */
export async function startFakeAnthropic(opts = {}) {
  const requests = []
  const failures = [] // queued { status, type, message } returned before any answer
  const state = { delayMs: 0 }

  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]
      if (req.method !== 'POST' || path !== '/v1/messages') {
        res.writeHead(404, { 'content-type': 'application/json' })
        return res.end(
          JSON.stringify({
            type: 'error',
            error: { type: 'not_found_error', message: `no route ${path}` }
          })
        )
      }
      let body
      try {
        body = JSON.parse(raw)
      } catch {
        return error(res, 400, 'invalid_request_error', 'invalid JSON')
      }
      // the SDK sends the key as a bearer token; older clients use x-api-key. Both are valid.
      const bearer = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))
      const key = req.headers['x-api-key'] ?? bearer?.[1]
      const system = systemText(body)
      const user = userText(body)
      const task = /^TASK:\s*(\w+)/m.exec(system)?.[1] ?? 'unknown'
      requests.push({ headers: req.headers, body, task, system, user, url: req.url })

      if (!key) return error(res, 401, 'authentication_error', 'an API key is required')
      if (key === 'bad-key') return error(res, 401, 'authentication_error', 'invalid x-api-key')

      const queued = failures.shift()
      if (queued)
        return error(
          res,
          queued.status,
          queued.type ?? 'api_error',
          queued.message ?? 'injected failure',
          queued.headers
        )

      // what the real API rejects for the current models
      for (const p of FORBIDDEN_PARAMS) {
        if (p in body)
          return error(res, 400, 'invalid_request_error', `${p}: not supported for this model`)
      }
      if (body.tool_choice && ['any', 'tool'].includes(body.tool_choice.type)) {
        return error(
          res,
          400,
          'invalid_request_error',
          'tool_choice: type "tool" and "any" are not supported for this model.'
        )
      }
      if (body.thinking && body.thinking.type === 'disabled')
        return error(
          res,
          400,
          'invalid_request_error',
          'thinking.type: disabled is not supported for this model'
        )
      if (body.thinking && body.thinking.type === 'enabled')
        return error(
          res,
          400,
          'invalid_request_error',
          'thinking.type: enabled is not supported for this model'
        )
      const last = (body.messages ?? []).at(-1)
      if (last && last.role === 'assistant')
        return error(
          res,
          400,
          'invalid_request_error',
          'assistant prefill is not supported for this model'
        )
      if (typeof body.max_tokens !== 'number' || body.max_tokens < 1)
        return error(res, 400, 'invalid_request_error', 'max_tokens is required')
      if (!body.model) return error(res, 400, 'invalid_request_error', 'model is required')

      const custom = opts.respond?.({ task, system, user, body })
      let reply = typeof custom === 'string' ? { text: custom } : (custom ?? {})
      if (reply.status)
        return error(
          res,
          reply.status,
          reply.error?.type ?? 'api_error',
          reply.error?.message ?? 'error'
        )
      const text = reply.text ?? fakeAnswer(task, system, user)
      const usage = {
        input_tokens: tokens(system + user),
        output_tokens: tokens(text),
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        ...(reply.usage ?? {})
      }
      const stopReason = reply.stopReason ?? 'end_turn'
      const delay = reply.delayMs ?? state.delayMs
      const finish = () =>
        body.stream
          ? stream(res, body.model, text, usage, stopReason)
          : json(res, body.model, text, usage, stopReason)
      if (delay) setTimeout(finish, delay)
      else finish()
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    /** the next request fails with this HTTP status before any answer */
    failNext(status, message, type) {
      failures.push({ status, message, type })
    },
    setDelay(ms) {
      state.delayMs = ms
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
    closeAllConnections: () => server.closeAllConnections?.()
  }
}

function error(res, status, type, message, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify({ type: 'error', error: { type, message } }))
}

function message(model, text, usage, stopReason) {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    model,
    content: text ? [{ type: 'text', text }] : [],
    stop_reason: stopReason,
    stop_sequence: null,
    ...(stopReason === 'refusal'
      ? {
          stop_details: {
            type: 'refusal',
            category: 'general_harms',
            explanation: 'The request was declined.'
          }
        }
      : {}),
    usage
  }
}

function json(res, model, text, usage, stopReason) {
  res.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_fake' })
  res.end(JSON.stringify(message(model, text, usage, stopReason)))
}

function stream(res, model, text, usage, stopReason) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    'request-id': 'req_fake'
  })
  const send = (event, data) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`)
  const start = message(model, '', { ...usage, output_tokens: 1 }, null)
  send('message_start', { message: start })
  if (text) {
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    for (let i = 0; i < text.length; i += 24)
      send('content_block_delta', {
        index: 0,
        delta: { type: 'text_delta', text: text.slice(i, i + 24) }
      })
    send('content_block_stop', { index: 0 })
  }
  send('message_delta', {
    delta: {
      stop_reason: stopReason,
      stop_sequence: null,
      ...(stopReason === 'refusal'
        ? {
            stop_details: {
              type: 'refusal',
              category: 'general_harms',
              explanation: 'The request was declined.'
            }
          }
        : {})
    },
    usage: {
      output_tokens: usage.output_tokens,
      input_tokens: usage.input_tokens,
      cache_read_input_tokens: usage.cache_read_input_tokens,
      cache_creation_input_tokens: usage.cache_creation_input_tokens
    }
  })
  send('message_stop', {})
  res.end()
}

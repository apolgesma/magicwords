/**
 * A fake of Copyscape, Originality.ai and GPTZero, for tests and the headless self-test.
 * It speaks the wire formats from each service's own documentation and refuses what they
 * refuse (missing or wrong key, a body of the wrong shape, text that is too short), so the app
 * cannot quietly depend on something a live service would reject.
 *
 *   const fake = await startFakeChecks()
 *   // Copyscape:    fake.url + '/api/?u=...&k=...&o=csearch&f=json'
 *   // Originality:  fake.url + '/api/v3/scan'
 *   // GPTZero:      fake.url + '/v2/predict/text'
 *
 * It never calls a real service and needs no real key. What it returns depends on the text:
 *  - a sentence with "bergamot" in it counts as copied from a web page,
 *  - a sentence with "Moreover" or "delve" counts as AI-written,
 *  - the markers TRIGGER_SERVER_ERROR, TRIGGER_OUT_OF_CREDITS and TRIGGER_SLOW make a request
 *    fail with a 500, fail with out-of-credits, or take three seconds.
 */
import { createServer } from 'node:http'

export const FAKE_KEYS = {
  copyscape: { username: 'fakeuser', key: 'copyscape-key-0001' },
  originality: 'originality-key-0002',
  gptzero: 'gptzero-key-000003'
}

const words = (s) => (s.match(/\S+/g) ?? []).length
const sentences = (s) =>
  s
    .match(/[^.!?\n]+[.!?]?/g)
    ?.map((x) => x.trim())
    .filter(Boolean) ?? []
const isCopied = (s) => /bergamot/i.test(s)
const looksAi = (s) => /\b(moreover|delve)\b/i.test(s)

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function startFakeChecks() {
  /** what reached the fake: provider, path, query (without the key), body size */
  const requests = []
  const balances = { copyscape: 12.5 }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake')
    const raw = await readBody(req)
    const json = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(obj))
    }
    const log = (provider, extra = {}) => {
      const q = Object.fromEntries(url.searchParams)
      delete q.k
      requests.push({
        provider,
        method: req.method,
        path: url.pathname,
        query: q,
        bytes: raw.length,
        ...extra
      })
    }

    // markers that make any request misbehave (read from the text that was sent)
    const trigger = (text) => {
      if (text.includes('TRIGGER_SLOW')) return sleep(3000)
      return undefined
    }
    const failures = (text) => {
      if (text.includes('TRIGGER_SERVER_ERROR')) return { status: 500, body: { error: 'boom' } }
      if (text.includes('TRIGGER_OUT_OF_CREDITS'))
        return { status: 429, body: { error: 'You are out of credits', code: 'out_of_credits' } }
      return null
    }

    // ----------------------------------------------------------------------- Copyscape
    if (url.pathname === '/api/') {
      const q = url.searchParams
      log('copyscape', {
        x: q.get('x'),
        l: q.get('l'),
        c: q.get('c'),
        o: q.get('o'),
        f: q.get('f')
      })
      if (q.get('f') !== 'json') return json(200, { error: 'This fake only speaks f=json' })
      if (q.get('u') !== FAKE_KEYS.copyscape.username || q.get('k') !== FAKE_KEYS.copyscape.key)
        return json(200, { error: 'Invalid username or API key' })
      if (q.get('o') === 'balance')
        return json(200, { value: balances.copyscape, today: 9990, total: 0 })
      if (q.get('o') !== 'csearch') return json(200, { error: 'Unknown operation' })
      if (req.method !== 'POST') return json(200, { error: 'Text searches must be sent by POST' })
      if (q.get('e') !== 'UTF-8') return json(200, { error: 'Text encoding is required (e=UTF-8)' })
      const f = failures(raw)
      if (f) return json(f.status, f.body)
      await trigger(raw)

      const testMode = q.get('x') === '1'
      const n = words(raw)
      if (n < 5) return json(200, { error: 'The text is too short to check' })
      const base = 0.03 + 0.01 * Math.ceil(Math.max(0, n - 200) / 100)
      const cost = testMode ? 0 : Math.round((base + 0.02) * 100) / 100
      const limit = q.get('l') ? Number(q.get('l')) : 0
      if (limit > 0 && cost > limit)
        return json(200, { error: 'The spend limit you set would be exceeded' })

      if (testMode) {
        // like the real service: searches a sample page, not the posted text
        return json(200, {
          querywords: 40,
          cost: 0,
          count: 1,
          allpercentmatched: 100,
          allwordsmatched: 40,
          allviewurl: 'https://www.copyscape.com/view.php?o=test',
          result: [
            {
              index: 1,
              url: 'http://www.copyscape.com/example.html',
              title: 'Copyscape example page',
              textsnippet: 'This is an example page used for test searches.',
              htmlsnippet: 'This is an <b>example</b> page used for test searches.',
              minwordsmatched: 40,
              viewurl: 'https://www.copyscape.com/view.php?o=test&i=1',
              urlwords: 40,
              wordsmatched: 40,
              percentmatched: 100,
              textmatched: 'This is an example page used for test searches'
            }
          ]
        })
      }
      const copied = sentences(raw).filter(isCopied)
      const copiedWords = copied.reduce((t, s) => t + words(s), 0)
      const pct = n > 0 ? Math.round((copiedWords / n) * 100) : 0
      return json(200, {
        querywords: n,
        cost,
        count: copied.length ? 1 : 0,
        ...(copied.length
          ? {
              allpercentmatched: pct,
              allwordsmatched: copiedWords,
              allviewurl: 'https://www.copyscape.com/view.php?o=x'
            }
          : { allpercentmatched: 0, allwordsmatched: 0 }),
        result: copied.length
          ? [
              {
                index: 1,
                url: 'https://tea-blog.example/bergamot-guide',
                title: 'The <b>Bergamot</b> Guide',
                textsnippet: copied[0].slice(0, 80),
                htmlsnippet: copied[0].slice(0, 80),
                minwordsmatched: Math.max(1, copiedWords - 3),
                viewurl: 'https://www.copyscape.com/view.php?o=x&i=1',
                urlwords: 900,
                wordsmatched: copiedWords,
                percentmatched: pct,
                textmatched: copied.join(' ... ')
              }
            ]
          : []
      })
    }

    // -------------------------------------------------------------------- Originality.ai
    if (url.pathname.startsWith('/api/v3/')) {
      if (req.headers['x-oai-api-key'] !== FAKE_KEYS.originality) {
        log('originality', { path: url.pathname })
        return json(401, { error: 'Invalid API key' })
      }
      if (url.pathname === '/api/v3/account/balance' && req.method === 'GET') {
        log('originality')
        return json(200, { credits: 8646, subscriptionCredits: 1745 })
      }
      if (url.pathname !== '/api/v3/scan' || req.method !== 'POST') {
        log('originality')
        return json(404, { error: 'Not found' })
      }
      let b
      try {
        b = JSON.parse(raw)
      } catch {
        log('originality')
        return json(400, { error: 'Body must be JSON' })
      }
      log('originality', {
        flags: {
          ai: b.check_ai,
          plagiarism: b.check_plagiarism,
          facts: b.check_facts,
          store: b.storeScan
        },
        model: b.aiModelVersion
      })
      const bools = [
        'check_ai',
        'check_plagiarism',
        'check_facts',
        'check_readability',
        'check_grammar',
        'storeScan'
      ]
      if (
        typeof b.title !== 'string' ||
        typeof b.content !== 'string' ||
        !bools.every((k) => typeof b[k] === 'boolean')
      )
        return json(400, {
          error: 'title, content and the check_* and storeScan flags are required'
        })
      if (!['multilang', 'model-5.0', 'model-5.0-max'].includes(b.aiModelVersion))
        return json(400, { error: 'aiModelVersion is not valid' })
      if (!b.check_ai && !b.check_plagiarism)
        return json(400, { error: 'Choose at least one check' })
      const f = failures(b.content)
      if (f) return json(f.status, f.body)
      await trigger(b.content)
      const n = words(b.content)
      if (b.check_ai && n < 50)
        return json(400, { error: 'Content must be at least 50 words for AI detection' })

      const sents = sentences(b.content)
      const results = {
        properties: { id: 'fake', title: b.title },
        credits: { used: Math.ceil(n / 100) }
      }
      if (b.check_ai) {
        let at = 0
        results.ai = {
          model: b.aiModelVersion,
          prediction_label: sents.some(looksAi) ? 'ai' : 'human',
          ai_assisted_percent: sents.length
            ? Math.round((sents.filter(looksAi).length / sents.length) * 100)
            : 0,
          sentences: sents.map((t) => {
            const start = b.content.indexOf(t, at)
            at = start + t.length
            return {
              start_index: start,
              end_index: at,
              text: t,
              ai_score: looksAi(t) ? 0.93 : 0.04
            }
          })
        }
      }
      if (b.check_plagiarism) {
        const copied = sents.filter(isCopied)
        results.plagiarism = {
          score: sents.length ? Math.round((copied.length / sents.length) * 100) : 0,
          results: copied.map((phrase) => ({
            phrase,
            results: [
              {
                link: 'https://tea-blog.example/bergamot-guide',
                title: 'The Bergamot Guide',
                scores: [{ score: 0.95, sentence: `... ${phrase.slice(0, 60)}` }],
                cite_info: { authors: [], publisher: '', identifiers: { doi: '', isbn: '' } },
                timestamps: { date_modified: '', date_published: '' },
                source_category: 'web',
                submission_meta: ''
              }
            ]
          }))
        }
      }
      return json(200, { results })
    }

    // ------------------------------------------------------------------------- GPTZero
    if (url.pathname === '/v2/predict/text' || url.pathname === '/v3/usage-stats') {
      if (req.headers['x-api-key'] !== FAKE_KEYS.gptzero) {
        log('gptzero', { path: url.pathname })
        return json(req.headers['x-api-key'] ? 403 : 401, { error: 'Invalid API key' })
      }
      if (url.pathname === '/v3/usage-stats') {
        log('gptzero')
        return json(200, { data: { credits_left: 4200, credits_used: 800, plan: 'Test plan' } })
      }
      let b
      try {
        b = JSON.parse(raw)
      } catch {
        log('gptzero')
        return json(400, { error: 'Body must be JSON' })
      }
      log('gptzero', { keys: Object.keys(b) })
      if (typeof b.document !== 'string' || !b.document.trim())
        return json(400, { error: 'document is required' })
      if (b.document.length > 150000)
        return json(400, { error: 'Text exceeds the plan character limit' })
      const f = failures(b.document)
      if (f) return json(f.status, f.body)
      await trigger(b.document)
      const sents = sentences(b.document)
      const flagged = sents.filter(looksAi).length
      const predicted = flagged === 0 ? 'human' : flagged === sents.length ? 'ai' : 'mixed'
      return json(200, {
        version: 'fake',
        documents: [
          {
            predicted_class: predicted,
            class_probabilities: {
              human: predicted === 'human' ? 0.97 : 0.02,
              ai: predicted === 'ai' ? 0.97 : 0.01,
              mixed: predicted === 'mixed' ? 0.97 : 0.02
            },
            confidence_category: 'high',
            result_message:
              predicted === 'human'
                ? 'Our detector is highly confident that the text is written entirely by a human'
                : 'Our detector is highly confident that the text may include parts written by AI',
            paragraphs: [
              { start_sentence_index: 0, num_sentences: sents.length, completely_generated_prob: 0 }
            ],
            sentences: sents.map((t) => ({
              sentence: t,
              generated_prob: looksAi(t) ? 0.97 : 0.02,
              perplexity: 0,
              should_mask: /^#/.test(t),
              masking_reason: null,
              highlight_sentence_for_ai: looksAi(t)
            }))
          }
        ]
      })
    }

    json(404, { error: 'Not found' })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    setCopyscapeBalance: (v) => (balances.copyscape = v),
    close: () => new Promise((resolve) => server.close(() => resolve())),
    closeAllConnections: () => server.closeAllConnections?.()
  }
}

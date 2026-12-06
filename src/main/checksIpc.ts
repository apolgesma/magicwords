import { CheckError } from '../core/checks/errors'
import {
  ALL_PROVIDERS,
  type CheckKind,
  type CheckProvider,
  type SavedDetection,
  type SavedPlagiarism
} from '../core/checks/types'
import type { CheckEstimate } from '../core/checks/estimate'
import type { MagicWordsApi } from '../shared/api'
import { encodeAiError } from '../shared/aiError'
import { KeyError } from './ai/vault'
import type { ChecksService, CheckRequest } from './checks/service'
import type { ReportFormat } from './reportExport'
import { int, obj, oneOf, str } from './validate'

/** The paid checks send text to other companies: keep one request to a sensible size. */
const MAX_CHECK_TEXT = 400_000

type ChecksKey =
  | 'checksStatus'
  | 'checksSaveSettings'
  | 'checksSaveKey'
  | 'checksClearKey'
  | 'checksTestKey'
  | 'checksEstimate'
  | 'checksRunPlagiarism'
  | 'checksRunDetection'
  | 'checksCancel'
  | 'checksSaved'
  | 'checksSaveReport'
  | 'checksLocalUniqueness'
  | 'reportExport'

export type ChecksHandlers = {
  [K in ChecksKey]: (...args: unknown[]) => Promise<Awaited<ReturnType<MagicWordsApi[K]>>>
}

const provider = (v: unknown): CheckProvider => oneOf(v, 'provider', ALL_PROVIDERS)

function requestFrom(v: unknown): CheckRequest {
  const o = obj(v, 'request')
  const requestId = str(o.requestId, 'requestId', 80)
  if (!requestId) throw new Error('requestId is required')
  return {
    requestId,
    text: str(o.text, 'text', MAX_CHECK_TEXT),
    articleId: int(o.articleId ?? 0, 'articleId', 0),
    projectId: int(o.projectId ?? 0, 'projectId', 0),
    provider: o.provider === undefined ? undefined : provider(o.provider)
  }
}

/** The page sees only an error's text, so its code is folded into it (see shared/aiError). */
async function coded<T>(p: Promise<T>): Promise<T> {
  try {
    return await p
  } catch (e) {
    if (e instanceof CheckError) throw new Error(encodeAiError(e.code, e.message), { cause: e })
    if (e instanceof KeyError) throw new Error(encodeAiError('key', e.message), { cause: e })
    throw e
  }
}

export function checksHandlers(
  checks: ChecksService,
  exportReport: (html: string, name: string, format: ReportFormat) => Promise<string | null>
): ChecksHandlers {
  return {
    checksStatus: async () => checks.status(),
    checksSaveSettings: async (patch) => checks.saveSettings(obj(patch, 'settings')),

    checksSaveKey: async (p, key, sessionOnly) =>
      coded(
        (async () => {
          const prov = provider(p)
          const vault = checks.vaults[prov]
          const k = str(key, 'key', 500)
          if (sessionOnly === true) vault.useForSession(k)
          else vault.save(k)
          return vault.status()
        })()
      ),
    checksClearKey: async (p) => {
      const vault = checks.vaults[provider(p)]
      vault.clear()
      return vault.status()
    },
    checksTestKey: async (p, requestId) =>
      coded(checks.test(provider(p), str(requestId, 'requestId', 80))),

    checksEstimate: async (kind, input, p): Promise<CheckEstimate> =>
      checks.estimate(
        oneOf(kind, 'kind', ['plagiarism', 'detect'] as const satisfies readonly CheckKind[]),
        typeof input === 'number'
          ? int(input, 'words', 0, 1_000_000)
          : str(input, 'text', MAX_CHECK_TEXT),
        p === undefined ? undefined : provider(p)
      ),

    checksRunPlagiarism: async (req): Promise<SavedPlagiarism> =>
      coded(checks.runPlagiarism(requestFrom(req))),
    checksRunDetection: async (req): Promise<SavedDetection> =>
      coded(checks.runDetection(requestFrom(req))),
    checksCancel: async (id) => checks.cancel(str(id, 'requestId', 80)),

    checksSaved: async (articleId) => checks.saved(int(articleId, 'articleId', 0)),
    checksSaveReport: async (req) => {
      const o = obj(req, 'request')
      checks.saveReport({
        articleId: int(o.articleId, 'articleId', 0),
        projectId: int(o.projectId ?? 0, 'projectId', 0),
        text: str(o.text, 'text', MAX_CHECK_TEXT),
        reportJson: str(o.reportJson, 'report', 2_000_000)
      })
    },
    checksLocalUniqueness: async (projectId, text, excludeArticleId) =>
      checks.localUniqueness(
        int(projectId, 'projectId', 0),
        str(text, 'text', MAX_CHECK_TEXT),
        int(excludeArticleId ?? 0, 'excludeArticleId', 0)
      ),

    reportExport: async (html, name, format) =>
      exportReport(
        str(html, 'html', 5_000_000),
        str(name, 'name', 200),
        oneOf(format, 'format', ['html', 'pdf'] as const)
      )
  }
}

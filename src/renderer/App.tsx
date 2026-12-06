import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement
} from 'react'
import {
  addAlternatives,
  analyze,
  currentOptions,
  stripSpins,
  findPhraseRanges,
  fromSpinTags,
  replaceAllSpin,
  toggleAlternative,
  unspinAt,
  validate
} from '../core/spintax'
import { keywordForms } from '../core/seo/keywords'
import { articleSchema, extractFaq, faqSchema, toJsonLdScript } from '../core/seo/schema'
import { EMPTY_META, type KeywordInput, type PageMeta, type TextRange } from '../core/seo/types'
import { plainWithMap, toSourceRange } from '../core/spintax/plain'
import { parseStructure } from '../core/text/markdown'
import type { SynonymGroup } from '../core/thesaurus/types'
import type { Token } from '../core/tokens/types'
import { estimateCost, estimateTokens } from '../core/ai/estimate'
import { locateExcerpt } from '../core/ai/locate'
import { formatUsd } from '../core/ai/models'
import { sentenceRanges } from '../core/text/readability'
import { readIpcError } from '../shared/aiError'
import type {
  AiStatus,
  AppCommand,
  AppSettings,
  ArticleSummary,
  ChecksStatus,
  Keyword,
  Project,
  ReviewResult
} from '../shared/api'
import { GeoPanel, SeoPanel } from './components/ChecksPanels'
import { KeywordsPanel, type CheckMode } from './components/KeywordsPanel'
import { AiReviewPanel, type ReviewFindingView } from './components/AiReviewPanel'
import { LibraryPanel } from './components/LibraryPanel'
import { Floating, SpellMenu, type SpellMenuState } from './components/Popups'
import { StatusBar } from './components/StatusBar'
import { Synonyms, type AiSynonymState, type SynonymActions } from './components/SynonymsPanel'
import { Toolbar } from './components/Toolbar'
import { CombineDialog } from './dialogs/CombineDialog'
import { ExportDialog } from './dialogs/ExportDialog'
import { AboutDialog } from './dialogs/AboutDialog'
import { SettingsDialog } from './dialogs/SettingsDialog'
import { ShortcutsDialog } from './dialogs/ShortcutsDialog'
import { IS_MAC } from './lib/shortcuts'
import { KeywordsDialog } from './dialogs/KeywordsDialog'
import { MassRewriteDialog } from './dialogs/MassRewriteDialog'
import { PairListDialog, type PairListApi } from './dialogs/PairListDialog'
import { RewriteDialog } from './dialogs/RewriteDialog'
import { AiEditDialog } from './dialogs/AiEditDialog'
import { AiSettingsDialog } from './dialogs/AiSettingsDialog'
import { AiSpinDialog } from './dialogs/AiSpinDialog'
import { ArticleWizard, type WizardResult } from './dialogs/ArticleWizard'
import { FormatDialog, type FormatResult } from './dialogs/FormatDialog'
import { FORMATS, type ArticleFormat } from '../core/formats'
import { BulkDialog } from './dialogs/BulkDialog'
import { ChecksSettingsDialog } from './dialogs/ChecksSettingsDialog'
import { QualityPanel } from './components/QualityPanel'
import { AiPhrasePanel } from './components/AiPhrasePanel'
import { ResearchDialog } from './dialogs/ResearchDialog'
import { SchemaDialog } from './dialogs/SchemaDialog'
import { TemplateDialog } from './dialogs/TemplateDialog'
import { ImageDialog } from './dialogs/ImageDialog'
import { imageContext, type ImageContext } from '../core/images/context'
import { insertBlock } from '../core/images/markdown'
import { Editor } from './editor/Editor'
import type { EditorCallbacks, EditorController } from './editor/spinEditor'
import { useChecks, type SideTab } from './lib/useChecks'
import { useJob } from './lib/useJob'
import {
  computeTarget,
  debounce,
  titleFromName,
  wordAt,
  wordsWithRanges,
  type Selection
} from './lib/text'

type ModalName =
  | 'rewrite'
  | 'export'
  | 'mass'
  | 'combine'
  | 'template'
  | 'tokens'
  | 'synonyms'
  | 'keywords'
  | 'aiSettings'
  | 'checksSettings'
  | 'aiEdit'
  | 'aiSpin'
  | 'wizard'
  | 'research'
  | 'bulk'
  | 'settings'
  | 'about'
  | 'shortcuts'
  | 'formats'
  | 'images'

const WELCOME = `Welcome to MagicWords.

Open an article (Ctrl+O), paste one, or type here. Select a word to see its synonyms on the right and click the ones you like: the word becomes a spin such as {big|large|huge}.

Turn on Fast spin to highlight every word that has alternatives. Press Tab to jump to the next one and F1 to open the spin window.

When you are happy, press Rewrite to preview a version, or Mass rewrite to save hundreds of different articles.`

const SELFTEST_ARTICLE = `The quick brown fox will take care of the big dog. The big dog likes to recieve visitors.

Every morning the quick fox helps the old farmer, and the farmer is happy to see the fox.`

const QUALITY_ARTICLE = `# Earl Grey Tea Notes

I brewed three pots of Earl Grey on Tuesday and the second one was the best by far. Fresh bergamot oil gives Earl Grey its famous citrus scent and a floral lift. Moreover, we must delve into the rich tapestry of tea culture across the world. I tested four brands in 2024 and two of them tasted flat after a minute. The kettle at my sister's house runs hot, so I let the water rest for a short while before pouring it over the leaves.`

const SEO_ARTICLE = `# How to Brew Herbal Tea at Home: A Simple Guide

Herbal tea is a caffeine-free drink made by steeping dried herbs, flowers or fruit in hot water. This guide shows you how to {brew|prepare} herbal tea at home in five minutes.

### Pick your herbs

About 40% of people who drink herbal tea choose chamomile. Fresh herbs taste brighter, while dried herbs keep for months.

- Chamomile for calm evenings
- Peppermint for digestion
- Ginger for warmth

![](tea.jpg)

## What is the best water temperature?

Use water just below boiling, around 95 degrees Celsius, and steep for five minutes.

## FAQ

### Is herbal tea safe every day?

Yes, for most people, but ask a doctor if you are pregnant.

### Does herbal tea contain caffeine?

No, true herbal infusions are caffeine-free.

### How long should I steep it?

Between four and six minutes works for most blends.`

/** the article the tutorial video follows (MW_VIDEO_SHOTS) */
const VIDEO_ARTICLE = `# Coffee Grinder Guide: Fast, Quiet and Easy to Clean

Our coffee grinder is fast, quiet and easy to clean. It turns whole beans into an even grind for two cups in about ten seconds, and the burrs lift out for a quick rinse.

## Why a fresh grind matters

Ground coffee loses its aroma within minutes. Grinding just before you brew keeps the flavour bright and the crema thick.

## How to clean the grinder

1. Unplug the grinder and empty the hopper.
2. Lift out the top burr and brush away the old grounds.
3. Rinse the burr, let it dry, and click it back in place.

## Which grind size should you choose?

Use a fine grind for espresso, a medium grind for filter coffee and a coarse grind for a French press.`

/** the same article after spinning, for the screens that show versions */
const VIDEO_SPUN = `# Coffee Grinder Guide: Fast, Quiet and Easy to Clean

Our coffee grinder is {fast|quick|speedy}, {quiet|silent|hushed} and {easy|simple} to clean. It {turns|transforms} whole beans into {an even|a uniform|a consistent} grind for two cups in about ten seconds, and the burrs lift out for a {quick|fast|speedy} rinse.

## Why a fresh grind matters

Ground coffee {loses|sheds} its aroma within minutes. Grinding just before you brew keeps the {flavour|taste} {bright|lively} and the crema thick.

## How to clean the grinder

1. Unplug the grinder and empty the hopper.
2. Lift out the top burr and {brush away|sweep off} the old grounds.
3. Rinse the burr, let it dry, and click it back in place.

## Which grind size should you choose?

Use a fine grind for espresso, a medium grind for filter coffee and a coarse grind for a French press.`

/** two versions the spun paragraph can produce, and the words that changed in each */
const VIDEO_VERSIONS: Record<string, { text: string; words: string[] }> = {
  v1: {
    text: 'Our coffee grinder is quick, silent and simple to clean. It transforms whole beans into a uniform grind for two cups in about ten seconds, and the burrs lift out for a speedy rinse.',
    words: ['quick', 'silent', 'simple', 'transforms', 'a uniform', 'speedy']
  },
  v2: {
    text: 'Our coffee grinder is speedy, hushed and easy to clean. It turns whole beans into a consistent grind for two cups in about ten seconds, and the burrs lift out for a fast rinse.',
    words: ['speedy', 'hushed', 'easy', 'turns', 'a consistent', 'fast']
  }
}

const tokenApi: PairListApi = {
  search: (q, l, o) => window.mw.searchTokens(q, l, o),
  save: (k, v) => window.mw.saveToken(k, v),
  remove: (k) => window.mw.deleteToken(k),
  clear: () => window.mw.clearTokens(),
  importFile: () => window.mw.importTokensDialog(),
  exportFile: () => window.mw.exportTokensDialog()
}
const synonymApi: PairListApi = {
  search: (q, l, o) => window.mw.searchCustomSynonyms(q, l, o),
  save: (k, v) => window.mw.saveCustomSynonyms(k, v),
  remove: (k) => window.mw.deleteCustomSynonyms(k),
  clear: () => window.mw.clearCustomSynonyms(),
  importFile: () => window.mw.importCustomSynonymsDialog(),
  exportFile: () => window.mw.exportCustomSynonymsDialog()
}

const errText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

export function App(): ReactElement {
  const ctrl = useRef<EditorController | null>(null)
  const loading = useRef(false)

  const [text, setText] = useState('')
  const [sel, setSel] = useState<Selection>({ from: 0, to: 0, text: '' })
  const [fileName, setFileName] = useState('Untitled')
  const [dirty, setDirty] = useState(false)
  const [appSettings, setAppSettings] = useState<AppSettings>({
    theme: 'system',
    editorFontSize: 15,
    exportFormat: 'docx'
  })
  const [aboutTab, setAboutTab] = useState<'about' | 'licences'>('about')

  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState(0)
  const [articles, setArticles] = useState<ArticleSummary[]>([])
  const [articleId, setArticleId] = useState<number | null>(null)
  const [recent, setRecent] = useState<string[]>([])
  const [protectedWords, setProtectedWords] = useState<string[]>([])

  const [fastSpin, setFastSpin] = useState(false)
  const [removeMode, setRemoveMode] = useState(false)
  const [spell, setSpell] = useState(false)
  const [showLibrary, setShowLibrary] = useState(true)
  const [fastCount, setFastCount] = useState<number | null>(null)

  const [modal, setModal] = useState<ModalName | null>(null)
  /** a format picked in the format dialog for the Claude wizard (cleared when the wizard closes) */
  const [wizardFormat, setWizardFormat] = useState<ArticleFormat | null>(null)
  const [popup, setPopup] = useState<{ x: number; y: number } | null>(null)
  const [menu, setMenu] = useState<SpellMenuState | null>(null)
  const [toast, setToast] = useState('')

  // `forWord` says which word the groups belong to, so a stale list is never shown under a new word
  const [syn, setSyn] = useState<{
    groups: SynonymGroup[]
    loading: boolean
    forWord: string | null
  }>({ groups: [], loading: false, forWord: null })
  const [synKey, setSynKey] = useState(0)
  const [token, setToken] = useState<Token | null>(null)

  const [tab, setTab] = useState<SideTab>('synonyms')
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META)
  const [kwRecords, setKwRecords] = useState<Keyword[]>([])
  const [kwHighlight, setKwHighlight] = useState(true)
  const [checkMode, setCheckMode] = useState<CheckMode>('original')
  const [sampleSeed, setSampleSeed] = useState(1)
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)
  const [aiReason, setAiReason] = useState('')
  const [checksStatus, setChecksStatus] = useState<ChecksStatus | null>(null)
  const [checksReason, setChecksReason] = useState('')
  /** what the picture is about, and where it goes (the cursor when the dialog opened) */
  const [imageAt, setImageAt] = useState<{ context: ImageContext; pos: number } | null>(null)
  const [aiScope, setAiScope] = useState<{
    from: number
    to: number
    text: string
    whole: boolean
  } | null>(null)
  const [aiSyn, setAiSyn] = useState<{
    word: string
    loading: boolean
    synonyms: string[]
    error: string | null
  }>({
    word: '',
    loading: false,
    synonyms: [],
    error: null
  })
  const [schema, setSchema] = useState<{
    title: string
    script: string
    fileName: string
    note?: string
  } | null>(null)

  // latest values for async code that outlives a render
  const live = useRef({ fastSpin, spell, projectId })
  live.current = { fastSpin, spell, projectId }
  const misspelled = useRef(new Set<string>())

  const flash = useCallback((m: string) => {
    setToast(m)
    window.clearTimeout((flash as unknown as { t?: number }).t)
    ;(flash as unknown as { t?: number }).t = window.setTimeout(() => setToast(''), 3500)
  }, [])
  const fail = useCallback((e: unknown) => flash(errText(e)), [flash])

  // ------------------------------------------------------------ derived values

  const deferred = useDeferredValue(text)
  const stats = useMemo(() => analyze(deferred), [deferred])
  const problems = useMemo(() => validate(deferred), [deferred])
  const target = useMemo(() => computeTarget(text, sel), [text, sel])
  const group = useMemo(
    () => (target ? currentOptions(text, target.from, target.to) : null),
    [text, target]
  )
  const title = titleFromName(fileName)

  const keywords: KeywordInput = useMemo(
    () => ({
      main: kwRecords.find((k) => k.kind === 'target')?.keyword ?? '',
      secondary: kwRecords.filter((k) => k.kind === 'secondary').map((k) => k.keyword)
    }),
    [kwRecords]
  )
  const checks = useChecks({ tab, text: deferred, keywords, meta, mode: checkMode, sampleSeed })
  const projectName = projects.find((p) => p.id === projectId)?.name ?? ''

  // ------------------------------------------------- background scans (editor marks)

  const runScans = useCallback(async () => {
    const c = ctrl.current
    if (!c) return
    const t = c.getText()
    try {
      if (live.current.fastSpin) {
        const ranges = await window.mw.scanSpinnable(t, live.current.projectId)
        if (
          c.setSpinnable(
            ranges.map((r) => ({ from: r.start, to: r.end })),
            t
          )
        )
          setFastCount(ranges.length)
      }
      if (live.current.spell) {
        const words = wordsWithRanges(t)
        const bad = new Set(await window.mw.spellCheck([...new Set(words.map((w) => w.word))]))
        misspelled.current = bad
        c.setMisspelled(
          words.filter((w) => bad.has(w.word)).map((w) => ({ from: w.from, to: w.to })),
          t
        )
      }
    } catch (e) {
      fail(e)
    }
  }, [fail])

  const scheduleScan = useMemo(() => debounce(() => void runScans(), 400), [runScans])

  useEffect(() => {
    ctrl.current?.setFastSpin(fastSpin)
    if (fastSpin) void runScans()
    else setFastCount(null)
  }, [fastSpin, runScans])

  useEffect(() => {
    if (spell) void runScans()
    else {
      misspelled.current = new Set()
      const c = ctrl.current
      if (c) c.setMisspelled([], c.getText())
    }
  }, [spell, runScans])

  useEffect(() => ctrl.current?.setRemoveMode(removeMode), [removeMode])

  // ------------------------------------------------------------------- library

  const refreshProjects = useCallback(async (select?: number) => {
    let list = await window.mw.listProjects()
    if (list.length === 0) list = [await window.mw.createProject('My first project')]
    setProjects(list)
    setProjectId(
      (cur) => select ?? (list.some((p) => p.id === cur) ? cur : (list[0] as Project).id)
    )
  }, [])

  const refreshProject = useCallback(async () => {
    if (projectId === 0) return
    const [arts, kws] = await Promise.all([
      window.mw.listArticles(projectId),
      window.mw.listKeywords(projectId)
    ])
    setArticles(arts)
    setProtectedWords(kws.filter((k) => k.kind === 'protected').map((k) => k.keyword))
    setKwRecords(kws.filter((k) => k.projectId === projectId))
  }, [projectId])

  useEffect(() => {
    void refreshProjects().catch(fail)
    void window.mw.recentFiles().then(setRecent)
  }, [refreshProjects, fail])
  useEffect(() => void refreshProject().catch(fail), [refreshProject, fail])
  useEffect(() => {
    if (fastSpin) void runScans()
  }, [protectedWords, projectId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ----------------------------------------------------------------- synonyms

  useEffect(() => {
    const word = target?.word
    if (!word) {
      setSyn({ groups: [], loading: false, forWord: null })
      setToken(null)
      return
    }
    let dead = false
    // a different word: drop the old suggestions at once. Same word (refresh): keep them.
    setSyn((s) =>
      s.forWord === word ? { ...s, loading: true } : { groups: [], loading: true, forWord: word }
    )
    setToken((t) => (t?.phrase.toLowerCase() === word.toLowerCase() ? t : null))
    const t = setTimeout(() => {
      void window.mw
        .lookupSynonyms(word)
        .then((groups) => !dead && setSyn({ groups, loading: false, forWord: word }))
      void window.mw.findToken(word).then((tok) => !dead && setToken(tok))
    }, 120)
    return () => {
      dead = true
      clearTimeout(t)
    }
  }, [target?.word, synKey])

  const edit = useCallback((r: { text: string; selStart: number; selEnd: number }) => {
    ctrl.current?.applyText(r.text, { from: r.selStart, to: r.selEnd })
  }, [])

  const synActions: SynonymActions = {
    toggle: (s) => target && edit(toggleAlternative(text, target.from, target.to, s)),
    addOwn: (alt) => {
      if (!target) return
      edit(addAlternatives(text, target.from, target.to, [alt]))
      void window.mw.addCustomSynonym(target.word, alt).then(() => setSynKey((k) => k + 1))
    },
    replaceAll: () => {
      if (!group) return
      const r = replaceAllSpin(text, group.start, group.end, { protectedPhrases: protectedWords })
      if (r.replaced > 0) ctrl.current?.applyText(r.text, ctrl.current.getSelection())
      flash(
        r.replaced > 0
          ? `Spun ${r.replaced} more occurrence${r.replaced === 1 ? '' : 's'}`
          : 'No other occurrences found'
      )
    },
    useToken: () => {
      if (target && token) edit(addAlternatives(text, target.from, target.to, token.alternatives))
    },
    saveToken: () => {
      if (!group || group.options.length < 2) return
      const [first, ...rest] = group.options as [string, ...string[]]
      void window.mw
        .saveToken(first, rest)
        .then(() => flash(`Saved token “${first}”`))
        .catch(fail)
    },
    unspin: () => {
      if (!group) return
      const r = unspinAt(text, group.start + 1)
      if (r) edit(r)
    }
  }

  // ------------------------------------------------- keywords, checks, schema

  const setMainKeyword = useCallback(
    (k: string) => {
      void window.mw.setMainKeyword(projectId, k).then(refreshProject).catch(fail)
    },
    [projectId, refreshProject, fail]
  )
  const addSecondary = useCallback(
    (k: string) => {
      void window.mw.addKeyword(projectId, 'secondary', k).then(refreshProject).catch(fail)
    },
    [projectId, refreshProject, fail]
  )
  const removeSecondary = useCallback(
    (k: string) => {
      const rec = kwRecords.find(
        (r) => r.kind === 'secondary' && r.keyword.toLowerCase() === k.toLowerCase()
      )
      if (rec) void window.mw.removeKeyword(rec.id).then(refreshProject).catch(fail)
    },
    [kwRecords, refreshProject, fail]
  )

  const changeMeta = useCallback((patch: Partial<PageMeta>) => {
    setMeta((m) => ({ ...m, ...patch }))
    if (!loading.current) setDirty(true)
  }, [])

  /** Show a range of the checked text in the editor (only when the original wording is checked). */
  const jumpTo = useCallback(
    (r: TextRange) => {
      const c = ctrl.current
      if (!c || !checks?.map) return
      const src = toSourceRange(checks.map, r.from, r.to)
      c.setSelection(src.from, src.to)
      c.focus()
    },
    [checks]
  )

  // highlight the keywords in the editor
  useEffect(() => {
    const t = setTimeout(() => {
      const c = ctrl.current
      if (!c) return
      const marks: Array<{ from: number; to: number; main: boolean }> = []
      if (kwHighlight) {
        for (const [i, k] of [keywords.main, ...keywords.secondary].entries()) {
          if (!k.trim()) continue
          for (const r of findPhraseRanges(text, keywordForms(k))) {
            marks.push({ from: r.start, to: r.end, main: i === 0 })
          }
        }
      }
      c.setKeywordMarks(marks)
    }, 250)
    return () => clearTimeout(t)
  }, [text, keywords, kwHighlight])

  const openArticleSchema = useCallback(() => {
    const plain = plainWithMap(text).text
    const structure = parseStructure(plain)
    const headline = structure.title ?? title
    const description = meta.metaDescription
    const missing: string[] = []
    if (!structure.title) missing.push('a "# Title" line')
    if (!meta.author.trim()) missing.push('an author')
    if (!meta.datePublished) missing.push('a published date')
    if (!description.trim()) missing.push('a meta description')
    const words = checks?.words ?? 0
    setSchema({
      title: 'Article schema',
      script: toJsonLdScript(
        articleSchema({
          headline,
          description,
          keywords: [keywords.main, ...keywords.secondary],
          wordCount: words,
          meta
        })
      ),
      fileName: `${title}-article-schema.html`,
      note: missing.length
        ? `Incomplete: add ${missing.join(', ')} (Page details) for a complete markup.`
        : undefined
    })
  }, [text, title, meta, keywords, checks])

  const openFaqSchema = useCallback(() => {
    const pairs = extractFaq(parseStructure(plainWithMap(text).text)).pairs
    const s = faqSchema(pairs)
    if (!s) return flash('No questions with answers found. Add a "## FAQ" section.')
    setSchema({
      title: `FAQ schema (${pairs.length} questions)`,
      script: toJsonLdScript(s),
      fileName: `${title}-faq-schema.html`
    })
  }, [text, title, flash])

  // -------------------------------------------------------------------- files

  const confirmDiscard = useCallback(
    () => !dirty || !text.trim() || confirm('You have unsaved changes. Discard them?'),
    [dirty, text]
  )

  const loadText = useCallback(
    (t: string, name: string, id: number | null = null, m: PageMeta = EMPTY_META) => {
      loading.current = true
      ctrl.current?.setText(t)
      loading.current = false
      setFileName(name)
      setMeta(m)
      setArticleId(id)
      setDirty(false)
      setPopup(null)
      ctrl.current?.focus()
    },
    []
  )

  const openFile = useCallback(async () => {
    if (!confirmDiscard()) return
    try {
      const f = await window.mw.openArticleDialog()
      if (f) {
        loadText(f.text, f.name)
        setRecent(await window.mw.recentFiles())
      }
    } catch (e) {
      fail(e)
    }
  }, [confirmDiscard, loadText, fail])

  const openPath = useCallback(
    async (path: string) => {
      if (!confirmDiscard()) return
      try {
        const f = await window.mw.openArticlePath(path)
        loadText(f.text, f.name)
        setRecent(await window.mw.recentFiles())
      } catch (e) {
        fail(e)
      }
    },
    [confirmDiscard, loadText, fail]
  )

  const pasteText = useCallback(async () => {
    try {
      const t = await navigator.clipboard.readText()
      if (!t.trim()) return flash('The clipboard has no text')
      if (confirmDiscard()) loadText(t.replace(/\r\n?/g, '\n'), 'Pasted text')
    } catch {
      flash('Could not read the clipboard. Click in the editor and press Ctrl+V instead.')
    }
  }, [confirmDiscard, loadText, flash])

  const saveFile = useCallback(async () => {
    try {
      const path = await window.mw.saveTextDialog(`${title}.txt`, ctrl.current?.getText() ?? text)
      if (path) {
        setFileName(path.replace(/^.*[\\/]/, ''))
        setDirty(false)
        flash('Saved')
      }
    } catch (e) {
      fail(e)
    }
  }, [title, text, flash, fail])

  const saveToLibrary = useCallback(async () => {
    try {
      const a = await window.mw.saveArticle({
        id: articleId ?? undefined,
        projectId,
        title: title || 'Untitled article',
        content: ctrl.current?.getText() ?? text,
        meta
      })
      setArticleId(a.id)
      setDirty(false)
      await refreshProject()
      flash(`Saved to ${projectName}`)
    } catch (e) {
      fail(e)
    }
  }, [articleId, projectId, title, text, meta, projectName, refreshProject, flash, fail])

  const applyTokens = useCallback(async () => {
    try {
      const r = await window.mw.applyTokens(ctrl.current?.getText() ?? text, projectId)
      if (r.applied.length === 0) return flash('No saved tokens match this text')
      ctrl.current?.applyText(r.text)
      flash(`Spun ${r.applied.length} phrase${r.applied.length === 1 ? '' : 's'} with saved tokens`)
    } catch (e) {
      fail(e)
    }
  }, [projectId, text, flash, fail])

  // ------------------------------------------------------ editor callbacks / keys

  const callbacks: EditorCallbacks = {
    onDocChange: (t) => {
      setText(t)
      if (!loading.current) setDirty(true)
    },
    onSelectionChange: setSel,
    onF1: () => {
      const co = ctrl.current?.coordsAtSelection()
      if (co) setPopup({ x: co.left, y: co.bottom + 6 })
    },
    onNeedScan: () => {
      if (live.current.fastSpin || live.current.spell) scheduleScan()
    },
    onContextMenu: (pos, x, y) => {
      if (!live.current.spell) return
      const t = ctrl.current?.getText() ?? ''
      const w = wordAt(t, pos)
      if (!w || !misspelled.current.has(w.word)) return
      void window.mw
        .spellSuggest(w.word)
        .then((suggestions) => setMenu({ x, y, word: w.word, from: w.from, to: w.to, suggestions }))
    }
  }

  const onReady = useCallback((c: EditorController) => {
    ctrl.current = c
    loading.current = true
    c.setText(WELCOME)
    loading.current = false
    setDirty(false)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setPopup(null)
        setMenu(null)
        return
      }
      // Ctrl on Windows and Linux, Command on a Mac
      const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
      if (!mod || e.altKey) return
      const k = e.key.toLowerCase()
      const command: AppCommand | null =
        k === 'o' && !e.shiftKey
          ? 'open'
          : k === 's'
            ? e.shiftKey
              ? 'saveLibrary'
              : 'save'
            : k === 'e' && !e.shiftKey
              ? 'export'
              : k === ',' && !e.shiftKey
                ? 'settings'
                : k === '/' || k === '?'
                  ? 'shortcuts'
                  : k === 'r' && !e.shiftKey
                    ? 'rewrite'
                    : k === 'f' && e.shiftKey
                      ? 'fastSpin'
                      : null
      if (!command) return
      e.preventDefault()
      // app shortcuts wait while a window is open, except the list of shortcuts itself
      if (document.querySelector('.modal') && command !== 'shortcuts') return
      lastKeyCommand.current = { command, at: Date.now() }
      commandRef.current(command)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    const f = e.dataTransfer.files[0]
    if (!f) return
    try {
      void openPath(window.mw.pathForFile(f))
    } catch (err) {
      fail(err)
    }
  }

  // ------------------------------------------------------------ self-test hook

  const testHook = useRef<() => Promise<unknown>>(async () => null)
  testHook.current = async () => {
    const steps: Record<string, unknown> = {}
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const until = async <T,>(
      label: string,
      fn: () => T | null | false | undefined,
      ms = 5000
    ): Promise<T> => {
      const t0 = Date.now()
      while (Date.now() - t0 < ms) {
        const v = fn()
        if (v) return v
        await wait(40)
      }
      // a page that was busy for the whole wait gets one more look before giving up
      const last = fn()
      if (last) return last
      const onPage = document.querySelector('.ai-error')?.textContent
      // what was on screen instead, so a failure can be understood from the report alone
      const dialog = document.querySelector('.modal')?.getAttribute('aria-label') ?? 'none'
      const crashed = document.querySelector('.crash, [role="alert"]')?.textContent?.slice(0, 200)
      throw new Error(
        `timed out waiting for: ${label}${onPage ? ` (the page says: ${onPage})` : ''} [open dialog: ${dialog}${crashed ? `; alert: ${crashed}` : ''}]`
      )
    }
    const c = ctrl.current as EditorController
    const endTab = new URLSearchParams(location.search).get('end') ?? 'synonyms'
    const docGroups = (): string[] => c.getText().match(/\{[^{}]*\}/g) ?? []
    try {
      loading.current = true
      c.setText(SELFTEST_ARTICLE)
      loading.current = false
      steps.loaded = c.getText().length

      // fast spin highlights words that have alternatives
      setFastSpin(true)
      await until(
        'fast spin highlights',
        () => document.querySelectorAll('.cm-spinnable').length > 3
      )
      steps.highlighted = [...document.querySelectorAll('.cm-spinnable')]
        .map((e) => e.textContent)
        .slice(0, 8)

      // Tab goes to the next highlighted word, and the synonyms panel follows
      c.setSelection(0, 0)
      steps.tabMoved = c.stepSpinnable(1)
      steps.tabWord = c.view.state.sliceDoc(c.getSelection().from, c.getSelection().to)
      await until('synonym chips', () => document.querySelectorAll('.syn-chip').length > 0)

      // click a synonym: the word becomes a spin group
      c.setSelection(4, 9) // "quick"
      await until(
        'chips for quick',
        () =>
          document.querySelector('.synonyms strong')?.textContent === 'quick' &&
          document.querySelectorAll('.syn-chip').length > 0
      )
      const chips = [...document.querySelectorAll<HTMLElement>('.syn-chip')]
      steps.chipCount = chips.length
      chips[0]?.click()
      await until('group created', () => docGroups().some((g) => g.startsWith('{quick|')))
      chips[1]?.click()
      await until('second alternative', () => docGroups().some((g) => g.split('|').length === 3))
      steps.group = docGroups()[0]
      await until(
        'chip marked as chosen',
        () => document.querySelectorAll('.syn-chip.on').length >= 2
      )

      // Replace all spins the other "quick" too
      const replaceAll = [
        ...document.querySelectorAll<HTMLButtonElement>('.syn-actions button')
      ].find((b) => b.textContent === 'Replace all')
      replaceAll?.click()
      await until(
        'replace all',
        () =>
          docGroups().filter((g) => g.startsWith('{quick|') || g.startsWith('{Quick|')).length === 2
      )
      steps.afterReplaceAll = docGroups().length

      // protected words are respected
      steps.stats = analyze(c.getText()).spinGroups

      // click-to-remove: Ctrl+click removes one option, plain click the whole group
      const firstGroupPos = c.getText().indexOf('{') + 1
      c.removeAt(firstGroupPos, true)
      steps.afterOptionRemoved = docGroups()[0]
      c.removeAt(c.getText().indexOf('{') + 1, false)
      steps.afterUnspin = docGroups().length

      // undo restores it
      steps.undone = c.undo()
      steps.afterUndo = docGroups().length
      steps.afterUndoFirst = docGroups()[0]
      c.undo()
      steps.afterUndo2 = docGroups()[0]
      c.redo()
      c.redo()
      steps.afterRedo = docGroups().length

      // spell check underlines the typo
      setSpell(true)
      await until('misspelling underlined', () =>
        [...document.querySelectorAll('.cm-misspelled')].some((e) => e.textContent === 'recieve')
      )
      steps.misspelled = [...document.querySelectorAll('.cm-misspelled')].map((e) => e.textContent)

      // right-click a misspelled word: suggestions appear and picking one fixes the text
      const typoAt = c.view.coordsAtPos(c.getText().indexOf('recieve') + 2)
      if (!typoAt) throw new Error('no coordinates for the misspelled word')
      document.querySelector('.cm-content')?.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: typoAt.left + 1,
          clientY: (typoAt.top + typoAt.bottom) / 2
        })
      )
      await until('spell menu', () => document.querySelector('.menu .menu-item'))
      const choices = [...document.querySelectorAll<HTMLElement>('.menu button.menu-item')]
      steps.spellMenu = choices.map((b) => b.textContent).slice(0, 4)
      const receive = choices.find((b) => b.textContent === 'receive')
      if (!receive) throw new Error('"receive" was not suggested for "recieve"')
      receive.click()
      await until(
        'typo fixed',
        () => !c.getText().includes('recieve') && c.getText().includes('receive')
      )
      await until(
        'underline gone',
        () =>
          ![...document.querySelectorAll('.cm-misspelled')].some((e) => e.textContent === 'recieve')
      )

      // dialogs open with real content
      setModal('rewrite')
      await until('rewrite preview', () => document.querySelector('.modal .preview'))
      steps.rewrite = document.querySelector('.modal .preview')?.textContent?.slice(0, 60)
      const exportOpened = performance.now()
      setModal('export')
      const tagsBtn = await until('export formats', () =>
        [...document.querySelectorAll<HTMLButtonElement>('.modal .seg button')].find(
          (b) => b.textContent === '[spin] tags'
        )
      )
      steps.exportOpenMs = Math.round(performance.now() - exportOpened)
      tagsBtn.click()
      await until('export text', () =>
        (document.querySelector('.export-text') as HTMLTextAreaElement | null)?.value.includes(
          '[spin]'
        )
      )
      steps.export = (document.querySelector('.export-text') as HTMLTextAreaElement).value.slice(
        0,
        60
      )
      setModal('tokens')
      await until('token dialog', () => document.querySelector('.modal .pager'))
      setModal(null)
      await wait(100)

      // ---- the real key bindings and mouse handlers, not just the controller methods
      const content = document.querySelector('.cm-content') as HTMLElement
      const key = (k: string): void => {
        content.dispatchEvent(
          new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
        )
      }
      const setInput = (el: HTMLInputElement, value: string): void => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const button = (label: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
          b.textContent?.includes(label)
        ) as HTMLButtonElement

      await until(
        'highlights after edits',
        () => document.querySelectorAll('.cm-spinnable').length > 2
      )
      c.setSelection(0, 0)
      c.focus()
      key('Tab')
      const tabbed = c.view.state.sliceDoc(c.getSelection().from, c.getSelection().to)
      steps.realTab = tabbed
      if (!tabbed) throw new Error('Tab key did not select a highlighted word')
      key('Tab')
      steps.realTab2 = c.view.state.sliceDoc(c.getSelection().from, c.getSelection().to)
      key('Tab')
      await until('synonyms for the tabbed word', () => {
        const w = c.view.state.sliceDoc(c.getSelection().from, c.getSelection().to)
        return (
          w &&
          document.querySelector('.synonyms strong')?.textContent === w &&
          document.querySelector('.syn-chip')
        )
      })
      key('F1')
      await until('F1 popup', () => document.querySelector('.spin-popup .syn-chip'))
      steps.popupChips = document.querySelectorAll('.spin-popup .syn-chip').length
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await until('popup closed', () => !document.querySelector('.spin-popup'))

      // remove mode: a real mouse press on a spin removes it
      const before = docGroups().length
      button('Remove spins').click()
      await until('remove mode on', () => c.view.dom.classList.contains('remove-mode'))
      const inside = c.getText().indexOf('{') + 2
      const at0 = c.view.coordsAtPos(inside)
      if (!at0) throw new Error('no coordinates for the spin')
      content.dispatchEvent(
        new MouseEvent('mousedown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: at0.left + 1,
          clientY: (at0.top + at0.bottom) / 2
        })
      )
      await until('spin removed by mouse', () => docGroups().length === before - 1)
      steps.mouseRemoved = `${before} -> ${docGroups().length}`
      button('Remove spins').click()
      await until('remove mode off', () => !c.view.dom.classList.contains('remove-mode'))

      // protected words: protecting "fox" takes it out of fast spin
      await until('fox highlighted', () =>
        [...document.querySelectorAll('.cm-spinnable')].some((e) => e.textContent === 'fox')
      )
      button('Protected').click()
      await until('protected dialog', () =>
        document.querySelector('input[aria-label="Word to protect"]')
      )
      setInput(
        document.querySelector('input[aria-label="Word to protect"]') as HTMLInputElement,
        'fox'
      )
      await wait(50)
      ;(document.querySelector('.modal button.primary') as HTMLButtonElement).click()
      await until('protected word listed', () =>
        [...document.querySelectorAll('.modal .list-row strong')].some(
          (e) => e.textContent === 'fox'
        )
      )
      setModal(null)
      await until(
        'fox no longer highlighted',
        () => ![...document.querySelectorAll('.cm-spinnable')].some((e) => e.textContent === 'fox')
      )
      steps.protectedWorks = true

      // mass rewrite end to end (the test build picks the output folder without a dialog)
      loading.current = true
      c.setText(
        'The {quick|fast|rapid|speedy} brown {fox|animal|creature} {jumps|leaps|hops} over the {lazy|sleepy|tired} dog.'
      )
      loading.current = false
      button('Mass rewrite').click()
      await until('mass dialog', () => document.querySelector('.modal input[type="number"]'))
      button('Choose folder').click()
      await until(
        'folder chosen',
        () => !document.querySelector('.mass-run .path')?.textContent?.includes('No folder')
      )
      setInput(document.querySelector('.modal input[type="number"]') as HTMLInputElement, '5')
      await wait(50)
      ;(document.querySelector('.modal footer button.primary') as HTMLButtonElement).click()
      await until('mass run finished', () => document.querySelector('.mass-run .result'), 15000)
      steps.massResult = document.querySelector('.mass-run .result')?.textContent
      setModal(null)

      // the other dialogs open
      for (const [name, label] of [
        ['template', 'CSV template'],
        ['combine', 'Combine articles']
      ] as const) {
        setModal(name)
        await until(`${name} dialog`, () =>
          [...document.querySelectorAll('.modal h2')].some((h) => h.textContent === label)
        )
        setModal(null)
      }
      await wait(100)

      // ================= Phase 3: keywords, SEO, AI search, uniqueness
      const tabButton = (label: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
          (b) => b.textContent === label
        ) as HTMLButtonElement
      const setArea = (el: HTMLTextAreaElement, value: string): void => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        setter?.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const checkNamed = (label: string): Element | undefined =>
        [...document.querySelectorAll('.check')].find((e) =>
          e.querySelector('.check-label')?.textContent?.startsWith(label)
        )

      loading.current = true
      c.setText(SEO_ARTICLE)
      loading.current = false

      // keywords tab: set the main and a secondary keyword
      tabButton('Keywords').click()
      await until('keywords panel', () =>
        document.querySelector('input[aria-label="Main keyword"]')
      )
      const mainInput = document.querySelector(
        'input[aria-label="Main keyword"]'
      ) as HTMLInputElement
      setInput(mainInput, 'herbal tea')
      mainInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await until(
        'main keyword card',
        () => document.querySelector('.kw-card strong')?.textContent === 'herbal tea'
      )
      await until('keyword highlighted in the editor', () =>
        document.querySelector('.cm-keyword-main')
      )
      setInput(
        document.querySelector('input[aria-label="Add a secondary keyword"]') as HTMLInputElement,
        'chamomile'
      )
      await wait(50)
      ;[...document.querySelectorAll<HTMLButtonElement>('.keywords-panel button')]
        .find((b) => b.textContent === 'Add')
        ?.click()
      await until(
        'secondary keyword card',
        () => document.querySelectorAll('.kw-card').length === 2
      )
      const cards = [...document.querySelectorAll('.kw-card')]
      steps.keywordCards = cards.map(
        (k) =>
          `${k.querySelector('strong')?.textContent}: ${k.querySelector('.pill')?.textContent}, ${k.querySelector('.kw-nums')?.textContent}`
      )
      steps.keptInVersions = document.querySelector('.survival')?.textContent
      if (!document.querySelector('.placement .yes')) throw new Error('placement ticks missing')

      // SEO tab: page details and the checklist
      tabButton('SEO').click()
      await until(
        'seo checklist',
        () => document.querySelectorAll('.check').length > 8 && document.querySelector('.score')
      )
      steps.seoScoreBefore = document.querySelector('.score span')?.textContent
      steps.seoFailures = [...document.querySelectorAll('.check.fail .check-label')].map(
        (e) => e.firstChild?.textContent
      )
      setArea(
        document.querySelector('.page-details textarea') as HTMLTextAreaElement,
        'Learn how to brew herbal tea at home in five minutes. Simple steps, the best herbs and the right water temperature for a perfect cup every time.'
      )
      ;(document.querySelector('.page-details summary') as HTMLElement).click()
      await until(
        'page details open',
        () => (document.querySelector('.page-details') as HTMLDetailsElement | null)?.open === true
      )
      const author = [...document.querySelectorAll('.page-details label')]
        .find((l) => l.textContent?.startsWith('Author'))
        ?.querySelector('input') as HTMLInputElement
      setInput(author, 'Jane Doe')
      const published = [...document.querySelectorAll('.page-details label')]
        .find((l) => l.textContent?.startsWith('Published'))
        ?.querySelector('input') as HTMLInputElement
      setInput(published, '2026-01-02')
      await until('meta description now passes', () =>
        checkNamed('Meta description length')?.classList.contains('pass')
      )
      steps.serp = document.querySelector('.serp-desc')?.textContent?.slice(0, 40)
      steps.seoScoreAfter = document.querySelector('.score span')?.textContent

      // "show" jumps to the heading that skips a level
      const headingItem = checkNamed('Headings are in order')
      if (!headingItem?.classList.contains('fail'))
        throw new Error('expected the skipped heading level to be flagged')
      ;(headingItem.querySelector('button.link') as HTMLButtonElement).click()
      await until('editor jumped to the heading', () =>
        c.view.state
          .sliceDoc(c.getSelection().from, c.getSelection().to)
          .startsWith('### Pick your herbs')
      )
      steps.jumpedTo = c.view.state.sliceDoc(c.getSelection().from, c.getSelection().to)

      // checking a sample version works too, but cannot jump
      const modeSelect = document.querySelector(
        'select[aria-label="What to check"]'
      ) as HTMLSelectElement
      const selectSetter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        'value'
      )?.set
      selectSetter?.call(modeSelect, 'sample')
      modeSelect.dispatchEvent(new Event('change', { bubbles: true }))
      await until('sample mode', () =>
        [...document.querySelectorAll<HTMLButtonElement>('.mode-switch button')].some(
          (b) => b.textContent === 'New sample'
        )
      )
      await until(
        'jump disabled',
        () =>
          (document.querySelector('.check button.link') as HTMLButtonElement | null)?.disabled ===
          true
      )
      selectSetter?.call(modeSelect, 'original')
      modeSelect.dispatchEvent(new Event('change', { bubbles: true }))

      // AI search tab and the two schema dialogs
      tabButton('AI search').click()
      await until(
        'ai search checklist',
        () =>
          document.querySelectorAll('.check').length > 5 && document.querySelector('.disclaimer')
      )
      steps.geoScore = document.querySelector('.score span')?.textContent
      steps.geoItems = [...document.querySelectorAll('.check')].map(
        (e) =>
          `${e.className.replace('check ', '')}:${e.querySelector('.check-label')?.firstChild?.textContent}`
      )
      button('Article schema').click()
      await until('article schema', () =>
        (
          document.querySelector(
            'textarea[aria-label="Schema markup"]'
          ) as HTMLTextAreaElement | null
        )?.value.includes('"@type": "Article"')
      )
      const articleJson = (
        document.querySelector('textarea[aria-label="Schema markup"]') as HTMLTextAreaElement
      ).value
      if (!articleJson.includes('Jane Doe') || !articleJson.includes('2026-01-02'))
        throw new Error('page details missing from the Article schema')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await until(
        'schema closed',
        () => !document.querySelector('textarea[aria-label="Schema markup"]')
      )
      button('FAQ schema').click()
      await until('faq schema', () =>
        (
          document.querySelector(
            'textarea[aria-label="Schema markup"]'
          ) as HTMLTextAreaElement | null
        )?.value.includes('FAQPage')
      )
      const faqJson = (
        document.querySelector('textarea[aria-label="Schema markup"]') as HTMLTextAreaElement
      ).value
      steps.faqQuestions = (faqJson.match(/"@type": "Question"/g) ?? []).length
      if (steps.faqQuestions !== 3)
        throw new Error(`expected 3 FAQ questions, got ${String(steps.faqQuestions)}`)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await until(
        'schema closed again',
        () => !document.querySelector('textarea[aria-label="Schema markup"]')
      )

      // mass rewrite with a minimum difference: the report appears
      tabButton('Synonyms').click()
      loading.current = true
      c.setText(
        'The {quick|fast|rapid|speedy} brown {fox|animal|creature} {jumps|leaps|hops} over the {lazy|sleepy|tired} dog.'
      )
      loading.current = false
      button('Mass rewrite').click()
      await until('mass dialog again', () => document.querySelector('.modal input[type="number"]'))
      button('Choose folder').click()
      await until(
        'folder chosen again',
        () => !document.querySelector('.mass-run .path')?.textContent?.includes('No folder')
      )
      const numbers = document.querySelectorAll<HTMLInputElement>('.modal input[type="number"]')
      setInput(numbers[0] as HTMLInputElement, '3')
      setInput(numbers[1] as HTMLInputElement, '10')
      await wait(50)
      ;(document.querySelector('.modal footer button.primary') as HTMLButtonElement).click()
      await until('mass run with report', () => document.querySelector('.uniq-report'), 15000)
      steps.uniquenessReport = document.querySelector('.uniq-report')?.textContent?.slice(0, 120)
      setModal(null)

      // single rewrite shows how much is new
      setModal('rewrite')
      await until('rewrite uniqueness', () =>
        document.querySelector('.modal')?.textContent?.includes('of the wording is new')
      )
      steps.rewriteUniqueness = document
        .querySelector('.modal .muted:last-of-type')
        ?.textContent?.slice(0, 80)
      setModal(null)
      await wait(100)

      // ================= Phase 4: AI (Claude). The service is a stand-in started by the self-test.
      const modalBtn = (label: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('.modal button')].find(
          (b) => b.textContent?.trim() === label
        ) as HTMLButtonElement
      const modalHas = (text: string): boolean =>
        !!document.querySelector('.modal')?.textContent?.includes(text)
      const closeModal = async (): Promise<void> => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await until('dialog closed', () => !document.querySelector('.modal'))
      }
      const toolbarBtn = (label: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('.toolbar button')].find((b) =>
          b.textContent?.includes(label)
        ) as HTMLButtonElement
      const load = (t: string): void => {
        loading.current = true
        c.setText(t)
        loading.current = false
        setDirty(false)
      }
      const selectText = (needle: string): void => {
        const at = c.getText().indexOf(needle)
        if (at < 0) throw new Error(`"${needle}" is not in the text`)
        c.setSelection(at, at + needle.length)
      }
      tabButton('Synonyms').click()
      // earlier steps protected "fox"; AI edits must start from a clean slate
      for (const k of await window.mw.listKeywords(projectId)) {
        if (k.kind === 'protected') await window.mw.removeKeyword(k.id)
      }
      await wait(200)

      // 1. without a key, an AI button sends you to the settings
      load('The quick fox helps the big dog. The farmer is happy.')
      selectText('The quick fox helps the big dog.')
      toolbarBtn('AI edit').click()
      await until(
        'settings opened for a missing key',
        () =>
          modalHas('AI settings') &&
          modalHas('Add an API key for your chosen AI model to use AI edit')
      )
      steps.noKeyPrompt = true

      // 2. save the key (it is never shown again), then test it
      setInput(
        document.querySelector('input[aria-label="Anthropic API key"]') as HTMLInputElement,
        'sk-ant-selftest-key-4242'
      )
      await wait(50)
      const saveKeyBtn = modalBtn('Save key')
      if (saveKeyBtn.disabled)
        modalBtn('Use for this session only').click() // a machine with no secure storage
      else saveKeyBtn.click()
      await until('key saved', () => modalHas('…4242'))
      steps.keyStatus = document.querySelector('.provider-key p')?.textContent
      if (document.body.textContent?.includes('selftest-key'))
        throw new Error('the API key is visible on the page')
      modalBtn('Test the key').click()
      await until('key tested', () => modalHas('It works'))
      steps.keyTest = [...document.querySelectorAll('.modal p')]
        .find((e) => e.textContent?.includes('It works'))
        ?.textContent?.slice(0, 60)

      // 3. the monthly limit stops a request before it is sent
      const limitInput = document.querySelector(
        'input[aria-label="Monthly limit in dollars"]'
      ) as HTMLInputElement
      setInput(limitInput, '0.00001')
      modalBtn('Save settings').click()
      await until('limit saved', () => modalHas('Settings saved.'))
      await closeModal()
      toolbarBtn('AI edit').click()
      await until('edit dialog', () => modalHas('AI edit') && modalBtn('Rewrite'))
      modalBtn('Rewrite').click()
      await until('blocked by the limit', () =>
        document.querySelector('.ai-error')?.textContent?.includes('monthly AI limit')
      )
      steps.limitBlocked = document.querySelector('.ai-error')?.textContent?.slice(0, 90)
      await closeModal()
      toolbarBtn('AI settings').click()
      await until('settings again', () =>
        document.querySelector('input[aria-label="Monthly limit in dollars"]')
      )
      setInput(
        document.querySelector('input[aria-label="Monthly limit in dollars"]') as HTMLInputElement,
        '0'
      )
      modalBtn('Save settings').click()
      await until('limit removed', () => modalHas('Settings saved.'))
      await closeModal()

      // 4. AI edit: before/after, accept, and undo
      selectText('The quick fox helps the big dog.')
      toolbarBtn('AI edit').click()
      await until('edit dialog', () => modalHas('AI edit') && modalBtn('Rewrite'))
      modalBtn('Rewrite').click()
      await until('before and after', () => document.querySelector('.diff-pair ins'))
      steps.diffAdded = [...document.querySelectorAll('.diff-pair ins')].map((e) => e.textContent)
      modalBtn('Accept').click()
      await until(
        'rewrite applied',
        () => !c.getText().startsWith('The quick fox') && c.getText().includes('swift')
      )
      steps.aiEditDoc = c.getText().slice(0, 50)
      steps.aiEditUndone = c.undo() && c.getText().startsWith('The quick fox helps')

      // ...and the protected-word guard: a rewrite that drops "fox" is refused
      const pid = projectId
      await window.mw.addKeyword(pid, 'protected', 'fox')
      await wait(300)
      selectText('The quick fox helps the big dog.')
      toolbarBtn('AI edit').click()
      await until('edit dialog (protected)', () => modalHas('AI edit') && modalBtn('Rewrite'))
      modalBtn('Rewrite').click()
      await until('guard refused it', () =>
        document.querySelector('.ai-error')?.textContent?.includes('fox')
      )
      steps.protectedGuard = document.querySelector('.ai-error')?.textContent?.slice(0, 100)
      if (!c.getText().startsWith('The quick fox'))
        throw new Error('the text changed although the rewrite was refused')
      await closeModal()
      for (const k of await window.mw.listKeywords(pid))
        if (k.kind === 'protected' && k.keyword === 'fox') await window.mw.removeKeyword(k.id)

      // 5. AI spin of the whole article: review the suggestions, untick one, apply
      load('The quick fox helps the big dog. The farmer is happy to see the fox.')
      c.setSelection(0, 0)
      toolbarBtn('AI spin').click()
      await until('spin dialog', () => modalHas('AI spin') && modalBtn('Suggest spins'))
      modalBtn('Suggest spins').click()
      await until('spin suggestions', () => document.querySelectorAll('.spin-row').length >= 3)
      const rows = document.querySelectorAll('.spin-row').length
      steps.spinSuggestions = [...document.querySelectorAll('.spin-row')].map((r) =>
        r.textContent?.replace(/\s+/g, ' ').trim()
      )
      ;(document.querySelector('.spin-row input') as HTMLInputElement).click() // untick the first
      await until('one less selected', () => modalBtn(`Apply ${rows - 1} spins`))
      modalBtn(`Apply ${rows - 1} spins`).click()
      await until('spins applied', () => docGroups().length === rows - 1)
      steps.aiSpinText = c.getText()
      if (validate(c.getText()).length > 0) throw new Error('AI spin produced invalid spintax')
      if (
        stripSpins(c.getText()) !==
        'The quick fox helps the big dog. The farmer is happy to see the fox.'
      )
        throw new Error('AI spin changed the original wording')

      // 6. synonyms that fit the sentence
      load('The quick fox ran.')
      selectText('quick')
      await until(
        'synonyms panel for quick',
        () => document.querySelector('.synonyms strong')?.textContent === 'quick'
      )
      ;(document.querySelector('.ai-syn button') as HTMLButtonElement).click()
      await until('claude synonyms', () =>
        [...document.querySelectorAll('.ai-syn .syn-chip')].some((e) => e.textContent === 'swift')
      )
      ;(
        [...document.querySelectorAll<HTMLElement>('.ai-syn .syn-chip')].find(
          (e) => e.textContent === 'swift'
        ) as HTMLElement
      ).click()
      await until('claude synonym applied', () => c.getText().includes('{quick|swift}'))
      steps.aiSynonym = c.getText()

      // 7. the article wizard, start to finish
      load('Scratch text.')
      toolbarBtn('New article').click()
      await until('wizard', () => modalHas('Brief') && document.querySelector('.modal input'))
      setInput(document.querySelector('.modal input') as HTMLInputElement, 'herbal tea')
      await wait(50)
      steps.wizardEstimate = document.querySelector('.estimate')?.textContent?.slice(0, 80)
      modalBtn('Next').click()
      await until('title step', () => modalBtn('Suggest 5 titles'))
      modalBtn('Suggest 5 titles').click()
      await until(
        'five titles',
        () => document.querySelectorAll('.modal input[type="radio"]').length === 5
      )
      ;(document.querySelectorAll('.modal input[type="radio"]')[1] as HTMLInputElement).click()
      await wait(50)
      const chosenTitle = (document.querySelector('.modal label.field input') as HTMLInputElement)
        .value
      steps.wizardTitle = chosenTitle
      modalBtn('Next').click()
      await until('outline step', () => modalBtn('Propose an outline'))
      modalBtn('Propose an outline').click()
      await until('outline', () => document.querySelectorAll('.outline-card').length === 6)
      setInput(
        document.querySelector('input[aria-label="Heading 1"]') as HTMLInputElement,
        'My Own First Heading'
      )
      await wait(50)
      modalBtn('Next').click()
      await until('write step', () => modalBtn('Write the article'))
      modalBtn('Write the article').click()
      await until(
        'article written',
        () => document.querySelector('textarea[aria-label="The finished article"]'),
        30000
      )
      const article = (
        document.querySelector('textarea[aria-label="The finished article"]') as HTMLTextAreaElement
      ).value
      steps.wizardWords = article.split(/\s+/).filter(Boolean).length
      if (!article.startsWith(`# ${chosenTitle}`))
        throw new Error('the article does not start with the chosen title')
      if (!article.includes('## My Own First Heading'))
        throw new Error('the edited outline heading is missing')
      if (!article.includes('## FAQ')) throw new Error('no FAQ section')
      setDirty(false)
      await wait(200) // let the page re-render, or the click still sees unsaved changes and asks
      modalBtn('Open in the editor').click()
      await until('wizard article opened', () => c.getText().startsWith(`# ${chosenTitle}`))
      await until(
        'seo tab shown',
        () =>
          document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === 'SEO' &&
          document.querySelector('.score')
      )
      steps.wizardOpenedScore = document.querySelector('.score span')?.textContent

      // 8. keyword research: add an idea as a secondary keyword
      toolbarBtn('Research').click()
      await until('research dialog', () => modalHas('Keyword research') && modalBtn('Research'))
      modalBtn('Research').click()
      await until('research results', () => document.querySelector('.research-group'))
      const idea = document.querySelector<HTMLButtonElement>(
        '.kw-idea button[aria-label$="as a secondary keyword"]'
      ) as HTMLButtonElement
      const ideaName =
        idea.getAttribute('aria-label')?.replace(/^Add (.*) as a secondary keyword$/, '$1') ?? ''
      idea.click()
      await until('idea added', () =>
        [...document.querySelectorAll('.kw-idea.used')].some((e) =>
          e.textContent?.includes(ideaName)
        )
      )
      await wait(200)
      steps.researchAdded = ideaName
      if (
        !(await window.mw.listKeywords(pid)).some(
          (k) => k.kind === 'secondary' && k.keyword === ideaName
        )
      )
        throw new Error('the idea was not saved as a keyword')
      await closeModal()

      // 8b. My synonyms: generate phrases with AI, untick one, add the rest
      toolbarBtn('My synonyms').click()
      await until(
        'synonyms dialog',
        () => modalHas('My synonyms') && modalBtn('✨ Generate with AI')
      )
      modalBtn('✨ Generate with AI').click()
      await until('phrase panel', () => modalBtn('Generate'))
      setInput(
        document.querySelector('input[aria-label="Topic"]') as HTMLInputElement,
        'home improvement'
      )
      await wait(50)
      modalBtn('Generate').click()
      await until('phrases listed', () => document.querySelectorAll('.ai-phrase-row').length >= 3)
      const phraseRows = [...document.querySelectorAll<HTMLLabelElement>('.ai-phrase-row')]
      const dropped = phraseRows[1]?.querySelector('strong')?.textContent ?? ''
      ;(phraseRows[1]?.querySelector('input') as HTMLInputElement).click()
      const addBtn = await until('add button', () =>
        [...document.querySelectorAll<HTMLButtonElement>('.modal button')].find((b) =>
          /^Add \d+ to My synonyms$/.test(b.textContent ?? '')
        )
      )
      steps.phrasesAddLabel = addBtn.textContent
      addBtn.click()
      await until('phrases added', () => modalHas('Added '))
      const savedPhrases = (await window.mw.searchCustomSynonyms('', 500, 0)).items
      steps.phrasesSaved = savedPhrases.length
      if (!savedPhrases.some((t) => t.phrase === 'in order to'))
        throw new Error('the generated phrases were not saved')
      if (savedPhrases.some((t) => t.phrase === dropped))
        throw new Error('an unticked phrase was saved')
      await closeModal()

      // 9. Claude's review: show it, then apply a rewrite
      tabButton('AI search').click()
      await until('review button', () =>
        [...document.querySelectorAll<HTMLButtonElement>('.ai-review button')].some(
          (b) => b.textContent === 'Review with AI'
        )
      )
      ;(
        [...document.querySelectorAll<HTMLButtonElement>('.ai-review button')].find(
          (b) => b.textContent === 'Review with AI'
        ) as HTMLButtonElement
      ).click()
      await until('review findings', () => document.querySelector('.finding'))
      steps.reviewProblem = document.querySelector('.finding strong')?.textContent
      const applyBtn = [...document.querySelectorAll<HTMLButtonElement>('.finding button')].find(
        (b) => b.textContent === 'Apply rewrite'
      ) as HTMLButtonElement
      if (applyBtn.disabled) throw new Error('the quoted text could not be found in the article')
      applyBtn.click()
      await until('rewrite applied to the article', () => c.getText().includes('In short:'))

      // 10. bulk generator: the list is capped and cleaned, then two articles are written and saved
      const articlesBefore = (await window.mw.listArticles(pid)).length
      toolbarBtn('Bulk').click()
      await until('bulk dialog', () => document.querySelector('textarea[aria-label="Keywords"]'))
      setArea(
        document.querySelector('textarea[aria-label="Keywords"]') as HTMLTextAreaElement,
        Array.from({ length: 60 }, (_, i) => `keyword ${i}`).join('\n')
      )
      await until('cap message', () => modalHas('10 more than the limit of 50'))
      steps.bulkCap = modalHas('50 keywords')
      setArea(
        document.querySelector('textarea[aria-label="Keywords"]') as HTMLTextAreaElement,
        'green tea benefits\nblack tea guide\nGreen Tea Benefits'
      )
      await until('two keywords', () => modalHas('2 keywords') && modalHas('1 duplicate ignored'))
      modalBtn('Write 2 articles').click()
      await until(
        'bulk finished',
        () => document.querySelectorAll('.bulk-table tr.bulk-done').length === 2,
        40000
      )
      steps.bulkRows = [...document.querySelectorAll('.bulk-table tbody tr')].map((r) =>
        r.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80)
      )
      await wait(200)
      const saved = await window.mw.listArticles(pid)
      if (saved.length !== articlesBefore + 2)
        throw new Error(`expected 2 new saved articles, found ${saved.length - articlesBefore}`)
      setDirty(false)
      await wait(200)
      ;(document.querySelector('.bulk-table button.link') as HTMLButtonElement).click()
      await until(
        'bulk article opened',
        () => !document.querySelector('.modal') && c.getText().startsWith('# ')
      )
      steps.bulkOpened = c.getText().split('\n')[0]

      // 11. usage report and the status bar
      toolbarBtn('AI settings').click()
      await until('usage report', () => document.querySelectorAll('.usage-row').length > 3)
      steps.usage = document
        .querySelector('.settings-block:last-child p')
        ?.textContent?.slice(0, 100)
      steps.usageTasks = [
        ...document.querySelectorAll('.usage-cols > div:first-child .usage-row span:first-child')
      ].map((e) => e.textContent)
      await closeModal()
      steps.statusBarAi = document.querySelector('.ai-spend')?.textContent
      if (!steps.statusBarAi) throw new Error('the status bar shows no AI spending')

      // ================= Phase 5: the Quality tab and the paid checks (against a fake service)
      const setSelect = (el: HTMLSelectElement, value: string): void => {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
        setter?.call(el, value)
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }
      const section = (label: string): HTMLElement =>
        document.querySelector(`section[aria-label="${label}"]`) as HTMLElement
      const inSection = (label: string, text: string): HTMLButtonElement =>
        [...section(label).querySelectorAll<HTMLButtonElement>('button')].find(
          (b) => b.textContent?.trim() === text
        ) as HTMLButtonElement
      const panelBtn = (text: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('.quality button')].find((b) =>
          b.textContent?.includes(text)
        ) as HTMLButtonElement
      const bulk0 = await window.mw.bulkState()
      const qid = bulk0.items[0]?.articleId
      if (!qid) throw new Error('no saved bulk article to attach paid checks to')

      // 12. the Quality tab works with no paid service set up
      load(QUALITY_ARTICLE)
      tabButton('Quality').click()
      await until('quality tab', () => document.querySelectorAll('.q-part').length === 7)
      const part = (id: string): Element =>
        document.querySelector(`.q-part[data-part="${id}"]`) as Element
      steps.qualityNoKey = {
        overall: document.querySelector('.q-overall .score span')?.textContent,
        plagiarismPart: part('plagiarism').textContent?.slice(0, 40),
        button: panelBtn('Set up')?.textContent
      }
      if (!part('plagiarism').textContent?.includes('Not checked'))
        throw new Error('plagiarism should read "not checked" before any check')
      if (!panelBtn('Set up Copyscape'))
        throw new Error('the plagiarism check should offer to set up Copyscape')
      await until('local uniqueness', () =>
        /\d/.test(part('uniqueness').querySelector('.q-score')?.textContent ?? '')
      )
      steps.uniquenessPart = part('uniqueness').textContent?.slice(0, 120)

      // 13. keys: a wrong one is refused with a clear message, the right one works
      panelBtn('Set up Copyscape').click()
      await until(
        'paid checks settings',
        () => modalHas('Paid checks settings') && modalHas('Copyscape username')
      )
      steps.settingsReason = document.querySelector('.modal .warn')?.textContent
      setInput(
        document.querySelector('input[aria-label="Copyscape username"]') as HTMLInputElement,
        'fakeuser'
      )
      await wait(50)
      inSection('Copyscape settings', 'Save username and limit').click()
      await until('username saved', () => modalHas('Settings saved'))
      const keyBox = (label: string): HTMLInputElement =>
        document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement
      setInput(keyBox('Copyscape API key'), 'wrong-key-123456')
      await wait(50)
      inSection('Copyscape settings', 'Save key').click()
      await until(
        'wrong key saved',
        () => section('Copyscape settings').textContent?.includes('…3456') === true
      )
      inSection('Copyscape settings', 'Test the key').click()
      await until('wrong key refused', () => section('Copyscape settings').querySelector('.error'))
      steps.wrongKey = section('Copyscape settings').querySelector('.error')?.textContent
      setInput(keyBox('Copyscape API key'), 'copyscape-key-0001')
      await wait(50)
      inSection('Copyscape settings', 'Save key').click()
      await until(
        'right key saved',
        () => section('Copyscape settings').textContent?.includes('…0001') === true
      )
      inSection('Copyscape settings', 'Test the key').click()
      await until('balance shown', () =>
        section('Copyscape settings').querySelector('.ok-text')?.textContent?.includes('$12.50')
      )
      steps.copyscapeTest = section('Copyscape settings').querySelector('.ok-text')?.textContent
      setInput(keyBox('Originality.ai API key'), 'originality-key-0002')
      await wait(50)
      inSection('Originality.ai settings', 'Save key').click()
      await until(
        'originality key saved',
        () => section('Originality.ai settings').textContent?.includes('…0002') === true
      )
      inSection('Originality.ai settings', 'Test the key').click()
      await until('originality balance', () =>
        section('Originality.ai settings').querySelector('.ok-text')?.textContent?.includes('8,646')
      )
      setInput(keyBox('GPTZero API key'), 'gptzero-key-000003')
      await wait(50)
      inSection('GPTZero settings', 'Save key').click()
      await until(
        'gptzero key saved',
        () => section('GPTZero settings').textContent?.includes('…0003') === true
      )
      inSection('GPTZero settings', 'Test the key').click()
      await until('gptzero credits', () =>
        section('GPTZero settings').querySelector('.ok-text')?.textContent?.includes('4,200')
      )
      steps.keysSaved = true
      // the key is never shown again, only its last four characters
      if (document.querySelector('.modal')?.textContent?.includes('copyscape-key-0001'))
        throw new Error('a saved key is visible on the page')
      await closeModal()

      // 14. web plagiarism: the estimate comes first, then the check
      await until('plagiarism estimate', () =>
        document.querySelector('.quality .estimate')?.textContent?.includes('Copyscape')
      )
      steps.plagiarismEstimate = document.querySelector('.quality .estimate')?.textContent
      panelBtn('Check for plagiarism').click()
      await until('plagiarism result', () => document.querySelector('.plag-match'))
      steps.plagiarismMatch = document.querySelector('.plag-match')?.textContent?.slice(0, 80)
      const marks = [...document.querySelectorAll('mark.web-match')].map((m) => m.textContent)
      steps.plagiarismMarks = marks
      if (!marks.some((m) => m?.includes('bergamot')))
        throw new Error('the copied sentence is not highlighted')
      steps.plagiarismPart = part('plagiarism').querySelector('.q-score')?.textContent
      if (!/^\d+$/.test(steps.plagiarismPart as string))
        throw new Error('the plagiarism check did not count towards the report')

      // 15. AI detection with Originality.ai: flagged sentences, tips, the warning
      steps.detectWarning = document.querySelector('.q-card .notice')?.textContent?.slice(0, 40)
      panelBtn('Check for AI writing').click()
      await until('detection result', () => document.querySelector('.det-sentence'))
      const flagged = [...document.querySelectorAll('.det-sentence')].map(
        (e) => e.textContent ?? ''
      )
      steps.flaggedSentences = flagged.map((t) => t.slice(0, 40))
      if (!flagged.some((t) => t.includes('Moreover')))
        throw new Error('the AI-sounding sentence is not flagged')
      if (flagged.some((t) => t.includes('Tuesday')))
        throw new Error('a human sentence was flagged')
      steps.tips = document.querySelector('.det-sentence details li')?.textContent
      if (!document.querySelector('.det-sentence summary'))
        throw new Error('no improvement tips offered')
      steps.detectionPartGuide = part('detection').textContent?.includes('guide only')
      if (!steps.detectionPartGuide) throw new Error('AI detection is not labelled as a guide')
      steps.overallWithAll = document.querySelector('.q-overall .score span')?.textContent

      // 16. switch the AI-detection service to GPTZero and run again
      toolbarBtn('Paid checks').click()
      await until('settings again', () => modalHas('Which service to use'))
      const selects = document.querySelectorAll<HTMLSelectElement>(
        '.modal section:first-of-type select'
      )
      setSelect(selects[1] as HTMLSelectElement, 'gptzero')
      await wait(50)
      modalBtn('Save settings').click()
      await until('provider saved', () => modalHas('Settings saved'))
      steps.spendRows = [...document.querySelectorAll('.modal .usage-row')].map((r) =>
        r.textContent?.replace(/\s+/g, ' ').trim()
      )
      await closeModal()
      await until('gptzero estimate', () =>
        [...document.querySelectorAll('.quality .estimate')].some((e) =>
          e.textContent?.includes('GPTZero')
        )
      )
      // both cards now have a result, so each button reads "Check again": the last one is detection
      const againBtns = [...document.querySelectorAll<HTMLButtonElement>('.quality button')].filter(
        (b) => b.textContent?.includes('Check again')
      )
      againBtns[againBtns.length - 1]?.click()
      await until('gptzero result', () =>
        document
          .querySelector('.q-result[data-result="detection"]')
          ?.textContent?.includes('GPTZero')
      )
      steps.gptzeroHeadline = document
        .querySelector('.q-result[data-result="detection"] p')
        ?.textContent?.slice(0, 90)

      // 17. results are kept with the article
      const kept = await window.mw.checksSaved(qid)
      if (!kept.plagiarism || !kept.detection)
        throw new Error('paid results were not saved with the article')
      steps.savedWithArticle = [kept.plagiarism.result.provider, kept.detection.result.provider]

      // 18. export the report as a web page and as a PDF
      panelBtn('Save report (web page)').click()
      await until('html saved', () =>
        document.querySelector('.toast')?.textContent?.includes('.html')
      )
      steps.htmlSaved = document.querySelector('.toast')?.textContent?.slice(-40)
      await wait(300)
      panelBtn('Save report (PDF)').click()
      await until(
        'pdf saved',
        () => document.querySelector('.toast')?.textContent?.includes('.pdf'),
        15000
      )

      // 19. text that changed since the check is marked as older
      load(
        QUALITY_ARTICLE + ' I added one more sentence about the weather after the check was made.'
      )
      await until(
        'older text tag',
        () => [...document.querySelectorAll('.q-part .tag.warn')].length >= 2
      )
      steps.staleTags = document.querySelectorAll('.q-part .tag.warn').length
      load(QUALITY_ARTICLE)

      // 20. problems are explained, with a way to fix them
      load(QUALITY_ARTICLE + ' TRIGGER_OUT_OF_CREDITS')
      await wait(300)
      panelBtn('Check again').click()
      await until('credits error', () => document.querySelector('.quality .ai-error'))
      steps.creditsError = document.querySelector('.quality .ai-error')?.textContent
      if (!document.querySelector('.quality .ai-error button'))
        throw new Error('no way to open the settings from the error')
      load('This text is far too short to be checked for anything useful at all.')
      await wait(300)
      panelBtn('Check again').click()
      await until('short text error', () =>
        document.querySelector('.quality .ai-error')?.textContent?.includes('only')
      )
      steps.shortError = document.querySelector('.quality .ai-error')?.textContent
      load(QUALITY_ARTICLE)
      await wait(300)

      // 21. bulk: paid checks are off until chosen, with their cost shown first
      toolbarBtn('Bulk').click()
      await until(
        'bulk dialog',
        () => modalBtn('New run') || modalHas('Paid checks on every article')
      )
      if (modalBtn('New run')) modalBtn('New run').click() // the dialog reopens on the last run
      await until('bulk setup', () => modalHas('Paid checks on every article'))
      const paidBox = (label: string): HTMLInputElement =>
        document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement
      if (paidBox('Web plagiarism on every article').checked)
        throw new Error('paid checks must be off by default')
      setArea(
        document.querySelector('textarea[aria-label="Keywords"]') as HTMLTextAreaElement,
        'oolong tea guide'
      )
      paidBox('Web plagiarism on every article').click()
      await until('paid estimate', () =>
        document.querySelector('.paid-opt')?.textContent?.includes('about $')
      )
      steps.bulkPaidEstimate = document.querySelector('.paid-opt label')?.textContent
      modalBtn('Write 1 article').click()
      await until(
        'paid bulk done',
        () => document.querySelectorAll('.bulk-table tr.bulk-done').length === 1,
        40000
      )
      steps.bulkPaidHeader = [...document.querySelectorAll('.bulk-table th')].map(
        (h) => h.textContent
      )
      steps.bulkPaidRow = document
        .querySelector('.bulk-table tbody tr')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90)
      const bulk1 = await window.mw.bulkState()
      const paidArticle = bulk1.items[0]?.articleId
      if (!bulk1.paid.plagiarism || bulk1.paid.detect)
        throw new Error('the run should have used only the plagiarism check')
      if (typeof bulk1.items[0]?.webMatch !== 'number')
        throw new Error('the bulk article has no plagiarism figure')
      if (!paidArticle || !(await window.mw.checksSaved(paidArticle)).plagiarism)
        throw new Error('the bulk plagiarism result was not saved with its article')
      steps.bulkPaidSaved = true
      await closeModal()

      // 22. what was spent, as the services reported it
      toolbarBtn('Paid checks').click()
      await until('spend rows', () => document.querySelectorAll('.modal .usage-row').length >= 2)
      steps.spendFinal = [...document.querySelectorAll('.modal .usage-row')].map((r) =>
        r.textContent?.replace(/\s+/g, ' ').trim()
      )
      await closeModal()

      // ================= Phase 6: export, settings, shortcuts, licence, updates, error log
      const segBtn = (label: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('.modal .seg button')].find(
          (b) => b.textContent?.trim() === label
        ) as HTMLButtonElement
      const press = (key: string, shift = false): void => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            shiftKey: shift,
            ctrlKey: !IS_MAC,
            metaKey: IS_MAC,
            bubbles: true,
            cancelable: true
          })
        )
      }

      // 22b. pictures: a photo from each site and one made by AI, each in its own paragraph
      // below the cursor (the services are stand-ins started by the self-test)
      load(SEO_ARTICLE)
      await wait(200)
      const intro = SEO_ARTICLE.indexOf('in five minutes.') + 5
      const pictureFrom = async (site: 'Unsplash' | 'Pexels', key: string): Promise<string> => {
        c.setSelection(intro, intro)
        toolbarBtn('Image').click()
        await until('image dialog', () => modalHas('Insert image') && segBtn(site))
        segBtn(site).click()
        const keyBox = await until(`${site} key box`, () =>
          document.querySelector<HTMLInputElement>(`input[aria-label="${site} key"]`)
        )
        setInput(keyBox, key)
        await wait(50)
        const saveKey = modalBtn('Save key')
        if (saveKey.disabled) modalBtn('Use for this session only').click()
        else saveKey.click()
        await until(`${site} key saved`, () => modalHas('…' + key.slice(-4)))
        if (document.body.textContent?.includes(key)) throw new Error(`the ${site} key is visible`)
        const query = (
          document.querySelector('input[aria-label="Search photos"]') as HTMLInputElement
        ).value
        modalBtn('Search').click()
        const first = await until(`${site} photos`, () =>
          document.querySelector<HTMLButtonElement>('.photo-grid .photo')
        )
        first.click()
        await until('photo chosen', () => !modalBtn('Insert photo').disabled)
        modalBtn('Insert photo').click()
        await until('photo inserted', () => !document.querySelector('.modal'))
        return query
      }
      const imageQueries = [
        await pictureFrom('Unsplash', 'unsplash-selftest-key-7001'),
        await pictureFrom('Pexels', 'pexels-selftest-key-7002')
      ]
      // an AI picture: the writing AI describes one for the paragraph, OpenAI makes it
      try {
        await window.mw.aiSaveKey('openai', 'sk-selftest-openai-7003', false)
      } catch {
        await window.mw.aiSaveKey('openai', 'sk-selftest-openai-7003', true)
      }
      c.setSelection(intro, intro)
      toolbarBtn('Image').click()
      await until('image dialog', () => segBtn('AI picture'))
      segBtn('AI picture').click()
      await until('AI picture tab', () => modalBtn('Suggest from the text'))
      modalBtn('Suggest from the text').click()
      const described = await until(
        'picture described',
        () =>
          (
            document.querySelector(
              'textarea[aria-label="Picture description"]'
            ) as HTMLTextAreaElement
          )?.value
      )
      const costShown = await until(
        'picture cost',
        () => document.querySelector('.modal .estimate')?.textContent
      )
      modalBtn('Make picture').click()
      await until('picture made', () => document.querySelector('.modal img.made'), 15000)
      modalBtn('Insert picture').click()
      await until('picture inserted', () => !document.querySelector('.modal'))
      const withPictures = c.getText()
      steps.images = {
        queries: imageQueries,
        described: described.slice(0, 40),
        costShown,
        unsplash: withPictures.includes('on [Unsplash](https://unsplash.com/?utm_source='),
        pexels: withPictures.includes('on [Pexels](https://www.pexels.com/)'),
        ai: /!\[Chamomile tea brewing in a glass teapot\]\(file:\/\/\/[^)]+\.png\)/.test(
          withPictures
        ),
        // all three sit right after the paragraph, newest first
        order: [
          withPictures.indexOf('![Chamomile tea'),
          withPictures.indexOf('on [Pexels]'),
          withPictures.indexOf('on [Unsplash]')
        ].every((n, i, a) => n > intro && (i === 0 || n > (a[i - 1] as number)))
      }
      if (!Object.values(steps.images as Record<string, unknown>).every(Boolean))
        throw new Error(`pictures were not inserted as expected: ${JSON.stringify(steps.images)}`)

      // 23. export in every format (the files are checked by the main process afterwards)
      press('e')
      await until('export dialog', () => segBtn('Word'))
      // the dialog opens on the format used last ([spin] tags, from the Phase 2 steps)
      if (!segBtn('[spin] tags').classList.contains('on'))
        throw new Error('the export dialog did not remember the last format')
      segBtn('Word').click()
      await wait(50)
      if (!document.querySelector('.export-content'))
        throw new Error('a spun article should offer a choice of what to export')
      const exported: string[] = []
      for (const [label, ext] of [
        ['Word', '.docx'],
        ['Web page', '.html'],
        ['Markdown', '.md'],
        ['Plain text', '.txt'],
        ['[spin] tags', '-spin-tags.txt']
      ] as const) {
        segBtn(label).click()
        await wait(80)
        if (label === 'Word' && !document.querySelector('.doc-preview h1'))
          throw new Error('the Word preview shows no title')
        modalBtn('Save…').click()
        const saved = await until(`export ${label}`, () => {
          const t = document.querySelector('.modal footer .flash')?.textContent ?? ''
          return t.startsWith('Saved') && t.endsWith(ext) ? t : null
        })
        exported.push(saved.replace('Saved ', ''))
        await wait(50)
      }
      steps.exported = exported
      await closeModal()

      // 24. settings: theme and editor text size apply at once and are kept
      toolbarBtn('Settings').click()
      await until('settings', () => modalHas('Appearance'))
      const themeSel = document.querySelector('select[aria-label="Theme"]') as HTMLSelectElement
      const isDark = (): boolean => matchMedia('(prefers-color-scheme: dark)').matches
      setSelect(themeSel, 'light')
      await until('light theme', () => !isDark())
      setSelect(themeSel, 'dark')
      await until('dark theme', () => isDark())
      setSelect(
        document.querySelector('select[aria-label="Editor text size"]') as HTMLSelectElement,
        '18'
      )
      await until(
        'bigger editor text',
        () => getComputedStyle(document.querySelector('.cm-content') as Element).fontSize === '18px'
      )
      const keptSettings = await window.mw.appSettings()
      if (keptSettings.theme !== 'dark' || keptSettings.editorFontSize !== 18)
        throw new Error(`settings were not saved: ${JSON.stringify(keptSettings)}`)
      steps.licenceText = document.querySelector(
        '.modal .settings-block:nth-of-type(2) p'
      )?.textContent
      steps.updateText = document.querySelector(
        '.modal .settings-block:nth-of-type(3) p'
      )?.textContent
      await window.mw.saveAppSettings({ theme: 'system', editorFontSize: 15 })
      await closeModal()
      setAppSettings(await window.mw.appSettings())
      steps.settings = 'theme and text size applied and saved'

      // 25. the slots that stay off until MagicWords is sold
      const lic = await window.mw.licenceStatus()
      const upd = await window.mw.updateStatus()
      if (lic.required || lic.state !== 'not-required') throw new Error('licensing should be off')
      if (upd.state !== 'off') throw new Error('updates should be off')
      steps.licence = lic.state
      steps.updates = upd.state

      // 26. keyboard: Ctrl+/ lists the shortcuts; other shortcuts wait while a window is open
      press('/')
      await until('shortcuts', () => modalHas('Keyboard shortcuts') && modalHas('Ctrl+Shift+S'))
      press('e')
      await wait(150)
      if (document.querySelector('.modal .seg'))
        throw new Error('Ctrl+E opened Export over another window')
      await closeModal()
      steps.title = document.title

      // 27. errors in the window reach the log, with anything like a key blanked out
      await window.mw.logError('selftest probe', 'key=sk-ant-api03-SELFTESTSECRET')

      // 28. a new article from a format: fill the fields, open it, its checks show on the SEO tab
      load(SEO_ARTICLE)
      toolbarBtn('Formats').click()
      await until('formats', () => modalHas('New article from a format'))
      button('Local service page').click()
      const field = (example: string): HTMLInputElement | null =>
        document.querySelector(`.format-detail input[placeholder="e.g. ${example}"]`)
      await until('local fields', () => field('Leeds'))
      setInput(field('coffee machine repair') as HTMLInputElement, 'boiler repair')
      setInput(field('Leeds') as HTMLInputElement, 'Leeds')
      await until('filled preview', () =>
        (document.querySelector('.format-preview') as HTMLTextAreaElement | null)?.value.includes(
          'boiler repair in Leeds'
        )
      )
      button('Open in the editor').click()
      await until(
        'format article',
        () => !document.querySelector('.modal') && c.getText().includes('boiler repair in Leeds')
      )
      if (c.getText().includes('[city]')) throw new Error('[city] was not filled in')
      const fmtSel = document.querySelector(
        'select[aria-label="Article format"]'
      ) as HTMLSelectElement | null
      if (fmtSel?.value !== 'local') throw new Error(`page format is ${fmtSel?.value}`)
      tabButton('SEO').click()
      steps.formatChecks = await until('format checks', () => {
        const l = [...document.querySelectorAll('.check-label')]
          .map((e) => e.firstChild?.textContent ?? '')
          .filter((t) => t.startsWith('Local service page:'))
        return l.length === 3 ? l : null
      })
      steps.formatFile = document.title
      // "Write it with AI" opens the wizard with the format already chosen
      toolbarBtn('Formats').click()
      await until('formats again', () => modalHas('New article from a format'))
      button('Comparison or review').click()
      await until('comparison picked', () =>
        document.querySelector('.format-row.current')?.textContent?.includes('Comparison')
      )
      button('Write it with AI').click()
      await until(
        'wizard with format',
        () =>
          (document.querySelector('.modal select[aria-label="Format"]') as HTMLSelectElement | null)
            ?.value === 'comparison'
      )
      await closeModal()
      setMeta(EMPTY_META)
      load(SEO_ARTICLE)

      // end states for screenshots (MW_END_TAB=export, settings, about, licences, shortcuts, formats, dark, light)
      if (
        [
          'export',
          'settings',
          'about',
          'licences',
          'shortcuts',
          'formats',
          'dark',
          'light'
        ].includes(endTab)
      ) {
        tabButton('Synonyms').click()
        load(SEO_ARTICLE)
        if (endTab === 'dark' || endTab === 'light') {
          await window.mw.saveAppSettings({ theme: endTab })
          await until(
            endTab,
            () => matchMedia('(prefers-color-scheme: dark)').matches === (endTab === 'dark')
          )
        } else {
          commandRef.current(endTab as AppCommand)
          await until('screen', () => document.querySelector('.modal'))
        }
        await wait(700)
        return { ok: true, steps, expectMassFiles: 8 }
      }

      // end states for screenshots of the image dialog (MW_END_TAB=images-stock, images-ai)
      if (endTab === 'images-stock' || endTab === 'images-ai') {
        tabButton('Synonyms').click()
        load(SEO_ARTICLE)
        const at = SEO_ARTICLE.indexOf('in five minutes.')
        c.setSelection(at, at)
        toolbarBtn('Image').click()
        if (endTab === 'images-stock') {
          await until('image dialog', () => segBtn('Unsplash'))
          segBtn('Unsplash').click()
          await until('search box', () => modalBtn('Search') && !modalBtn('Search').disabled)
          modalBtn('Search').click()
          const first = await until('photos', () =>
            document.querySelector<HTMLButtonElement>('.photo-grid .photo')
          )
          first.click()
          await until('alt text', () => document.querySelector('input[aria-label="Alt text"]'))
        } else {
          await until('image dialog', () => segBtn('AI picture'))
          segBtn('AI picture').click()
          await until('AI picture tab', () => modalBtn('Suggest from the text'))
          modalBtn('Suggest from the text').click()
          await until(
            'picture described',
            () =>
              (
                document.querySelector(
                  'textarea[aria-label="Picture description"]'
                ) as HTMLTextAreaElement
              )?.value
          )
          modalBtn('Make picture').click()
          await until('picture made', () => document.querySelector('.modal img.made'), 15000)
        }
        await wait(700)
        return { ok: true, steps, expectMassFiles: 8 }
      }

      // end states for screenshots of the Quality tab and its dialogs (MW_END_TAB=quality, checks-settings)
      if (endTab === 'quality' || endTab === 'checks-settings') {
        load(QUALITY_ARTICLE)
        if (endTab === 'checks-settings') {
          toolbarBtn('Paid checks').click()
          await until('settings', () => modalHas('Which service to use'))
        } else {
          tabButton('Quality').click()
          await until('quality tab shown', () => document.querySelector('.quality'))
        }
        await wait(700)
        return { ok: true, steps, expectMassFiles: 8 }
      }

      // end states for screenshots of the AI dialogs (MW_END_TAB=ai-settings, ai-edit, ai-spin, ai-bulk, ai-wizard)
      if (endTab.startsWith('ai-')) {
        tabButton('Synonyms').click()
        load(
          'The quick fox helps the big dog. The farmer is happy to see the fox.\n\nEvery morning the dog waits by the gate for the old farmer.'
        )
        if (endTab === 'ai-settings') {
          toolbarBtn('AI settings').click()
          await until('usage rows', () => document.querySelectorAll('.usage-row').length > 3)
        } else if (endTab === 'ai-edit') {
          selectText('The quick fox helps the big dog.')
          toolbarBtn('AI edit').click()
          await until('edit dialog', () => modalHas('AI edit') && modalBtn('Rewrite'))
          modalBtn('Rewrite').click()
          await until('diff', () => document.querySelector('.diff-pair ins'))
        } else if (endTab === 'ai-spin') {
          c.setSelection(0, 0)
          toolbarBtn('AI spin').click()
          await until('spin dialog', () => modalHas('AI spin') && modalBtn('Suggest spins'))
          modalBtn('Suggest spins').click()
          await until('rows', () => document.querySelectorAll('.spin-row').length >= 3)
        } else if (endTab === 'ai-bulk') {
          toolbarBtn('Bulk').click()
          await until('bulk table', () => document.querySelector('.bulk-table'))
        } else if (endTab === 'ai-wizard') {
          toolbarBtn('New article').click()
          await until('wizard', () => modalHas('Brief') && document.querySelector('.modal input'))
          setInput(document.querySelector('.modal input') as HTMLInputElement, 'herbal tea')
          modalBtn('Next').click()
          await until('title step', () => modalBtn('Suggest 5 titles'))
          modalBtn('Suggest 5 titles').click()
          await until(
            'titles',
            () => document.querySelectorAll('.modal input[type="radio"]').length === 5
          )
          modalBtn('Next').click()
          await until('outline step', () => modalBtn('Propose an outline'))
          modalBtn('Propose an outline').click()
          await until('outline', () => document.querySelectorAll('.outline-card').length === 6)
        }
        await wait(700)
        return { ok: true, steps, expectMassFiles: 8 }
      }

      if (endTab !== 'synonyms') {
        loading.current = true
        c.setText(SEO_ARTICLE)
        loading.current = false
        tabButton(endTab === 'geo' ? 'AI search' : endTab === 'seo' ? 'SEO' : 'Keywords').click()
        await until('final panel', () => document.querySelector('.score, .kw-card'))
        await wait(700)
        return { ok: true, steps, expectMassFiles: 8 }
      }

      // leave a tidy state for the screenshot
      tabButton('Synonyms').click()
      loading.current = true
      c.setText(
        'The {quick|fast|rapid} brown fox will {take care of|look after} the big dog. The big dog likes to recieve {visitors|guests}.\n\nEvery morning the {quick|fast} fox {helps|assists} the old farmer, and the farmer is {happy|glad} to see the fox.'
      )
      loading.current = false
      await wait(200)
      const at = c.getText().indexOf('big dog')
      c.setSelection(at, at + 3)
      await until(
        'synonyms for big',
        () => document.querySelector('.synonyms strong')?.textContent === 'big'
      )
      await wait(500)
      return { ok: true, steps, expectMassFiles: 8 }
    } catch (e) {
      return { ok: false, error: String(e), steps }
    }
  }
  // ------------------------------------------------- tutorial video screens (MW_VIDEO_SHOTS)

  /** Puts the app in the state one shot of the tutorial video shows. Steps run in order. */
  const videoHook = useRef<(step: string) => Promise<unknown>>(async () => null)
  videoHook.current = async (step) => {
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const until = async <T,>(label: string, fn: () => T | null | false | undefined): Promise<T> => {
      const t0 = Date.now()
      while (Date.now() - t0 < 8000) {
        const v = fn()
        if (v) return v
        await wait(40)
      }
      throw new Error(`timed out waiting for: ${label}`)
    }
    const c = ctrl.current as EditorController
    const load = (t: string): void => {
      loading.current = true
      c.setText(t)
      loading.current = false
      setDirty(false)
    }
    const tab = (label: string): void =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
        .find((b) => b.textContent === label)
        ?.click()
    const setInput = (el: HTMLInputElement, value: string): void => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const button = (scope: string, label: string): HTMLButtonElement | undefined =>
      [...document.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find(
        (b) => b.textContent?.trim() === label
      )
    const closeModal = async (): Promise<void> => {
      if (!document.querySelector('.modal')) return
      setModal(null)
      await until('dialog closed', () => !document.querySelector('.modal'))
    }
    const select = (needle: string, from = 0): void => {
      const at = c.getText().indexOf(needle, from)
      if (at < 0) throw new Error(`"${needle}" is not in the text`)
      c.setSelection(at, at + needle.length)
    }
    const para = (): number => c.getText().indexOf('Our coffee grinder')

    const projectAdd = (): HTMLButtonElement | undefined =>
      document
        .querySelector('input[placeholder="Project name"]')
        ?.parentElement?.querySelector('button') ?? undefined

    switch (step) {
      case 'proj0':
        // a fresh install: the app made "My first project"
        await window.mw.saveAppSettings({ theme: 'light' })
        await until('light theme', () => !matchMedia('(prefers-color-scheme: dark)').matches)
        await closeModal()
        setFastSpin(false)
        tab('Synonyms')
        load('')
        break
      case 'proj1': {
        // the + button opens a name box; the writer types the project's name
        document.querySelector<HTMLButtonElement>('button[title="New project"]')?.click()
        const name = await until('name box', () =>
          document.querySelector<HTMLInputElement>('input[placeholder="Project name"]')
        )
        setInput(name, 'Coffee grinder')
        await until('add enabled', () => projectAdd()?.disabled === false)
        break
      }
      case 'start':
        projectAdd()?.click()
        await until(
          'project created',
          () =>
            document.querySelector<HTMLSelectElement>('select')?.selectedOptions[0]?.textContent ===
            'Coffee grinder'
        )
        break
      case 'pasted':
        load(VIDEO_ARTICLE)
        c.setSelection(0, 0)
        break
      case 'word':
        select('fast', para())
        await until(
          'chips for fast',
          () =>
            document.querySelector('.synonyms strong')?.textContent === 'fast' &&
            document.querySelector('.syn-chip')
        )
        break
      case 'spun': {
        const chips = [...document.querySelectorAll<HTMLElement>('.syn-chip')]
        const pick = ['quick', 'speedy']
          .map((w) => chips.find((e) => e.textContent?.trim() === w))
          .filter((e): e is HTMLElement => !!e)
        const use = pick.length === 2 ? pick : chips.slice(0, 2)
        for (const [i, chip] of use.entries()) {
          chip.click()
          await until('alternative added', () =>
            c
              .getText()
              .match(/\{[^{}]*\}/g)
              ?.some((g) => g.split('|').length === i + 2)
          )
        }
        break
      }
      case 'fastspin':
        c.setSelection(0, 0)
        setFastSpin(true)
        await until('highlights', () => document.querySelectorAll('.cm-spinnable').length > 5)
        break
      case 'tab1':
      case 'tab2': {
        if (step === 'tab1') {
          // start after the spin group, as if the writer had just made it
          const g = c.getText().indexOf('}', para()) + 1
          c.setSelection(g, g)
        }
        c.stepSpinnable(1)
        const w = c.view.state.sliceDoc(c.getSelection().from, c.getSelection().to)
        await until(
          'synonyms follow',
          () =>
            document.querySelector('.synonyms strong')?.textContent === w &&
            document.querySelector('.syn-chip')
        )
        break
      }
      case 'export2':
        ;[...document.querySelectorAll<HTMLButtonElement>('.modal button')]
          .find((b) => b.textContent?.trim() === 'another one')
          ?.click()
        await wait(300)
        break
      case 'v1':
      case 'v2': {
        setFastSpin(false)
        const v = VIDEO_VERSIONS[step] as { text: string }
        const start = para()
        const end = c.getText().indexOf('\n', start)
        load(c.getText().slice(0, start) + v.text + c.getText().slice(end))
        c.setSelection(0, 0)
        break
      }
      case 'spintax':
        setFastSpin(false)
        load(VIDEO_SPUN)
        c.setSelection(0, 0)
        break
      case 'rewrite':
        setModal('rewrite')
        await until('rewrite preview', () => document.querySelector('.modal .preview'))
        break
      case 'mass': {
        await closeModal()
        setModal('mass')
        await until('mass dialog', () => document.querySelector('.modal input[type="number"]'))
        ;[...document.querySelectorAll<HTMLButtonElement>('.modal button')]
          .find((b) => b.textContent?.startsWith('Choose folder'))
          ?.click()
        await until(
          'folder chosen',
          () => !document.querySelector('.mass-run .path')?.textContent?.includes('No folder')
        )
        setInput(document.querySelector('.modal input[type="number"]') as HTMLInputElement, '10')
        await wait(50)
        ;(document.querySelector('.modal footer button.primary') as HTMLButtonElement).click()
        await until('mass run finished', () => document.querySelector('.mass-run .result'))
        break
      }
      case 'keywords': {
        await closeModal()
        tab('Keywords')
        const main = await until('keywords panel', () =>
          document.querySelector<HTMLInputElement>('input[aria-label="Main keyword"]')
        )
        setInput(main, 'coffee grinder')
        main.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        await until('keyword card', () => document.querySelector('.kw-card'))
        break
      }
      case 'seo':
        tab('SEO')
        await until('seo score', () => document.querySelector('.score'))
        break
      case 'geo':
        tab('AI search')
        await until('ai search score', () => document.querySelector('.score'))
        break
      case 'quality':
        tab('Quality')
        await until('quality tab', () => document.querySelector('.quality'))
        break
      case 'ai-edit': {
        try {
          await window.mw.aiSaveKey('anthropic', 'sk-ant-video-0000', false)
        } catch {
          await window.mw.aiSaveKey('anthropic', 'sk-ant-video-0000', true)
        }
        setAiStatus(await window.mw.aiStatus())
        await wait(300)
        tab('Synonyms')
        const start = para()
        const end = c.getText().indexOf('\n', start)
        c.setSelection(start, end)
        ;[...document.querySelectorAll<HTMLButtonElement>('.toolbar button')]
          .find((b) => b.textContent?.includes('AI edit'))
          ?.click()
        await until('ai edit dialog', () => button('.modal', 'Rewrite'))
        break
      }
      case 'ai-closed':
        await closeModal()
        break
      case 'export':
        await closeModal()
        setModal('export')
        await until('export dialog', () => document.querySelector('.modal .seg button'))
        button('.modal .seg', 'Word')?.click()
        break
      default:
        throw new Error(`unknown video step ${step}`)
    }
    await wait(500)

    // where things are, in screenshot pixels (the capture is at twice the CSS size)
    type Box = [number, number, number, number]
    const box = (r: { left: number; top: number; right: number; bottom: number }): Box =>
      [r.left, r.top, r.right - r.left, r.bottom - r.top].map((v) => Math.round(v * 2)) as Box
    const byText = (selector: string): Record<string, Box> => {
      const out: Record<string, Box> = {}
      for (const el of document.querySelectorAll<HTMLElement>(selector)) {
        const t = el.textContent?.trim() ?? ''
        if (t && !(t in out)) out[t] = box(el.getBoundingClientRect())
      }
      return out
    }
    const one = (selector: string): Box | null => {
      const el = document.querySelector(selector)
      return el ? box(el.getBoundingClientRect()) : null
    }
    /** a stretch of the article on one line */
    const span = (needle: string, from = 0): Box | null => {
      const at = c.getText().indexOf(needle, from)
      const a = at < 0 ? null : c.view.coordsAtPos(at)
      const b = at < 0 ? null : c.view.coordsAtPos(at + needle.length, -1)
      return a && b ? box({ left: a.left, top: a.top, right: b.right, bottom: b.bottom }) : null
    }
    const p = para()
    const pEnd = c.getText().indexOf('\n', p)
    const first = p >= 0 ? c.view.coordsAtPos(p) : null
    const last = p >= 0 ? c.view.coordsAtPos(pEnd, -1) : null
    const content = document.querySelector('.cm-content')?.getBoundingClientRect()
    const words: Record<string, Box | null> = {}
    const want =
      step === 'v1' || step === 'v2'
        ? (VIDEO_VERSIONS[step] as { words: string[] }).words
        : ['fast', '{fast|quick|speedy}', 'Coffee Grinder Guide']
    for (const w of want) words[w] = span(w, w === 'Coffee Grinder Guide' ? 0 : p)
    /** the smallest element showing this text */
    const textBox = (needle: string): Box | null => {
      let best: Element | null = null
      for (const el of document.querySelectorAll('body *')) {
        if (el.closest('.cm-editor')) continue
        if (el.textContent?.includes(needle)) best = el
      }
      return best ? box(best.getBoundingClientRect()) : null
    }
    const texts: Record<string, Box | null> = {}
    for (const t of [
      'versions',
      'Estimated cost',
      'articles saved',
      'less than 30%',
      'possible versions',
      'of the wording is new',
      'Overall quality',
      'AI-search readiness',
      'SEO score',
      'Coffee grinder Guide',
      'Kept in'
    ])
      texts[t] = textBox(t)
    const sel = c.getSelection()
    const sa = sel.to > sel.from ? c.view.coordsAtPos(sel.from) : null
    const sb = sel.to > sel.from ? c.view.coordsAtPos(sel.to, -1) : null
    return {
      step,
      dialog: document.querySelector('.modal h2')?.textContent ?? null,
      groups:
        c
          .getText()
          .match(/\{[^{}]*\}/g)
          ?.slice(0, 3) ?? [],
      rects: {
        toolbar: byText('.toolbar button'),
        tabs: byText('[role="tab"]'),
        chips: byText('.syn-chip'),
        modalButtons: byText('.modal button'),
        modal: one('.modal'),
        side: one('.side, aside'),
        projectSelect: one('select'),
        projectPlus: one('button[title="New project"]'),
        projectName: one('input[placeholder="Project name"]'),
        projectAdd: (() => {
          const b = projectAdd()
          return b ? box(b.getBoundingClientRect()) : null
        })(),
        status: one('.statusbar, .status-bar'),
        panel: one('.tabpanel, [role="tabpanel"]'),
        scores: [...document.querySelectorAll('.score')].map((e) => box(e.getBoundingClientRect())),
        paragraph:
          first && last && content
            ? box({ left: content.left, top: first.top, right: content.right, bottom: last.bottom })
            : null,
        words,
        texts,
        selection:
          sa && sb && sa.top === sb.top
            ? box({ left: sa.left, top: sa.top, right: sb.right, bottom: sb.bottom })
            : null,
        selectedText: c.view.state.sliceDoc(sel.from, sel.to).slice(0, 40)
      }
    }
  }

  useEffect(() => {
    if (new URLSearchParams(location.search).has('selftest')) {
      ;(
        window as unknown as {
          __mwTest: { run(): Promise<unknown>; video(step: string): Promise<unknown> }
        }
      ).__mwTest = {
        run: () => testHook.current(),
        video: (step: string) => videoHook.current(step)
      }
    }
  }, [])

  // -------------------------------------------------------------------- render

  // ------------------------------------------------------------------------ AI

  const refreshAi = useCallback(() => {
    void window.mw
      .aiStatus()
      .then(setAiStatus)
      .catch(() => undefined)
  }, [])
  useEffect(refreshAi, [refreshAi])

  const refreshChecks = useCallback(() => {
    void window.mw
      .checksStatus()
      .then(setChecksStatus)
      .catch(() => undefined)
  }, [])
  useEffect(refreshChecks, [refreshChecks])
  const openChecksSettings = (reason = ''): void => {
    setChecksReason(reason)
    setModal('checksSettings')
  }

  const aiReady = !!aiStatus?.ready
  const openAiSettings = (reason = ''): void => {
    setAiReason(reason)
    setModal('aiSettings')
  }
  /** true when there is no key yet: the settings are opened instead */
  const needKey = (what: string): boolean => {
    if (aiReady) return false
    openAiSettings(`Add an API key for your chosen AI model to ${what}.`)
    return true
  }

  const openAiEdit = (): void => {
    if (needKey('use AI edit')) return
    const c = ctrl.current
    if (!c) return
    const sel = c.getSelection()
    if (sel.from === sel.to) return flash('Select the text you want the AI to rewrite first.')
    setAiScope({
      from: sel.from,
      to: sel.to,
      text: c.getText().slice(sel.from, sel.to),
      whole: false
    })
    setModal('aiEdit')
  }

  const openImages = (): void => {
    const c = ctrl.current
    if (!c) return
    const full = c.getText()
    const sel = c.getSelection()
    setImageAt({
      context: imageContext(full, sel, { keyword: keywords.main, fallbackTitle: title }),
      pos: sel.to
    })
    setModal('images')
  }

  /** Put the picture's lines in their own paragraph below the cursor's line. */
  const insertImage = (markdown: string, message: string): void => {
    const c = ctrl.current
    if (!c || !imageAt) return
    const r = insertBlock(c.getText(), imageAt.pos, markdown)
    c.applyText(r.text, { from: r.from, to: r.to })
    setDirty(true)
    flash(message)
    closeDialog()
  }

  const openAiSpin = (): void => {
    if (needKey('use AI spin')) return
    const c = ctrl.current
    if (!c) return
    const full = c.getText()
    if (!full.trim()) return flash('There is no text to spin yet.')
    const sel = c.getSelection()
    const whole = sel.from === sel.to
    setAiScope(
      whole
        ? { from: 0, to: full.length, text: full, whole: true }
        : { from: sel.from, to: sel.to, text: full.slice(sel.from, sel.to), whole: false }
    )
    setModal('aiSpin')
  }

  /** Replace part of the text with what Claude produced: only if it is still exactly what was sent. */
  const applyAiReplace = (
    from: number,
    to: number,
    expected: string,
    replacement: string,
    message: string
  ): boolean => {
    const c = ctrl.current
    if (!c) return false
    const full = c.getText()
    if (full.slice(from, to) !== expected) {
      flash('The text changed while the AI was working, so nothing was replaced. Run it again.')
      return false
    }
    c.applyText(full.slice(0, from) + replacement + full.slice(to), {
      from,
      to: from + replacement.length
    })
    flash(message)
    return true
  }

  const finishWizard = (r: WizardResult): void => {
    if (!confirmDiscard()) return
    const name = `${r.title.replace(/[\\/:*?"<>|]/g, '').trim() || 'New article'}.txt`
    loadText(r.markdown, name, null, {
      ...EMPTY_META,
      metaTitle: r.metaTitle,
      metaDescription: r.metaDescription,
      format: r.format
    })
    setDirty(true)
    setMainKeyword(r.keyword)
    for (const k of r.secondary) addSecondary(k)
    setTab('seo')
    setModal(null)
    setWizardFormat(null)
    flash('Article opened. The SEO and AI search tabs show how it scores.')
  }

  const finishFormat = (r: FormatResult): void => {
    if (!confirmDiscard()) return
    loadText(r.text, r.name, null, { ...EMPTY_META, format: r.format })
    setDirty(true)
    setTab('seo')
    setModal(null)
    flash(
      `${FORMATS[r.format].name} opened. Replace the [placeholders] and the hints with your text.`
    )
  }

  const openArticleById = (id: number): void => {
    if (!confirmDiscard()) return
    void window.mw
      .getArticle(id)
      .then((a) => {
        if (!a) return
        loadText(a.content, a.title, a.id, a.meta)
        setModal(null)
      })
      .catch(fail)
  }

  // synonyms that fit the sentence the word is in
  const askAiSynonyms = (): void => {
    if (!target) return
    const full = ctrl.current?.getText() ?? text
    const sentence = sentenceRanges(full).find((r) => r.from <= target.from && target.from <= r.to)
    const word = target.word
    setAiSyn({ word, loading: true, synonyms: [], error: null })
    window.mw
      .aiSynonyms({
        sentence: stripSpins(sentence ? full.slice(sentence.from, sentence.to) : word, 'first'),
        word,
        projectId
      })
      .then((r) => {
        setAiSyn({ word, loading: false, synonyms: r.synonyms, error: null })
        refreshAi()
      })
      .catch((e: unknown) =>
        setAiSyn({ word, loading: false, synonyms: [], error: readIpcError(e).message })
      )
  }
  const aiSynonymState: AiSynonymState = {
    available: aiReady,
    loading: aiSyn.loading && aiSyn.word === target?.word,
    synonyms: aiSyn.word === target?.word ? aiSyn.synonyms : [],
    error: aiSyn.word === target?.word ? aiSyn.error : null,
    onAsk: askAiSynonyms,
    onSettings: () =>
      openAiSettings(
        'Add an API key for your chosen AI model to get suggestions that fit the sentence.'
      )
  }

  // Claude's review of the article for AI-search readiness
  const review = useJob<ReviewResult & { costUsd: number }>(refreshAi)
  const reviewFindings: ReviewFindingView[] = useMemo(
    () =>
      (review.result?.findings ?? []).map((f) => ({
        ...f,
        located: !!f.excerpt && locateExcerpt(text, f.excerpt) !== null
      })),
    [review.result, text]
  )
  const runReview = (): void => {
    if (needKey('review the article')) return
    const article = plainWithMap(text).text
    void review.run((requestId) =>
      window.mw.aiReview({ requestId, projectId, article, keyword: keywords.main || undefined })
    )
  }
  const showFinding = (i: number): void => {
    const f = review.result?.findings[i]
    const r = f && locateExcerpt(ctrl.current?.getText() ?? '', f.excerpt)
    if (r) {
      ctrl.current?.setSelection(r.from, r.to)
      ctrl.current?.focus()
    }
  }
  const applyFinding = (i: number): void => {
    const f = review.result?.findings[i]
    const c = ctrl.current
    if (!f?.rewrite || !c) return
    const full = c.getText()
    const r = locateExcerpt(full, f.excerpt)
    if (!r) return flash('That text is no longer in the article, so nothing was replaced.')
    c.applyText(full.slice(0, r.from) + f.rewrite + full.slice(r.to), {
      from: r.from,
      to: r.from + f.rewrite.length
    })
    flash('Rewrite applied. Undo with Ctrl+Z.')
  }
  const reviewEstimate = `About ${formatUsd(
    estimateCost([
      {
        model: aiStatus?.settings.qualityModel ?? 'claude-sonnet-5-5',
        inputTokens: estimateTokens(text) + 500,
        outputTokens: 1500
      }
    ]).expected
  )} for this article.`

  const closeDialog = (): void => {
    setModal(null)
    setWizardFormat(null)
    setSynKey((k) => k + 1)
    ctrl.current?.focus()
    if (live.current.fastSpin) void runScans()
  }

  // ------------------------------------------------- menu bar, shortcuts, settings

  /** the last command started from the keyboard, to recognise the menu's echo of it */
  const lastKeyCommand = useRef<{ command: AppCommand; at: number } | null>(null)
  const runCommand = (command: AppCommand): void => {
    const show = (m: ModalName): void => {
      setPopup(null)
      setMenu(null)
      setModal(m)
    }
    switch (command) {
      case 'open':
        return void openFile()
      case 'paste':
        return void pasteText()
      case 'save':
        return void saveFile()
      case 'saveLibrary':
        return void saveToLibrary()
      case 'export':
        return show('export')
      case 'settings':
        return show('settings')
      case 'shortcuts':
        return show('shortcuts')
      case 'about':
      case 'licences':
        setAboutTab(command === 'about' ? 'about' : 'licences')
        return show('about')
      case 'fastSpin':
        return setFastSpin((v) => !v)
      case 'rewrite':
        return show('rewrite')
      case 'massRewrite':
        return show('mass')
      case 'newArticle':
        return show('wizard')
      case 'formats':
        return show('formats')
      case 'aiSettings':
        return openAiSettings()
      case 'paidChecks':
        return openChecksSettings()
      case 'toggleLibrary':
        return setShowLibrary((v) => !v)
    }
  }
  const commandRef = useRef(runCommand)
  commandRef.current = runCommand
  useEffect(
    () =>
      window.mw.onCommand((c) => {
        // macOS runs a menu shortcut as well as passing the key to the page: run it once
        const k = lastKeyCommand.current
        if (k && k.command === c && Date.now() - k.at < 400) return
        commandRef.current(c)
      }),
    []
  )

  useEffect(() => {
    void window.mw
      .appSettings()
      .then(setAppSettings)
      .catch(() => undefined)
  }, [])
  useEffect(() => {
    document.documentElement.style.setProperty('--editor-size', `${appSettings.editorFontSize}px`)
  }, [appSettings.editorFontSize])
  useEffect(() => {
    document.title = `${fileName}${dirty ? ' •' : ''} – MagicWords`
  }, [fileName, dirty])

  const toolbarActions = {
    open: () => void openFile(),
    paste: () => void pasteText(),
    save: () => void saveFile(),
    exportArticle: () => setModal('export'),
    settings: () => setModal('settings'),
    toggleFastSpin: () => setFastSpin((v) => !v),
    applyTokens: () => void applyTokens(),
    toggleRemove: () => setRemoveMode((v) => !v),
    toggleSpell: () => setSpell((v) => !v),
    rewrite: () => setModal('rewrite'),
    massRewrite: () => setModal('mass'),
    combine: () => setModal('combine'),
    template: () => setModal('template'),
    image: openImages,
    tokens: () => setModal('tokens'),
    synonyms: () => setModal('synonyms'),
    keywords: () => setModal('keywords'),
    toggleLibrary: () => setShowLibrary((v) => !v),
    aiEdit: openAiEdit,
    aiSpin: openAiSpin,
    newArticle: () => setModal('wizard'),
    formats: () => setModal('formats'),
    research: () => setModal('research'),
    bulk: () => setModal('bulk'),
    aiSettings: () => openAiSettings(),
    paidChecks: () => openChecksSettings()
  }

  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <Toolbar
        fastSpin={fastSpin}
        removeMode={removeMode}
        spell={spell}
        showLibrary={showLibrary}
        aiReady={aiReady}
        actions={toolbarActions}
      />
      <div className="main">
        {showLibrary && (
          <LibraryPanel
            projects={projects}
            projectId={projectId}
            articles={articles}
            articleId={articleId}
            recent={recent}
            dirty={dirty}
            onSelectProject={(id) => {
              setProjectId(id)
              setArticleId(null)
            }}
            onNewProject={(name) =>
              void window.mw
                .createProject(name)
                .then((p) => {
                  setArticleId(null)
                  return refreshProjects(p.id)
                })
                .catch(fail)
            }
            onDeleteProject={() => {
              if (
                confirm(
                  `Delete the project “${projectName}” with all its articles and protected words?`
                )
              ) {
                void window.mw
                  .deleteProject(projectId)
                  .then(() => {
                    setArticleId(null)
                    return refreshProjects()
                  })
                  .catch(fail)
              }
            }}
            onOpenArticle={(id) => {
              if (!confirmDiscard()) return
              void window.mw
                .getArticle(id)
                .then((a) => a && loadText(a.content, a.title, a.id, a.meta))
                .catch(fail)
            }}
            onDeleteArticle={(id) => {
              if (confirm('Delete this saved article?')) {
                void window.mw
                  .deleteArticle(id)
                  .then(() => {
                    if (id === articleId) setArticleId(null)
                    return refreshProject()
                  })
                  .catch(fail)
              }
            }}
            onSave={() => void saveToLibrary()}
            onOpenRecent={(p) => void openPath(p)}
          />
        )}

        <div className="editor-pane" onMouseDown={() => setPopup(null)}>
          <Editor callbacks={callbacks} onReady={onReady} />
        </div>

        <div className="side">
          <div className="tabs" role="tablist" aria-label="Panels">
            {(
              [
                ['synonyms', 'Synonyms'],
                ['keywords', 'Keywords'],
                ['seo', 'SEO'],
                ['geo', 'AI search'],
                ['quality', 'Quality']
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                className={`tab${tab === id ? ' on' : ''}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'keywords' && checks && (
            <KeywordsPanel
              keywords={keywords}
              stats={checks.stats}
              survival={checks.survival}
              hasSpins={checks.hasSpins}
              words={checks.words}
              mode={checkMode}
              highlight={kwHighlight}
              onMode={setCheckMode}
              onReroll={() => setSampleSeed((n) => n + 1)}
              onHighlight={setKwHighlight}
              onSetMain={setMainKeyword}
              onAddSecondary={addSecondary}
              onRemoveSecondary={removeSecondary}
            />
          )}
          {tab === 'seo' && checks?.seo && (
            <SeoPanel
              report={checks.seo}
              meta={meta}
              fallbackTitle={parseStructure(checks.plain).title ?? ''}
              onMeta={changeMeta}
              canJump={checkMode === 'original'}
              onJump={jumpTo}
              mode={checkMode}
              onMode={setCheckMode}
              onReroll={() => setSampleSeed((n) => n + 1)}
            />
          )}
          {tab === 'geo' && checks?.geo && (
            <GeoPanel
              report={checks.geo}
              faqCount={checks.faq.length}
              onArticleSchema={openArticleSchema}
              onFaqSchema={openFaqSchema}
              review={
                <AiReviewPanel
                  hasKey={aiReady}
                  running={review.running}
                  error={review.error}
                  result={review.result}
                  findings={reviewFindings}
                  estimateText={reviewEstimate}
                  onReview={runReview}
                  onCancel={review.cancel}
                  onShow={showFinding}
                  onApply={applyFinding}
                  onSettings={() =>
                    openAiSettings(
                      'Add an API key for your chosen AI model to have it review the article.'
                    )
                  }
                />
              }
              canJump={checkMode === 'original'}
              onJump={jumpTo}
              mode={checkMode}
              onMode={setCheckMode}
              onReroll={() => setSampleSeed((n) => n + 1)}
            />
          )}
          {tab === 'quality' && checks && (
            <QualityPanel
              checks={checks}
              title={title}
              articleId={articleId}
              projectId={projectId}
              status={checksStatus}
              mode={checkMode}
              onMode={setCheckMode}
              onReroll={() => setSampleSeed((n) => n + 1)}
              onStatusChanged={refreshChecks}
              onOpenSettings={openChecksSettings}
              flash={flash}
            />
          )}
          {tab === 'synonyms' && (
            <Synonyms
              target={target}
              groups={syn.groups}
              loading={syn.loading}
              hasToken={!!token}
              isGroup={!!group && group.options.length >= 2}
              actions={synActions}
              ai={aiSynonymState}
            />
          )}
        </div>
      </div>

      <StatusBar
        stats={stats}
        errors={problems}
        fileName={fileName}
        dirty={dirty}
        fastSpinCount={fastSpin ? fastCount : null}
        aiSpend={
          aiStatus?.ready
            ? { spent: aiStatus.usage.costUsd, limit: aiStatus.settings.monthlyLimitUsd }
            : null
        }
        onJump={(pos) => {
          ctrl.current?.setSelection(pos, Math.min(pos + 1, text.length))
          ctrl.current?.focus()
        }}
      />

      {popup && target && (
        <Floating x={popup.x} y={popup.y} className="spin-popup">
          <Synonyms
            compact
            target={target}
            groups={syn.groups}
            loading={syn.loading}
            hasToken={!!token}
            isGroup={!!group && group.options.length >= 2}
            actions={synActions}
            ai={aiSynonymState}
          />
        </Floating>
      )}

      {menu && (
        <SpellMenu
          menu={menu}
          onClose={() => setMenu(null)}
          onPick={(s) => {
            ctrl.current?.setSelection(menu.from, menu.to)
            ctrl.current?.applyText(text.slice(0, menu.from) + s + text.slice(menu.to))
            setMenu(null)
          }}
          onAdd={() => {
            void window.mw.spellAdd(menu.word).then(() => runScans())
            setMenu(null)
          }}
        />
      )}

      {modal === 'rewrite' && (
        <RewriteDialog
          text={text}
          title={title}
          protectedWords={protectedWords}
          onClose={closeDialog}
          onUse={(t) => {
            ctrl.current?.applyText(t)
            closeDialog()
          }}
        />
      )}
      {modal === 'export' && (
        <ExportDialog
          text={text}
          title={title}
          meta={meta}
          protectedWords={protectedWords}
          initialFormat={appSettings.exportFormat}
          onFormat={(f) => {
            setAppSettings((a) => ({ ...a, exportFormat: f }))
            void window.mw.saveAppSettings({ exportFormat: f }).catch(fail)
          }}
          onClose={closeDialog}
          onConvertFromTags={(t) => ctrl.current?.applyText(fromSpinTags(t))}
        />
      )}
      {modal === 'mass' && (
        <MassRewriteDialog text={text} title={title} projectId={projectId} onClose={closeDialog} />
      )}
      {modal === 'template' && (
        <TemplateDialog text={text} title={title} projectId={projectId} onClose={closeDialog} />
      )}
      {modal === 'combine' && (
        <CombineDialog
          baseText={text}
          onClose={closeDialog}
          onCombined={(t) => {
            ctrl.current?.applyText(t)
            closeDialog()
            flash('Articles combined. Undo with Ctrl+Z.')
          }}
        />
      )}
      {modal === 'tokens' && (
        <PairListDialog
          title="Saved tokens"
          intro="A token remembers the alternatives for a word or phrase, so you can spin it again with one click, or spin the whole article with Apply tokens."
          keyLabel="Phrase"
          valueLabel="Alternatives"
          api={tokenApi}
          onClose={closeDialog}
        />
      )}
      {modal === 'synonyms' && (
        <PairListDialog
          title="My synonyms"
          intro="Your own words and synonyms. They appear first in the synonyms list, above the built-in thesaurus."
          keyLabel="Word"
          valueLabel="Synonyms"
          api={synonymApi}
          extra={{
            label: '✨ Generate with AI',
            render: (added, close) => (
              <AiPhrasePanel
                projectId={projectId}
                status={aiStatus}
                existing={async () =>
                  (await window.mw.searchCustomSynonyms('', 200, 0)).items.map((t) => t.phrase)
                }
                onSettings={() => openAiSettings()}
                onSpent={refreshAi}
                onAdded={added}
                onClose={close}
              />
            )
          }}
          onClose={closeDialog}
        />
      )}
      {schema && (
        <SchemaDialog
          title={schema.title}
          script={schema.script}
          fileName={schema.fileName}
          note={schema.note}
          onClose={() => setSchema(null)}
        />
      )}
      {modal === 'aiSettings' && (
        <AiSettingsDialog
          status={aiStatus}
          projects={projects}
          reason={aiReason}
          onChanged={refreshAi}
          onClose={closeDialog}
        />
      )}
      {modal === 'checksSettings' && (
        <ChecksSettingsDialog
          status={checksStatus}
          reason={checksReason}
          onChanged={refreshChecks}
          onClose={closeDialog}
        />
      )}
      {modal === 'aiEdit' && aiScope && (
        <AiEditDialog
          selection={aiScope}
          projectId={projectId}
          status={aiStatus}
          onApply={(from, to, result) => {
            if (
              applyAiReplace(from, to, aiScope.text, result, 'Rewritten by AI. Undo with Ctrl+Z.')
            )
              closeDialog()
          }}
          onSettings={() => openAiSettings()}
          onSpent={refreshAi}
          onClose={closeDialog}
        />
      )}
      {modal === 'aiSpin' && aiScope && (
        <AiSpinDialog
          scope={aiScope}
          projectId={projectId}
          status={aiStatus}
          onApply={(from, to, spun, n) => {
            if (
              applyAiReplace(
                from,
                to,
                aiScope.text,
                spun,
                `Added ${n} spin${n === 1 ? '' : 's'}. Undo with Ctrl+Z.`
              )
            )
              closeDialog()
          }}
          onSettings={() => openAiSettings()}
          onSpent={refreshAi}
          onClose={closeDialog}
        />
      )}
      {modal === 'images' && imageAt && (
        <ImageDialog
          context={imageAt.context}
          keyword={keywords.main}
          projectId={projectId}
          aiReady={aiReady}
          onInsert={insertImage}
          onAiSettings={() => openAiSettings()}
          onSpent={refreshAi}
          onClose={closeDialog}
        />
      )}
      {modal === 'wizard' && (
        <ArticleWizard
          projectId={projectId}
          status={aiStatus}
          initial={{
            keyword: keywords.main,
            secondary: keywords.secondary,
            format: wizardFormat ?? meta.format ?? ''
          }}
          onFinish={finishWizard}
          onSettings={() => openAiSettings()}
          onSpent={refreshAi}
          onClose={closeDialog}
        />
      )}
      {modal === 'formats' && (
        <FormatDialog
          onOpen={finishFormat}
          onWithClaude={(f) => {
            setWizardFormat(f)
            setModal('wizard')
          }}
          onClose={closeDialog}
        />
      )}
      {modal === 'research' && (
        <ResearchDialog
          projectId={projectId}
          status={aiStatus}
          main={keywords.main}
          secondary={keywords.secondary}
          onSetMain={setMainKeyword}
          onAddSecondary={addSecondary}
          onSettings={() => openAiSettings()}
          onSpent={refreshAi}
          onClose={closeDialog}
        />
      )}
      {modal === 'bulk' && (
        <BulkDialog
          projectId={projectId}
          projectName={projectName}
          status={aiStatus}
          checksStatus={checksStatus}
          onChecksSettings={() => openChecksSettings()}
          onOpenArticle={openArticleById}
          onChanged={() => void refreshProject()}
          onSettings={() => openAiSettings()}
          onSpent={refreshAi}
          onClose={closeDialog}
        />
      )}
      {modal === 'settings' && (
        <SettingsDialog
          settings={appSettings}
          onChange={setAppSettings}
          onAiSettings={() => openAiSettings()}
          onPaidChecks={() => openChecksSettings()}
          onShortcuts={() => setModal('shortcuts')}
          onAbout={() => {
            setAboutTab('about')
            setModal('about')
          }}
          onClose={closeDialog}
        />
      )}
      {modal === 'about' && (
        <AboutDialog tab={aboutTab} onTab={setAboutTab} onClose={closeDialog} />
      )}
      {modal === 'shortcuts' && <ShortcutsDialog onClose={closeDialog} />}
      {modal === 'keywords' && (
        <KeywordsDialog
          projectId={projectId}
          projectName={projectName}
          onChanged={() => void refreshProject()}
          onClose={closeDialog}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}

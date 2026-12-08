import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement
} from 'react'
import { findPhraseRanges } from '../core/text/phrases'
import { matchCase } from '../core/text/case'
import { flattenSpintax, hasSpintax } from '../core/text/legacySpintax'
import { htmlToMarkdown, isFormattedHtml } from '../core/doc/html'
import type { OpenedFile } from '../shared/api'
import { keywordForms } from '../core/seo/keywords'
import { articleSchema, extractFaq, faqSchema, toJsonLdScript } from '../core/seo/schema'
import { EMPTY_META, type KeywordInput, type PageMeta, type TextRange } from '../core/seo/types'
import { parseStructure } from '../core/text/markdown'
import type { SynonymGroup } from '../core/thesaurus/types'
import { estimateCost, estimateTokens } from '../core/ai/estimate'
import { locateExcerpt } from '../core/ai/locate'
import { formatUsd } from '../core/ai/models'
import { sentenceRanges, wordList } from '../core/text/readability'
import { readIpcError } from '../shared/aiError'
import type {
  AiStatus,
  AppCommand,
  AppSettings,
  ArticleSummary,
  ChecksStatus,
  Keyword,
  Project,
  ReviewResult,
  VersionSummary
} from '../shared/api'
import { GeoPanel, SeoPanel } from './components/ChecksPanels'
import { KeywordsPanel } from './components/KeywordsPanel'
import { AiReviewPanel, type ReviewFindingView } from './components/AiReviewPanel'
import { LibraryPanel } from './components/LibraryPanel'
import { SpellMenu, type SpellMenuState } from './components/Popups'
import { StatusBar } from './components/StatusBar'
import { Synonyms, type AiSynonymState } from './components/SynonymsPanel'
import { Toolbar } from './components/Toolbar'
import { ExportDialog } from './dialogs/ExportDialog'
import { AboutDialog } from './dialogs/AboutDialog'
import { SettingsDialog } from './dialogs/SettingsDialog'
import { ShortcutsDialog } from './dialogs/ShortcutsDialog'
import { IS_MAC } from './lib/shortcuts'
import { KeywordsDialog } from './dialogs/KeywordsDialog'
import { AiEditDialog } from './dialogs/AiEditDialog'
import { ArticleRewriteDialog } from './dialogs/ArticleRewriteDialog'
import { AiSettingsDialog } from './dialogs/AiSettingsDialog'
import { ArticleWizard, type WizardResult } from './dialogs/ArticleWizard'
import { FormatDialog, type FormatResult } from './dialogs/FormatDialog'
import { FORMATS, type ArticleFormat } from '../core/formats'
import { BulkDialog } from './dialogs/BulkDialog'
import { ChecksSettingsDialog } from './dialogs/ChecksSettingsDialog'
import { QualityPanel } from './components/QualityPanel'
import { ResearchDialog } from './dialogs/ResearchDialog'
import { SchemaDialog } from './dialogs/SchemaDialog'
import { ImageDialog } from './dialogs/ImageDialog'
import { imageContext, type ImageContext } from '../core/images/context'
import { insertBlock } from '../core/images/markdown'
import { Editor } from './editor/Editor'
import type { EditorCallbacks, EditorController } from './editor/types'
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
  | 'export'
  | 'keywords'
  | 'aiSettings'
  | 'checksSettings'
  | 'aiEdit'
  | 'aiRewrite'
  | 'wizard'
  | 'research'
  | 'bulk'
  | 'settings'
  | 'about'
  | 'shortcuts'
  | 'formats'
  | 'images'

const WELCOME = `Welcome to MagicWords.

Paste an article (Ctrl+V), open one (Ctrl+O), or press New article to write one with AI.

Rewrite article has the AI rewrite the whole text part by part: you see every change and choose which parts to keep. Select a passage and press AI edit to paraphrase, simplify, expand or shorten just that part. Click a word to see its synonyms on the right.

The Keywords, SEO, AI search and Quality tabs check the article as you write. Export saves it as Word, a web page, Markdown or plain text.`

const SELFTEST_ARTICLE = `The quick brown fox will take care of the big dog. The big dog likes to recieve visitors.

Every morning the quick fox helps the old farmer, and the farmer is happy to see the fox.`

const QUALITY_ARTICLE = `# Earl Grey Tea Notes

I brewed three pots of Earl Grey on Tuesday and the second one was the best by far. Fresh bergamot oil gives Earl Grey its famous citrus scent and a floral lift. Moreover, we must delve into the rich tapestry of tea culture across the world. I tested four brands in 2024 and two of them tasted flat after a minute. The kettle at my sister's house runs hot, so I let the water rest for a short while before pouring it over the leaves.`

const SEO_ARTICLE = `# How to Brew Herbal Tea at Home: A Simple Guide

Herbal tea is a caffeine-free drink made by steeping dried herbs, flowers or fruit in hot water. This guide shows you how to brew herbal tea at home in five minutes.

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
  const [versions, setVersions] = useState<VersionSummary[]>([])
  /** the article as it was when Rewrite article was opened */
  const [rewriteText, setRewriteText] = useState('')
  const [recent, setRecent] = useState<string[]>([])

  const [spell, setSpell] = useState(false)
  const [showLibrary, setShowLibrary] = useState(true)

  const [modal, setModal] = useState<ModalName | null>(null)
  /** a format picked in the format dialog for the Claude wizard (cleared when the wizard closes) */
  const [wizardFormat, setWizardFormat] = useState<ArticleFormat | null>(null)
  const [menu, setMenu] = useState<SpellMenuState | null>(null)
  const [toast, setToast] = useState('')

  // `forWord` says which word the groups belong to, so a stale list is never shown under a new word
  const [syn, setSyn] = useState<{
    groups: SynonymGroup[]
    loading: boolean
    forWord: string | null
  }>({ groups: [], loading: false, forWord: null })

  const [tab, setTab] = useState<SideTab>('synonyms')
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META)
  const [kwRecords, setKwRecords] = useState<Keyword[]>([])
  const [kwHighlight, setKwHighlight] = useState(true)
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
  const live = useRef({ spell, projectId })
  live.current = { spell, projectId }
  const misspelled = useRef(new Set<string>())

  const flash = useCallback((m: string) => {
    setToast(m)
    window.clearTimeout((flash as unknown as { t?: number }).t)
    ;(flash as unknown as { t?: number }).t = window.setTimeout(() => setToast(''), 3500)
  }, [])
  const fail = useCallback((e: unknown) => flash(errText(e)), [flash])

  // ------------------------------------------------------------ derived values

  const deferred = useDeferredValue(text)
  const words = useMemo(() => wordList(deferred).length, [deferred])
  const target = useMemo(() => computeTarget(text, sel), [text, sel])
  const title = titleFromName(fileName)

  const keywords: KeywordInput = useMemo(
    () => ({
      main: kwRecords.find((k) => k.kind === 'target')?.keyword ?? '',
      secondary: kwRecords.filter((k) => k.kind === 'secondary').map((k) => k.keyword)
    }),
    [kwRecords]
  )
  const checks = useChecks({ tab, text: deferred, keywords, meta })
  const projectName = projects.find((p) => p.id === projectId)?.name ?? ''

  // ------------------------------------------------- background scans (editor marks)

  const runScans = useCallback(async () => {
    const c = ctrl.current
    if (!c) return
    const t = c.getText()
    try {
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
    if (spell) void runScans()
    else {
      misspelled.current = new Set()
      const c = ctrl.current
      if (c) c.setMisspelled([], c.getText())
    }
  }, [spell, runScans])

  // ------------------------------------------------------------------- library

  const refreshProjects = useCallback(async (select?: number) => {
    let list = await window.mw.listProjects()
    if (list.length === 0) list = [await window.mw.createProject('My first project')]
    setProjects(list)
    setProjectId(
      (cur) => select ?? (list.some((p) => p.id === cur) ? cur : (list[0] as Project).id)
    )
  }, [])

  const refreshVersions = useCallback(async () => {
    setVersions(articleId ? await window.mw.listVersions(articleId) : [])
  }, [articleId])
  useEffect(() => {
    void refreshVersions().catch(() => setVersions([]))
  }, [refreshVersions])

  const refreshProject = useCallback(async () => {
    if (projectId === 0) return
    const [arts, kws] = await Promise.all([
      window.mw.listArticles(projectId),
      window.mw.listKeywords(projectId)
    ])
    setArticles(arts)
    setKwRecords(kws.filter((k) => k.projectId === projectId))
  }, [projectId])

  useEffect(() => {
    void refreshProjects().catch(fail)
    void window.mw.recentFiles().then(setRecent)
  }, [refreshProjects, fail])
  useEffect(() => void refreshProject().catch(fail), [refreshProject, fail])

  // ----------------------------------------------------------------- synonyms

  useEffect(() => {
    const word = target?.word
    if (!word) {
      setSyn({ groups: [], loading: false, forWord: null })
      return
    }
    let dead = false
    // a different word: drop the old suggestions at once. Same word (refresh): keep them.
    setSyn((s) =>
      s.forWord === word ? { ...s, loading: true } : { groups: [], loading: true, forWord: word }
    )
    const t = setTimeout(() => {
      void window.mw
        .lookupSynonyms(word)
        .then((groups) => !dead && setSyn({ groups, loading: false, forWord: word }))
    }, 120)
    return () => {
      dead = true
      clearTimeout(t)
    }
  }, [target?.word])

  /** Put a synonym in place of the word, with the word's capitals (one undo step). */
  const replaceWord = (synonym: string): void => {
    const c = ctrl.current
    if (!c || !target) return
    const full = c.getText()
    if (full.slice(target.from, target.to) !== target.word) return
    const word = matchCase(target.word, synonym)
    c.applyText(full.slice(0, target.from) + word + full.slice(target.to), {
      from: target.from,
      to: target.from + word.length
    })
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

  /** Show a range of the checked text in the editor. */
  const jumpTo = useCallback((r: TextRange) => {
    const c = ctrl.current
    if (!c) return
    c.setSelection(r.from, r.to)
    c.focus()
  }, [])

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
    const structure = parseStructure(text)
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
    const pairs = extractFaq(parseStructure(text)).pairs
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
      ctrl.current?.focus()
    },
    []
  )

  /** Text from a file or the clipboard: old spintax ({a|b}) becomes its first option. */
  const loadOutside = useCallback(
    (t: string, name: string) => {
      if (!hasSpintax(t)) return loadText(t, name)
      loadText(flattenSpintax(t), name)
      setDirty(true)
      flash('This text had spins such as {a|b}: the first option of each was kept.')
    },
    [loadText, flash]
  )

  /** An opened file's article: Word files and web pages keep their formatting. */
  const loadFile = useCallback(
    (f: OpenedFile) => {
      const text =
        f.html !== undefined
          ? htmlToMarkdown(f.html, { base: f.base, page: /\.html?$/i.test(f.name) })
          : f.text
      loadOutside(text, f.name)
    },
    [loadOutside]
  )

  const openFile = useCallback(async () => {
    if (!confirmDiscard()) return
    try {
      const f = await window.mw.openArticleDialog()
      if (f) {
        loadFile(f)
        setRecent(await window.mw.recentFiles())
      }
    } catch (e) {
      fail(e)
    }
  }, [confirmDiscard, loadFile, fail])

  const openPath = useCallback(
    async (path: string) => {
      if (!confirmDiscard()) return
      try {
        const f = await window.mw.openArticlePath(path)
        loadFile(f)
        setRecent(await window.mw.recentFiles())
      } catch (e) {
        fail(e)
      }
    },
    [confirmDiscard, loadFile, fail]
  )

  const pasteText = useCallback(async () => {
    try {
      const { text: t, html } = await window.mw.readClipboard()
      if (!t.trim() && !html.trim()) return flash('The clipboard has no text')
      if (!confirmDiscard()) return
      // formatting copied from a web page, Word or Google Docs comes along
      if (html && isFormattedHtml(html)) loadOutside(htmlToMarkdown(html), 'Pasted text')
      else loadOutside(t.replace(/\r\n?/g, '\n'), 'Pasted text')
    } catch {
      flash('Could not read the clipboard. Click in the editor and press Ctrl+V instead.')
    }
  }, [confirmDiscard, loadOutside, flash])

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

  // ------------------------------------------------------ editor callbacks / keys

  const callbacks: EditorCallbacks = {
    onDocChange: (t) => {
      setText(t)
      if (!loading.current) setDirty(true)
    },
    onSelectionChange: setSel,
    onNeedScan: () => {
      if (live.current.spell) scheduleScan()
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
    try {
      loading.current = true
      c.setText(SELFTEST_ARTICLE)
      loading.current = false
      steps.loaded = c.getText().length

      // the synonyms panel follows the cursor; clicking a synonym replaces the word
      c.setSelection(4, 9) // "quick"
      await until(
        'chips for quick',
        () =>
          document.querySelector('.synonyms strong')?.textContent === 'quick' &&
          document.querySelectorAll('.syn-chip').length > 0
      )
      const chips = [...document.querySelectorAll<HTMLElement>('.syn-chip')]
      steps.chipCount = chips.length
      const picked = chips[0]?.textContent ?? ''
      chips[0]?.click()
      await until('word replaced', () => c.getText().startsWith(`The ${picked} brown fox`))
      steps.replaced = c.getText().slice(0, 30)
      if (/[{}|]/.test(c.getText())) throw new Error('a synonym click made a spin group')
      // a word with a capital keeps it
      c.setSelection(0, 3) // "The"
      await until(
        'chips for The',
        () => document.querySelector('.synonyms strong')?.textContent === 'The'
      )
      await wait(200)
      steps.undone = c.undo() && c.getText() === SELFTEST_ARTICLE

      // spell check underlines the typo
      setSpell(true)
      await until('misspelling underlined', () =>
        [...document.querySelectorAll('.mw-misspelled')].some((e) => e.textContent === 'recieve')
      )
      steps.misspelled = [...document.querySelectorAll('.mw-misspelled')].map((e) => e.textContent)

      // right-click a misspelled word: suggestions appear and picking one fixes the text
      const typoAt = c.coordsAt(c.getText().indexOf('recieve') + 2)
      if (!typoAt) throw new Error('no coordinates for the misspelled word')
      document.querySelector('.article')?.dispatchEvent(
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
          ![...document.querySelectorAll('.mw-misspelled')].some((e) => e.textContent === 'recieve')
      )

      // the export dialog opens at once and remembers the format chosen
      const exportOpened = performance.now()
      setModal('export')
      const plainBtn = await until('export formats', () =>
        [...document.querySelectorAll<HTMLButtonElement>('.modal .seg button')].find(
          (b) => b.textContent === 'Plain text'
        )
      )
      steps.exportOpenMs = Math.round(performance.now() - exportOpened)
      plainBtn.click()
      await until('export text', () =>
        (document.querySelector('.export-text') as HTMLTextAreaElement | null)?.value.includes(
          'quick brown fox'
        )
      )
      setModal(null)
      await wait(100)

      // ---- the real key bindings and mouse handlers, not just the controller methods
      const setInput = (el: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
        const proto =
          el instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
        setter?.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const button = (label: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
          b.textContent?.includes(label)
        ) as HTMLButtonElement

      // Keep exact: a word added to the list is shown in it
      button('Keep exact').click()
      await until('keep exact dialog', () =>
        document.querySelector('input[aria-label="Word to keep exact"]')
      )
      setInput(
        document.querySelector('input[aria-label="Word to keep exact"]') as HTMLInputElement,
        'fox'
      )
      await wait(50)
      ;(document.querySelector('.modal button.primary') as HTMLButtonElement).click()
      await until('kept word listed', () =>
        [...document.querySelectorAll('.modal .list-row strong')].some(
          (e) => e.textContent === 'fox'
        )
      )
      setModal(null)
      steps.keepExactWorks = true

      // ================= keywords, SEO, AI search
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
        document.querySelector('.mw-keyword-main')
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
      // the heading's words are selected (its ### marks are not shown in the editor)
      await until('editor jumped to the heading', () =>
        c.getText().slice(c.getSelection().from, c.getSelection().to).startsWith('Pick your herbs')
      )
      steps.jumpedTo = c.getText().slice(c.getSelection().from, c.getSelection().to)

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

      tabButton('Synonyms').click()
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
      await wait(300)

      // 4a. before and after read as the article does: formatting shown, no Markdown marks
      load(
        '## The quick guide\n\nThe **quick** fox helps the [big dog](https://example.com).\n\n- A happy farmer\n- An old cat'
      )
      c.setSelection(0, c.getText().length)
      toolbarBtn('AI edit').click()
      await until('edit dialog (formatted)', () => modalHas('AI edit') && modalBtn('Rewrite'))
      modalBtn('Rewrite').click()
      const pair = await until('formatted before and after', () =>
        document.querySelector('.diff-pair ins') ? document.querySelector('.diff-pair') : null
      )
      const diffFormatted = {
        heading: !!pair.querySelector('.doc-diff h2'),
        list: pair.querySelectorAll('.doc-diff li').length,
        boldChange: pair.querySelector('ins strong')?.textContent,
        markdownMarks: /\*\*|\]\(|##/.test(pair.textContent ?? '')
      }
      steps.diffFormatted = diffFormatted
      if (
        !diffFormatted.heading ||
        diffFormatted.list !== 4 ||
        diffFormatted.boldChange !== 'swift' ||
        diffFormatted.markdownMarks
      )
        throw new Error('the before and after is not shown formatted')
      if (endTab === 'aidiff') return { ok: true, steps }
      await closeModal()

      // 4b. Rewrite article: three parts, keep two, the original is kept as a version
      {
        const para = (n: number): string =>
          Array.from(
            { length: 40 },
            (_, i) => `Paragraph ${n} line ${i + 1}: the quick fox helps the big dog.`
          ).join(' ')
        const article = [para(1), para(2), para(3)].join('\n\n')
        load(article)
        await saveToLibrary()
        await until('saved for versions', () =>
          [...document.querySelectorAll('.library button')].some((b) =>
            b.textContent?.startsWith('Keep now')
          )
        )
        c.setSelection(0, 0)
        toolbarBtn('Rewrite article').click()
        await until('rewrite dialog', () => modalHas('Rewrite article') && modalBtn('Rewrite'))
        steps.rewriteKeepsNote = modalHas('kept as a version')
        modalBtn('Rewrite').click()
        await until('rewrite parts', () => document.querySelectorAll('.rewrite-part').length === 3)
        steps.rewriteScore = document.querySelector('.rewrite-score')?.textContent
        const boxes = document.querySelectorAll<HTMLInputElement>('.rewrite-part input')
        ;(boxes[1] as HTMLInputElement).click()
        await until('part 2 unticked', () => modalHas('2 of 3 parts used'))
        modalBtn('Use 2 of 3 parts').click()
        await until('rewrite used', () => !document.querySelector('.modal'))
        const after = c.getText().split('\n\n')
        steps.rewriteParts = after.map((p) => p.includes('swift'))
        if (after.length !== 3 || !after[0]?.includes('swift') || after[1] !== para(2))
          throw new Error(`the rewrite was not applied part by part: ${steps.rewriteParts}`)
        await until('original kept as a version', () =>
          [...document.querySelectorAll('.library .versions button')].some((b) =>
            b.textContent?.startsWith('Before AI rewrite')
          )
        )
        steps.rewriteVersion = true
        steps.rewriteUndone = c.undo() && c.getText() === article
      }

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
      await until('AI synonym applied', () => c.getText() === 'The swift fox ran.')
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
        'keyword,instructions\ngreen tea benefits,Mention our tea shop.\nblack tea guide,\nGreen Tea Benefits,'
      )
      await until(
        'two keywords',
        () =>
          modalHas('2 keywords') &&
          modalHas('1 duplicate ignored') &&
          modalHas('1 with its own instructions')
      )
      // custom instructions for the whole run, on top of the row's own
      setInput(
        document.querySelector('.modal textarea.instructions') as HTMLTextAreaElement,
        'Use British spelling.'
      )
      modalBtn('Write 2 articles').click()
      await until(
        'bulk finished',
        () => document.querySelectorAll('.bulk-table tr.bulk-done').length === 2,
        40000
      )
      steps.bulkRows = [...document.querySelectorAll('.bulk-table tbody tr')].map((r) =>
        r.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80)
      )
      const runState = await window.mw.bulkState()
      const bulkInstructions = {
        run: runState.instructions,
        own: runState.items.map((i) => i.instructions ?? null),
        shown: document.querySelector('.run-instructions')?.textContent ?? '',
        marked: document.querySelectorAll('.bulk-table .own-instructions').length
      }
      steps.bulkInstructions = bulkInstructions
      if (runState.instructions !== 'Use British spelling.' || bulkInstructions.marked !== 1)
        throw new Error(`bulk instructions not used: ${JSON.stringify(bulkInstructions)}`)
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
      // the dialog opens on the format used last (Plain text, from the first steps)
      if (!segBtn('Plain text').classList.contains('on'))
        throw new Error('the export dialog did not remember the last format')
      const exported: string[] = []
      for (const [label, ext] of [
        ['Word', '.docx'],
        ['Web page', '.html'],
        ['Markdown', '.md'],
        ['Plain text', '.txt']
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
        () => getComputedStyle(document.querySelector('.article') as Element).fontSize === '18px'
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

      // the formatting bar and its shortcuts write Markdown underneath
      const fmt = (name: string): HTMLButtonElement =>
        document.querySelector(`.format-bar button[aria-label^="${name}"]`) as HTMLButtonElement
      const pressInArticle = (key: string): void => {
        document.querySelector('.article')?.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            ctrlKey: !IS_MAC,
            metaKey: IS_MAC,
            bubbles: true,
            cancelable: true
          })
        )
      }
      load('One two three.\n\nSecond paragraph.')
      c.setSelection(4, 7) // "two"
      fmt('Bold').click()
      await until('bold from the bar', () => c.getText().startsWith('One **two** three.'))
      pressInArticle('i')
      await until(
        'italic from Ctrl+I',
        () =>
          c.getText().startsWith('One ***two*** three.') ||
          c.getText().startsWith('One **_two_** three.')
      )
      fmt('Link').click()
      const linkInput = await until('link box', () =>
        document.querySelector<HTMLInputElement>('.link-box input')
      )
      setInput(linkInput, 'https://example.com/tea')
      button('Add link').click()
      await until('link added', () => c.getText().includes('](https://example.com/tea)'))
      setSelect(
        document.querySelector('.format-bar select[aria-label="Text style"]') as HTMLSelectElement,
        '2'
      )
      await until('heading from the bar', () => c.getText().startsWith('## One '))
      c.setSelection(c.getText().indexOf('Second') + 2, c.getText().indexOf('Second') + 2)
      fmt('Bulleted list').click()
      await until('list from the bar', () => c.getText().includes('\n\n- Second paragraph.'))
      fmt('Insert a table').click()
      await until('table from the bar', () => c.getText().includes('| --- | --- | --- |'))
      // Ctrl+E is Export, not code; Ctrl+Shift+X is strikethrough
      const beforeKeys = c.getText()
      pressInArticle('e')
      await until('export opened by Ctrl+E', () => modalHas('Export'))
      await closeModal()
      steps.ctrlEKeepsText = c.getText() === beforeKeys
      if (!steps.ctrlEKeepsText) throw new Error('Ctrl+E changed the article')
      steps.formatted = c.getText().split('\n\n').slice(0, 3)
      if (!c.getText().includes('- Second paragraph.\n\n| ')) {
        throw new Error('the table split the list')
      }
      for (let i = 0; i < 6; i++) c.undo()
      await until('formatting undone', () => c.getText().startsWith('One two three.'))
      steps.formatUndone = c.getText()

      // HTML in: the Paste button keeps the formatting of a web page, Word or Google Docs
      setDirty(false)
      await wait(50)
      // the clipboard is the computer's own: what was on it goes back afterwards
      const clipBefore = await window.mw.readClipboard()
      await window.mw.writeClipboard({
        html:
          '<meta charset="utf-8"><h2>From the web</h2><p>Some <b>bold</b> and ' +
          '<a href="https://example.com/x">a link</a>.</p>' +
          '<ul><li>One<ul><li>Inner</li></ul></li></ul><script>alert(1)</script>',
        text: 'From the web'
      })
      toolbarBtn('Paste').click()
      await until('HTML pasted', () => c.getText().startsWith('## From the web'))
      steps.htmlPasted = c.getText()
      if (
        steps.htmlPasted !==
        '## From the web\n\nSome **bold** and [a link](https://example.com/x).\n\n- One\n- Inner'
      )
        throw new Error('pasted HTML read wrongly')

      // the HTML and Markdown views: what is typed there reaches the article, and changes
      // made elsewhere show there
      const viewBtn = (name: string): HTMLButtonElement =>
        [...document.querySelectorAll<HTMLButtonElement>('.view-switch button')].find(
          (b) => b.textContent === name
        ) as HTMLButtonElement
      const sourceArea = (label: string): HTMLTextAreaElement | null =>
        document.querySelector<HTMLTextAreaElement>(`textarea.source[aria-label="${label}"]`)
      viewBtn('HTML').click()
      const htmlArea = await until('HTML view', () => sourceArea('Article HTML'))
      steps.htmlView = htmlArea.value.includes('<strong>bold</strong>')
      if (!steps.htmlView) throw new Error('the HTML view does not show the article')
      setArea(htmlArea, htmlArea.value.replace('<strong>bold</strong>', '<em>slanted</em>'))
      await until('HTML edit in the article', () => c.getText().includes('Some *slanted* and'))
      button('Copy HTML').click()
      await wait(200)
      steps.htmlCopied = (await window.mw.readClipboard()).text.includes('<em>slanted</em>')
      viewBtn('Markdown').click()
      const mdArea = await until('Markdown view', () => sourceArea('Article Markdown'))
      steps.markdownView = mdArea.value === c.getText()
      c.applyText(c.getText() + '\n\nAdded elsewhere.')
      await until('Markdown view follows', () => mdArea.value.endsWith('Added elsewhere.'))
      viewBtn('Formatted').click()
      await until('formatted again', () => document.querySelector('.format-bar'))

      // HTML out: Export's Copy formatted puts HTML and text on the clipboard
      pressInArticle('e')
      await until('export for copy', () => modalHas('Export'))
      ;[...document.querySelectorAll<HTMLButtonElement>('.modal [role="radio"]')]
        .find((b) => b.textContent === 'Word')
        ?.click()
      await until('copy formatted', () => button('Copy formatted')).then((b) => b.click())
      await until('copied note', () => modalHas('Copied with its formatting'))
      const clip = await window.mw.readClipboard()
      steps.copiedFormatted =
        clip.html.includes('<h2>From the web</h2>') && clip.text.includes('From the web')
      if (!steps.copiedFormatted) throw new Error('Copy formatted put the wrong clipboard')
      await closeModal()
      await window.mw.writeClipboard(clipBefore.html ? clipBefore : { text: clipBefore.text })

      // text spun by older versions comes in as its first option, and the writer is told
      loadOutside('A {big|large|{huge|vast}} dog \\{not a spin\\}.', 'Old spun text')
      await until('spun text flattened', () => c.getText() === 'A big dog {not a spin}.')
      steps.legacyFlattened = await until('flatten note', () =>
        document.querySelector('.toast')?.textContent?.includes('first option of each was kept')
      )
      loadText(SEO_ARTICLE, 'Untitled')
      setToast('')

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
        return { ok: true, steps }
      }

      // end states for screenshots of Rewrite article: with its parts (MW_END_TAB=rewrite), or
      // the form before the rewrite (MW_END_TAB=rewrite-form)
      if (endTab === 'rewrite' || endTab === 'rewrite-form') {
        tabButton('Synonyms').click()
        load(SEO_ARTICLE)
        c.setSelection(0, 0)
        toolbarBtn('Rewrite article').click()
        await until('rewrite dialog', () => modalHas('Rewrite article') && modalBtn('Rewrite'))
        if (endTab === 'rewrite-form') {
          // stop before the rewrite: the form with the custom instructions box
          await until('saved prompts', () =>
            document.querySelector('.modal select[aria-label="Saved prompts"]')
          )
          await wait(300)
          return { ok: true, steps }
        }
        modalBtn('Rewrite').click()
        await until('rewrite parts', () => document.querySelector('.rewrite-part'))
        await wait(300)
      }

      // end state for a screenshot of formatted text (MW_END_TAB=format)
      if (endTab === 'format' || endTab === 'html') {
        tabButton('Synonyms').click()
        load(
          [
            '# Brewing Herbal Tea',
            'Steep **chamomile** for *five minutes*, then read [our guide](https://example.com). Use `95°C` water, ~~not boiling~~.',
            '## What you need',
            '1. A teapot\n2. Dried herbs\n3. A timer',
            '| Herb | Minutes | Best for |\n| --- | --- | --- |\n| Chamomile | 5 | Sleep |\n| Peppermint | 7 | Digestion |',
            '![A cup of tea](missing-picture.jpg)'
          ].join('\n\n')
        )
        c.setSelection(9, 18)
        if (endTab === 'html') {
          ;[...document.querySelectorAll<HTMLButtonElement>('.view-switch button')]
            .find((b) => b.textContent === 'HTML')
            ?.click()
          await until('HTML view', () => document.querySelector('textarea.source'))
        }
        await wait(300)
        return { ok: true, steps }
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
        return { ok: true, steps }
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
        return { ok: true, steps }
      }

      // end states for screenshots of the AI dialogs (MW_END_TAB=ai-settings, ai-edit, ai-bulk, ai-brief, ai-wizard)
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
        } else if (endTab === 'ai-bulk') {
          toolbarBtn('Bulk').click()
          await until('bulk table', () => document.querySelector('.bulk-table'))
        } else if (endTab === 'ai-bulk-setup') {
          toolbarBtn('Bulk').click()
          await until('bulk window', () => modalBtn('New run') || modalBtn('Close'))
          modalBtn('New run')?.click()
          const kw = await until('keywords box', () =>
            document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Keywords"]')
          )
          setArea(
            kw,
            'keyword,instructions\nherbal tea benefits,Mention our tea shop in Leeds.\nhow to brew green tea,\nbest tea for sleep,'
          )
          setInput(
            document.querySelector('.modal textarea.instructions') as HTMLTextAreaElement,
            'Use British spelling.'
          )
          await until('own instructions counted', () => modalHas('1 with its own instructions'))
        } else if (endTab === 'ai-brief') {
          toolbarBtn('New article').click()
          await until('wizard', () => modalHas('Brief') && document.querySelector('.modal input'))
          setInput(document.querySelector('.modal input') as HTMLInputElement, 'herbal tea')
          const box = document.querySelector('.modal textarea.instructions')
          if (!(box instanceof HTMLTextAreaElement)) throw new Error('no instructions box')
          // a long master prompt, well past the old 2,000-character limit, must be kept whole
          const master =
            'Use British spelling. Write in the first person.' +
            '\n\n## Rule\nNever produce generic AI filler.'.repeat(450)
          setInput(box, master)
          if (box.value !== master) throw new Error(`instructions cut to ${box.value.length}`)
          // save it as a prompt, make it the default, and check a new wizard starts with it
          await until('save as', () => modalBtn('Save as…') && !modalBtn('Save as…').disabled)
          modalBtn('Save as…').click()
          const name = await until('name box', () =>
            document.querySelector<HTMLInputElement>(
              '.modal input[aria-label="Name for the saved prompt"]'
            )
          )
          setInput(name, 'British blog')
          modalBtn('Save').click()
          const defaultBox = await until('default box', () =>
            [...document.querySelectorAll<HTMLLabelElement>('.modal .saved-prompts label')]
              .find((l) => l.textContent?.includes('Default'))
              ?.querySelector('input')
          )
          defaultBox.click()
          await until('marked default', () =>
            [...document.querySelectorAll('.modal select[aria-label="Saved prompts"] option')].some(
              (o) => o.textContent === 'British blog (default)'
            )
          )
          await closeModal()
          toolbarBtn('New article').click()
          await until(
            'default filled in',
            () =>
              document.querySelector<HTMLTextAreaElement>('.modal textarea.instructions')?.value ===
              master
          )
          setInput(document.querySelector('.modal input') as HTMLInputElement, 'herbal tea')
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
        return { ok: true, steps }
      }

      if (endTab !== 'synonyms') {
        loading.current = true
        c.setText(SEO_ARTICLE)
        loading.current = false
        tabButton(endTab === 'geo' ? 'AI search' : endTab === 'seo' ? 'SEO' : 'Keywords').click()
        await until('final panel', () => document.querySelector('.score, .kw-card'))
        await wait(700)
        return { ok: true, steps }
      }

      // leave a tidy state for the screenshot
      tabButton('Synonyms').click()
      loading.current = true
      c.setText(
        'The quick brown fox will take care of the big dog. The big dog likes to receive visitors.\n\nEvery morning the fox helps the old farmer, and the farmer is happy to see the fox.'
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
      return { ok: true, steps }
    } catch (e) {
      return { ok: false, error: String(e), steps }
    }
  }
  useEffect(() => {
    if (new URLSearchParams(location.search).has('selftest')) {
      ;(window as unknown as { __mwTest: { run(): Promise<unknown> } }).__mwTest = {
        run: () => testHook.current()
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

  const openArticleRewrite = (): void => {
    if (needKey('rewrite the article')) return
    const full = ctrl.current?.getText() ?? ''
    if (!full.trim()) return flash('There is no text to rewrite yet.')
    setRewriteText(full)
    setModal('aiRewrite')
  }

  /** Put a kept version in the editor (undoable); Update then saves it as the article. */
  const openVersion = async (id: number): Promise<void> => {
    const c = ctrl.current
    const v = await window.mw.getVersion(id).catch(fail)
    if (!c || !v) return
    c.applyText(v.content, { from: 0, to: 0 })
    setDirty(true)
    flash(`Opened “${v.label}”. Undo with Ctrl+Z, or press Update to keep it as the article.`)
  }

  const keepVersion = async (): Promise<void> => {
    const c = ctrl.current
    if (!c || !articleId) return
    try {
      await window.mw.addVersion(articleId, 'Kept by hand', c.getText())
      await refreshVersions()
      flash('The article as it is now is kept under Versions.')
    } catch (e) {
      fail(e)
    }
  }

  /** Put the rewritten article in the editor, after keeping the original as a version. */
  const applyArticleRewrite = async (sent: string, next: string, parts: number): Promise<void> => {
    const c = ctrl.current
    if (!c) return
    if (c.getText() !== sent) {
      flash('The text changed while the AI was working, so nothing was replaced. Run it again.')
      return
    }
    let kept = ''
    if (articleId) {
      try {
        await window.mw.addVersion(articleId, 'Before AI rewrite', sent)
        await refreshVersions()
        kept = ' The original is kept under Versions in the library.'
      } catch (e) {
        fail(e)
      }
    }
    if (c.getText() !== sent) return flash('The text changed, so nothing was replaced.')
    c.applyText(next, { from: 0, to: 0 })
    setDirty(true)
    closeDialog()
    flash(`Rewrote ${parts} part${parts === 1 ? '' : 's'} of the article. Undo with Ctrl+Z.${kept}`)
  }

  const openAiEdit = (): void => {
    if (needKey('use AI edit')) return
    const c = ctrl.current
    if (!c) return
    const sel = c.getSelection()
    // nothing selected: rewrite the whole article instead
    if (sel.from === sel.to) return openArticleRewrite()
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
        sentence: sentence ? full.slice(sentence.from, sentence.to) : word,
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
    const article = text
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
    ctrl.current?.focus()
  }

  // ------------------------------------------------- menu bar, shortcuts, settings

  /** the last command started from the keyboard, to recognise the menu's echo of it */
  const lastKeyCommand = useRef<{ command: AppCommand; at: number } | null>(null)
  const runCommand = (command: AppCommand): void => {
    const show = (m: ModalName): void => {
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
      case 'rewrite':
        return openArticleRewrite()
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
    toggleSpell: () => setSpell((v) => !v),
    image: openImages,
    keywords: () => setModal('keywords'),
    toggleLibrary: () => setShowLibrary((v) => !v),
    aiEdit: openAiEdit,
    aiRewrite: openArticleRewrite,
    newArticle: () => setModal('wizard'),
    formats: () => setModal('formats'),
    research: () => setModal('research'),
    bulk: () => setModal('bulk'),
    aiSettings: () => openAiSettings(),
    paidChecks: () => openChecksSettings()
  }

  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <Toolbar spell={spell} showLibrary={showLibrary} aiReady={aiReady} actions={toolbarActions} />
      <div className="main">
        {showLibrary && (
          <LibraryPanel
            projects={projects}
            projectId={projectId}
            articles={articles}
            articleId={articleId}
            versions={versions}
            onOpenVersion={(id) => void openVersion(id)}
            onKeepVersion={() => void keepVersion()}
            onDeleteVersion={(id) =>
              void window.mw.deleteVersion(id).then(refreshVersions).catch(fail)
            }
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
                  `Delete the project “${projectName}” with all its articles and Keep exact words?`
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

        <div className="editor-pane">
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
              words={checks.words}
              highlight={kwHighlight}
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
              onJump={jumpTo}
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
              onJump={jumpTo}
            />
          )}
          {tab === 'quality' && checks && (
            <QualityPanel
              checks={checks}
              title={title}
              articleId={articleId}
              projectId={projectId}
              status={checksStatus}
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
              onReplace={replaceWord}
              ai={aiSynonymState}
            />
          )}
        </div>
      </div>

      <StatusBar
        words={words}
        fileName={fileName}
        dirty={dirty}
        aiSpend={
          aiStatus?.ready
            ? { spent: aiStatus.usage.costUsd, limit: aiStatus.settings.monthlyLimitUsd }
            : null
        }
      />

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

      {modal === 'export' && (
        <ExportDialog
          text={text}
          title={title}
          meta={meta}
          initialFormat={appSettings.exportFormat}
          onFormat={(f) => {
            setAppSettings((a) => ({ ...a, exportFormat: f }))
            void window.mw.saveAppSettings({ exportFormat: f }).catch(fail)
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
      {modal === 'aiRewrite' && (
        <ArticleRewriteDialog
          text={rewriteText}
          projectId={projectId}
          saved={articleId !== null}
          status={aiStatus}
          onApply={(sent, next, parts) => void applyArticleRewrite(sent, next, parts)}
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

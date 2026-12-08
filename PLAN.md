# MagicWords — Final Build Plan

_Last updated: 2026-12-08_

## Status

**All six phases (steps 1-24), Phase 7 (article formats), pictures and Phase 8 (spinning removed): done, with the notes below.** 501 unit tests pass. The Windows
installer (`release/MagicWords-Setup-0.2.1.exe`, 147 MB, unsigned) builds, and the packaged app
passes a headless end-to-end self-test that drives the real UI: the editor, the AI scenario and
the paid-check scenario against local stand-ins for Anthropic, Copyscape, Originality.ai and
GPTZero, and the Phase 6 screens (`npm run selftest -- release/win-unpacked/MagicWords.exe`).
Next: try the installer by hand, push the repo to GitHub so CI builds the Mac and Linux
installers, and run one live smoke test per paid service.

**Phases 4 and 5 were never run against the real services.** No keys were available, so everything
was verified against local fakes (`scripts/fakeAnthropic.mjs`, `scripts/fakeChecks.mjs`) built from
each service's own documentation, which also refuse what the real services refuse. Not yet
confirmed live: real replies and costs, how Copyscape formats the matched text, and the quality of
Claude's answers. One live smoke test per service with your keys is the first thing to do before
relying on them.

| Note                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Thesaurus is built from **WordNet 3.1 only** for now. Project Gutenberg (Moby's host) was down; the build script picks up `.cache/moby/mthesaur.txt` automatically when present.                                                                                                                 |
| Vitest runs with `pool: 'vmForks'`: the default pools crash on this machine's Node 24 with "reading 'config'". TypeScript is pinned to 6.0 because typescript-eslint does not support 7 yet.                                                                                                     |
| The GitHub Actions workflow (`.github/workflows/build.yml`) is written but **has not run yet**: only Windows packaging was verified locally. Mac/Linux builds are untested until the repo is on GitHub.                                                                                          |
| Old Word 97-2003 **.doc** import (word-extractor) is wired up but **untested**: no sample file was available. .docx, .rtf and text files are tested.                                                                                                                                             |
| Drag-and-drop of files onto the window and the native open/save dialogs cannot be automated; they need a manual try-out.                                                                                                                                                                         |
| `npm audit` reports issues only inside electron-builder's build-time tools (minimatch, tar). Nothing from them ships in the app; the suggested fix is a breaking downgrade, so it was not applied.                                                                                               |
| State management is plain React state, not Zustand as the plan first said; it has not been needed yet.                                                                                                                                                                                           |
| **Articles use Markdown conventions** (`# Title`, `## Heading`, `- list`, `[link](url)`, `![alt](url)`) so the SEO checks can read the structure. Page details (title tag, description, author, dates) are stored with a **library** article; a file opened from disk starts with empty details. |
| The checks look at the text exactly as it is in the editor, so "Show" always jumps to the right place.                                                                                                                                                                                           |
| Keyword density = uses / words (the usual definition): ok 0.5-3%, "too many" above 3%, "stuffing" above 4.5%. Thresholds are rule-of-thumb values from common SEO guidance, tuned on two test articles; they are not Google rules.                                                               |
| AI rewrites keep the **Keep exact** words (formerly "protected words") as exact phrases: a rewrite that drops one is sent back once with the reason, then refused.                                                                                                                               |
| The local uniqueness check compares only texts it is given (the original, the project's saved articles, the other articles of a bulk run). It cannot see the web: that is the paid plagiarism check in Phase 5.                                                                                  |
| Syllable counts and passive-voice detection are heuristics: close, not exact. The AI-search tab is labelled as good practice, not a guarantee of being cited.                                                                                                                                    |

### Phase 10 results: custom instructions for the AI (2026-12-08)

The writer can give the AI their own instructions when it writes or rewrites an article.

| Part          | What changed                                                                                                                                                                                                                                                                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prompts       | `instructionsRule` in `src/core/ai/prompts.ts` adds the text as a USER INSTRUCTIONS block to the titles, outline, draft, meta and edit prompts, before the reply-format line. It is added, never a replacement, so the JSON replies and section headings still work. In the draft it sits in the cached block. |
| Limits        | None on length (since 0.2.1; 0.2.0 cut at 2,000 characters). The main process only checks that it is text (`aiIpc.ts`, the general 50 MB cap). Cost estimates count the extra prompt text (`ArticlePlan.extraInputTokens`), and past 2,000 characters the box shows its size in tokens.                        |
| Saved prompts | `src/main/savedPrompts.ts`, one JSON value in the settings table: names unique ignoring case, at most 100, one optional default. Shared UI `src/renderer/components/InstructionsField.tsx`; the default fills in once per dialog.                                                                              |
| Where         | New article (Brief step), Rewrite article (every part), Bulk (the run, plus an `instructions`/`prompt` CSV column added after the run's; rows with their own are marked ✎, and the run shows its instructions).                                                                                                |
| Self-test     | The bulk step uses run and row instructions and checks the run's state; end states `ai-brief` (saves a prompt, makes it the default, reopens the wizard), `ai-bulk-setup`, `rewrite-form`.                                                                                                                     |
| Not done      | Not tried against a live AI service. The instructions used are not stored with each saved article.                                                                                                                                                                                                             |

### Phase 9 results: a formatted editor (2026-12-08)

The editor shows the article formatted (headings, bold, lists, tables, pictures) instead of Markdown code. **The article is still kept as Markdown underneath**: saving, the checks, the AI, versions and the exporters are unchanged, and every position the app works with (spelling, keyword marks, "show", AI edits) is a Markdown offset.

| Part                | What changed                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editor              | TipTap 3 (ProseMirror) replaces CodeMirror 6 (`src/renderer/editor/wysiwyg.ts`). The document can hold exactly what the Markdown can (`src/core/doc/extensions.ts`): headings, paragraphs with line breaks, one-level lists, tables of one paragraph per cell, code blocks, pictures, and bold, italic, strike, code and link.                                              |
| Markdown ↔ document | `src/core/doc/convert.ts` reads Markdown with the export's own reader and writes it back with a position map (`posMap.ts`); every line is read back to check it, with backslash escapes where needed. The Markdown readers now understand backslash escapes (`\*`, `\#`, `\|`). Fuzzed with random documents (`FUZZ_SEED`, `FUZZ_N`).                                       |
| Formatting bar      | Text style, bold, italic, strike, code, link (`Ctrl+K`), lists, tables (rows and columns), Clear. Strike is `Ctrl+Shift+X` and code `` Ctrl+` `` because `Ctrl+E` and `Ctrl+Shift+S` are the app's.                                                                                                                                                                         |
| HTML in             | `src/core/doc/html.ts` tidies HTML from web pages, Word (its `mso-list` paragraphs become lists) and Google Docs: scripts, menus and hidden parts go, nested lists are flattened, merged table cells split. Used for paste, the Paste button, and opening .docx (mammoth HTML; pictures saved to the Images folder) and .html files. Plain text pasted is read as Markdown. |
| HTML out            | A Formatted / Markdown / HTML switch: the source views can be edited and copied. Export has **Copy formatted** (HTML and plain text on the clipboard).                                                                                                                                                                                                                      |
| Before and after    | AI edit and Rewrite article compare the articles as they read (`src/core/text/formattedDiff.ts`): both sides drawn formatted, changed words marked, Markdown marks never counted. A selection that starts a heading or list item and runs on takes in its `## ` / `- ` mark.                                                                                                |
| Not done            | Pasted pictures held inside the HTML itself (data: addresses) are left out. Pasting from real Word and Google Docs was tested with copies of their clipboard HTML, not the programs. The tutorial video still shows the old editor.                                                                                                                                         |

### Phase 8 results: writing and rewriting, spinning removed (2026-12-08)

MagicWords is now a tool for writing and rewriting articles, whether the AI wrote them or they were pasted in. Spinning was removed. **The spin features described in the Phase 1-4 sections below no longer exist**; those sections are kept as a record of what was built.

| Part            | What changed                                                                                                                                                                                                                                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rewrite article | New (`Ctrl+R`, toolbar, or AI edit with nothing selected). The AI rewrites the whole article in parts of about 500 words; each part has its diff and a "Use this part" box, the dialog shows how much of the wording is new, and a part that fails keeps its original text and says why (`src/core/ai/rewrite.ts`, `ArticleRewriteDialog.tsx`).    |
| Versions        | Library articles keep up to 30 versions. Rewrite article saves "Before AI rewrite"; **Keep now** saves the current text; a version can be opened or deleted from the library panel.                                                                                                                                                                |
| Removed         | Spin colouring, Fast spin, F1 popup, Remove spins, Replace all, Rewrite preview, Mass rewrite, Combine articles, CSV templates, Tokens, My synonyms, AI spin, AI phrases, `[spin]` export, sample-version checks and keyword survival. Code: `src/core/spintax`, `src/core/tokens`, `src/main/massRewrite.ts`, `src/core/ai/spinPlan.ts`.          |
| Kept, changed   | The Synonyms tab replaces the word in place (click a synonym). Protected words are now called **Keep exact**. The format templates are plain text, with a writing tip instead of a spinning tip. The Local page format stays.                                                                                                                      |
| Old data        | `src/core/text/legacySpintax.ts` turns spintax such as {big or large} into its first option. Opened files and pasted text are flattened as they come in; library articles are flattened once at startup (setting `spintax_flattened`) and keep the spun text as a version. The `tokens` and `custom_synonyms` tables stay in the database, unused. |
| Not done        | The tutorial video (built 2026-12-07) still shows spinning and would need a new cut.                                                                                                                                                                                                                                                               |

### Phase 7 results: article formats (added 2026-12-05)

Five article formats: how-to guide, list article, explainer, comparison or review, and local service page. One list in `src/core/formats.ts` drives all three uses:

| Part              | Delivered                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Starter templates | **Formats** toolbar button and **File → New from a format…**: pick a format, fill its fields, preview it, open it in the editor. Each template is valid spintax with `[placeholders]` that the CSV template can fill (for example `[city]`) and a spinning tip.                                                                                              |
| Claude            | `Brief.format` adds the format's title, outline and introduction rules to the prompts and sets the number of sections (`formatSections`). It is available in the wizard, as a bulk-run default and as a `format` column in a bulk CSV (which accepts the id or plain words such as "how-to", "list" or "review"). With no format, the prompts are unchanged. |
| Checks            | `PageMeta.format` is saved with library articles and set in Page details. `src/core/seo/formatCheck.ts` adds 2-4 warn-level checks to the SEO report for the chosen format: numbered and ordered steps, a list count that matches the title, a definition first, a comparison table, the verdict, areas served, prices and contact details.                  |
| Tests             | `tests/formats.test.ts` (19 tests): every template passes its own checks, and the prompts, bulk column, storage and menu are covered. Self-test step 28 drives the picker, then checks the format checks on the SEO tab and the hand-off to the wizard. Screenshot: `MW_END_TAB=formats`.                                                                    |

Not done: the format is stored only with **library** articles, not in .txt files; the Claude format rules were tested only against the fake server; and HowTo JSON-LD was left out because Google no longer shows HowTo rich results.

### Phase 6 results

| Step | Delivered                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24   | **Export** (`Ctrl+E`): Word (.docx with real headings, numbered and bulleted lists, links and tables), web page (with the title tag, description and author from Page details), Markdown, plain text (Markdown marks removed) and `[spin]` tags. With spins, choose a rewritten version, the original wording or the spintax; a preview shows the result. Only http(s) and mailto links are kept                                                                             |
|      | **Settings** (`Ctrl+,`): theme (system, light, dark: also colours native dialogs), editor text size, data folder, error log. **About / Licences**: version and system details, and the licence of WordNet and of all 82 open-source packages inside the app (`npm run build:licenses`). **Keyboard shortcuts** screen (`Ctrl+/`). A **menu bar** (File, Edit, Tools, View, Help) replaces Electron's default one, which had Reload: that would have thrown away unsaved work |
|      | **Branding**: an app icon (`build/icon.svg`: spin braces around a sparkle) used for the installer, the window and the About screen; the window title shows the file name and • when unsaved                                                                                                                                                                                                                                                                                  |
|      | **Installers**: Windows NSIS, built locally (set up to offer a choice of folder, add Start menu and desktop shortcuts, and keep your data on uninstall); macOS dmg (Intel and Apple Silicon) and Linux AppImage/deb configured for CI                                                                                                                                                                                                                                        |
|      | **Licence-key slot** and **auto-update** (electron-updater) built and unit-tested, both switched off in `src/main/release.ts`; the Settings screen says so                                                                                                                                                                                                                                                                                                                   |
|      | **Error log** (`logs/magicwords.log` in the data folder, 1 MB then rotated): errors from the background process, the window and failed requests, with keys blanked. A crash screen offers to reload instead of leaving a blank window                                                                                                                                                                                                                                        |

| Phase 6 note                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The installer was built and the packaged app tested, but the installer itself was not run (installing changes this computer: run it by hand). Mac and Linux installers are untested until CI runs. None are code-signed, so SmartScreen and Gatekeeper will warn. |
| Licensing has no shop behind it: a `LicenceProvider` for the chosen shop (Lemon Squeezy, Keygen, Gumroad) has to be written before switching it on. Updates need a `publish` target in `electron-builder.yml`; neither has been tried against a real service.     |
| Menu shortcuts are handled by the page on Windows and Linux. macOS always runs menu shortcuts itself, so the page ignores a menu command that repeats a key it just handled; untested on a Mac.                                                                   |
| Word export: pictures are embedded when they can be fetched (PNG, JPEG, GIF; a "[Image: …]" note marks any other); a link inside a table cell is kept, nested lists are flattened to one level.                                                                   |
| Four packages ship no licence file (isarray, lazy-val, saxes, standardwebhooks); the Licences screen gives their licence name from package.json.                                                                                                                  |
| The self-test's screenshot sometimes returns an old frame of its hidden window (it now records what the page held at that moment); the checks themselves are not affected.                                                                                        |

### Phase 4 results

| Step | Delivered                                                                                                                                                                                                                                                                                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15   | **AI settings**: your Anthropic key stored encrypted by the OS (Electron safeStorage; never plaintext, the window only sees the last 4 characters), connection test, quality and fast model, **monthly spending limit** enforced before every request, usage report, "AI $x this month" in the status bar                                                                                    |
| 16   | **AI edit** (paraphrase, simplify, expand, shorten, tone...) with a before/after word diff, protected-word guard and one automatic retry. **AI spin**: Claude only proposes alternatives for exact phrases; our code places them, so the original wording stays first and protected words, headings, links and existing spins are never touched. **Fit this sentence** in the Synonyms panel |
| 17   | **New article wizard**: brief, 5 titles, outline, cost estimate, section-by-section drafting (resumable, stop button), meta title/description, opens in the editor                                                                                                                                                                                                                           |
| 18   | **Keyword research** (Claude-only, no volume numbers: ideas, intent, questions) that adds to the project's keywords                                                                                                                                                                                                                                                                          |
| 19   | **Claude review** in the AI-search tab: finds specific weak spots and quotes the passage; fixes apply only if the text is unchanged                                                                                                                                                                                                                                                          |
| 20   | **Bulk generator**: up to 50 articles per run, free checks run automatically and flag weak or too-similar articles, paid checks off, pause/resume/cancel/retry failed, auto-retry with backoff, budget stop, each article saved to the library                                                                                                                                               |

| Phase 4 note                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prices in `src/core/ai/models.ts` are as of **2026-11-03**; the cost shown is an estimate (low / expected / high) before a request and the real figure from the response afterwards. Update the table when prices change.                                                            |
| Requests never send temperature, thinking, forced tool choice or prefill (the API rejects them); structured replies are validated by strict parsers with one retry that tells the model what was wrong. Refusal fallbacks are used only on models that support them (not Haiku).     |
| On Linux without a keyring, safeStorage is unavailable: the key is kept for the session only and the app says so. Untested on a real Linux/Mac machine.                                                                                                                              |
| The self-test only follows `MW_AI_BASE_URL` when `MW_SELFTEST=1`, so the redirect to the fake cannot be used in normal runs.                                                                                                                                                         |
| One headless self-test run once failed without a recorded cause; 10 full reruns plus 6 more with screenshots all passed, so it is unexplained. A timing-based diff test was flaky under load: the diff now compares integers (several times faster) and the test limit was loosened. |

### Phase 5 results

| Step          | Delivered                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 21            | **Web plagiarism check** in the new **Quality** tab: Copyscape (default) or Originality.ai, one interface, the cost estimate shown before the Run button, matching pages with the matched wording highlighted in your text. Copyscape's free **test mode** is a setting (it checks a sample page, and the app says so). A per-check spend limit is sent to Copyscape |
| 22            | **AI-detection check**: Originality.ai or GPTZero, per-sentence flags, always labelled "a guide that can be wrong", and a "How to improve it" list per flagged sentence (add specifics, your own experience, examples, sources). No "pass the detector" or humanizer feature                                                                                         |
| 23            | **Quality Report**: SEO, AI search, keywords, readability, local uniqueness (against the project's other saved articles), web plagiarism and AI detection in one score. Checks that were not run are left out instead of counting against the article. Saved as a web page or PDF, and a snapshot is kept with the library article                                   |
| 20 (extended) | **Bulk generator** can run the paid checks on every article, off by default, opt-in per run with the cost shown first; results become columns and flags and are saved with each article                                                                                                                                                                              |

| Phase 5 note                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GPTZero has no plagiarism endpoint** in its API reference, so it is AI detection only (the plan had listed it for both).                                                                                                                                                                                                                                                                                                                                                    |
| Formats were taken from the official docs: Copyscape's API guide, Originality.ai's API v3 reference (`POST /api/v3/scan`, `GET /api/v3/account/balance`) and GPTZero's API reference (`POST /v2/predict/text`, `GET /v3/usage-stats`). The Originality.ai docs only come through as raw JSON, and GPTZero's per-sentence fields were read from its reference page.                                                                                                            |
| **Costs.** Copyscape's price for the search itself (3c for 200 words, 1c per further 100) is published, but **the price of its full comparisons is not**, so the estimate says "or a little more" and the real cost is shown afterwards (the spend limit protects you). Originality.ai: the estimate uses 1 credit per 100 words, which comes from third-party sources, not its docs. GPTZero does not publish a per-word price, so the estimate says so instead of guessing. |
| Copyscape's matched-text field is not described in its guide, so highlighting is **best effort**: pieces that cannot be found in your text are skipped. Originality.ai quotes the article phrases exactly, so those highlight reliably.                                                                                                                                                                                                                                       |
| A paid request is **never retried automatically** (a reply lost after the service charged would be charged again), and a key never appears in an error message even though Copyscape wants it in the URL. Originality.ai scans are sent with `storeScan: false` so the article is not kept there.                                                                                                                                                                             |
| AI-detection thresholds: Originality.ai sentences at 0.5 or more count as flagged; GPTZero's own highlight flag is used. The report scores detection as 100 minus the share of flagged sentences and gives it a small weight.                                                                                                                                                                                                                                                 |
| Minimum sizes are MagicWords' own guards: 15 words for plagiarism, 50 for AI detection.                                                                                                                                                                                                                                                                                                                                                                                       |
| The headless screenshot of a hidden window is sometimes a stale frame (about one capture in three); the scenario itself passes every time.                                                                                                                                                                                                                                                                                                                                    |

### Pictures (added 2026-12-07)

| Item                     | Delivered                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Toolbar **Image** dialog | Unsplash and Pexels search with the user's free keys (encrypted like the others), alt text, the credit line each site asks for, Unsplash's "photo used" call; AI pictures from OpenAI (GPT Image 1, 1 mini) or Google (Gemini 2.5 Flash Image), described from the text by the writing AI, priced first and counted in the monthly AI limit, saved to Documents/MagicWords/Images on insert |
| Export                   | Word embeds the pictures; web page and Markdown copy local pictures to `<name>-images/` next to the file                                                                                                                                                                                                                                                                                    |
| Fix found on the way     | Fast spin and Apply tokens could change words inside link and picture addresses; they now skip them                                                                                                                                                                                                                                                                                         |
| Fix found on the way     | The Export dialog froze for about 5 s the first time it opened in a session: Electron's first localStorage read blocks. The last format is now kept in the app settings. This was also the self-test's occasional "export formats" failure                                                                                                                                                  |
| Not yet tried            | The real Unsplash, Pexels, OpenAI image and Gemini image services, with real keys (the request formats come from their documentation; the self-test uses stand-ins). The image prices in `src/core/images/ai.ts` should be checked against the providers' pricing pages                                                                                                                     |

### Phase 2 results

| Step | Delivered                                                                                                                                                                                                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 6    | CodeMirror editor with nesting-colour spins and error marks, synonyms panel grouped by meaning, own alternatives (also saved to My synonyms), Replace all, Use/Save token, Unspin, live words / % rewritten / spins / versions |
| 7    | Fast spin: highlights words and phrases (up to 4 words), Tab / Shift+Tab, F1 spin window, click chips to add or remove, Remove-spins mode (click = whole spin, Ctrl+click = one option)                                        |
| 8    | Rewrite preview, mass rewrite (1-10,000, file-name pattern, progress, cancel, never overwrites), save text, export with `[spin]` tags and convert back                                                                         |
| 9    | Combine articles paragraph by paragraph, CSV templates (Create sets / Rewrite N, preview, missing-column warnings)                                                                                                             |
| 10   | Open .txt .md .spin .rtf .docx .doc, paste, drag and drop, recent files, library (projects, articles), protected words, spell check with suggestions and Add to dictionary, tokens and custom synonyms managers                |

### Phase 3 results

| Step | Delivered                                                                                                                                                                                                                                                                                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 11   | **Keywords tab**: one main keyword and any number of secondary ones per project; uses, density and a status for each; placement (title, first 100 words, headings, last paragraph, title tag, meta description); "kept in N% of versions"; highlighting in the editor                                                                                        |
| 12   | Mass rewrite keeps keywords in every version, can require a **minimum difference from the original**, can compare with the project's **saved articles**, and reports how different the versions are (average, too-similar, alike pairs). The Rewrite preview shows % new and highlights sentences copied from the original                                   |
| 13   | **SEO tab**: 0-100 score and about 20 checks (title and description length, H1, heading order, keyword placement and density, length, readability, sentence and paragraph length, passive voice, overused words, links, image alt text, leftover placeholders), each with a fix hint and a "show" button; **Page details** form with a search-result preview |
| 14   | **AI search tab**: 0-100 score for direct opening, question headings, FAQ, definition, lists/tables, sourced statistics, author and date, self-contained paragraphs, descriptive headings; **Article** and **FAQPage** JSON-LD to copy or save                                                                                                               |

MagicWords is a cross-platform desktop app (Windows, macOS, Linux) for writing and rewriting articles, whether an AI wrote them or they were pasted in. It started as a rebuild of Magic Article Rewriter (MAR) with keyword tools, AI writing with Claude, SEO and AI-search checks, plagiarism checks and AI detection added; spinning was removed in Phase 8.

---

## 1. Decisions

| Topic                    | Decision                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Platform                 | Electron. Windows, macOS and Linux                                                                                                                                       |
| Use                      | Own use now, to be sold later. Licence-key slot built in, data with clean licences only                                                                                  |
| AI                       | Claude via the Anthropic API. Each user brings their own key                                                                                                             |
| Keyword research         | Claude only in v1. DataForSEO volume data later                                                                                                                          |
| WordPress publishing     | Later, not in v1                                                                                                                                                         |
| Bulk generation          | Max **50 articles per run**                                                                                                                                              |
| Plagiarism (web)         | **Copyscape** by default. **Originality.ai** and **GPTZero** available as options                                                                                        |
| AI detection             | **Originality.ai** or **GPTZero**, the user picks one                                                                                                                    |
| Paid checks in bulk runs | **Off by default.** Turned on per run, with a cost estimate shown first                                                                                                  |
| MAR assets               | Not reused. MAR's encrypted synonym database, token file, code and branding are not copied. Importers accept MAR-format token and custom-synonym files the user supplies |

---

## 2. Tech stack

| Part        | Choice                                                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App shell   | Electron + TypeScript, built with **electron-vite**, packaged with **electron-builder**                                                                                                  |
| UI          | React, with Zustand for state                                                                                                                                                            |
| Editor      | **TipTap 3 (ProseMirror)**, showing the article formatted over Markdown kept underneath (was CodeMirror 6 until Phase 9)                                                                 |
| Database    | SQLite via **better-sqlite3** (runs in the main process)                                                                                                                                 |
| File import | mammoth (.docx, as HTML with pictures), word-extractor (.doc), RTF parser, .html pages, papaparse (CSV)                                                                                  |
| File export | docx (npm), HTML, Markdown, TXT                                                                                                                                                          |
| Spell check | nspell + the open-source en_US Hunspell dictionary                                                                                                                                       |
| AI          | `@anthropic-ai/sdk`, called only from the main process. Key encrypted with Electron `safeStorage`                                                                                        |
| AI models   | Choosable in Settings. Defaults: **claude-sonnet-5-5** for writing, **claude-haiku-5-5** for fast synonym and keyword suggestions, **claude-opus-5-5** as an option for the best quality |
| Testing     | Vitest (core logic), Playwright for Electron (end-to-end smoke tests)                                                                                                                    |
| CI/CD       | GitHub Actions builds for Windows (NSIS), macOS (DMG) and Linux (AppImage/deb)                                                                                                           |
| Updates     | electron-updater (enabled when selling)                                                                                                                                                  |

### Architecture

```
magicwords/
├─ src/
│  ├─ core/          # Pure TS, no Electron: spintax, tokens, keyword analysis,
│  │                 #   SEO/GEO rules, readability, similarity, templates
│  ├─ main/          # Electron main process: DB, file I/O, AI client,
│  │                 #   external check providers, secure key storage, IPC handlers
│  ├─ preload/       # Typed, minimal IPC bridge (contextIsolation on, no nodeIntegration)
│  └─ renderer/      # React UI: editor, panels, wizards, reports
├─ resources/        # Thesaurus DB, dictionaries, icons, licence notices
├─ scripts/          # Build-time: WordNet + Moby → SQLite thesaurus
└─ tests/
```

**Security rules:** API keys never reach the renderer. All network calls go through the main process. Strict CSP. No remote content is loaded into the app window.

---

## 3. Data and licences

| Data                         | Source                                                                   | Licence                                                  |
| ---------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------- |
| Synonyms, grouped by meaning | Princeton **WordNet 3.1**                                                | WordNet licence: commercial use allowed, notice required |
| Broader synonyms             | **Moby Thesaurus II**                                                    | Public domain                                            |
| Spelling dictionary          | SCOWL / Hunspell en_US                                                   | Permissive (notice required)                             |
| Tokens / custom synonyms     | Created by the user, or imported from MAR-format files the user supplies | User's own data                                          |

All notices appear on the **About → Licences** screen.

---

## 4. Build phases

Each step ends with tests passing and a working build.

### Phase 1: Foundation

1. **Project skeleton:** electron-vite + React + TS, lint/format, Vitest, GitHub Actions builds for all 3 OSes, app icon placeholder.
2. **Spintax engine (`core`):** parse nested `{a|b|{c|d}}`; generate versions with a seed so results can be repeated; count possible versions; convert to and from `[spin]…[/spin]`; strip spins; check for unbalanced braces with error positions; respect protected keywords.
3. **Thesaurus database:** a build script turns WordNet + Moby into an SQLite file grouped by meaning. Lookups by word, multi-word phrase and word form (helps → help, ran → run). Separate user table for custom synonyms with import/export/clear.
4. **Tokens:** add, edit and delete saved spins. Apply one token, or "apply all" using longest-match phrase matching. Import/export in MAR's `phrase|alt|alt` format.
5. **Projects and library:** projects hold articles, versions, keywords, protected words and settings. Protected keywords at two levels: global and per project.

### Phase 2: Editor (matches the original)

6. **Main editor:** colour-coded spintax, toolbar, synonyms side panel grouped by meaning, typing your own alternative, Replace All, live word count and % rewritten, paste from the clipboard.
7. **Fast spin mode:** highlight every word and phrase that has alternatives. Tab/Shift+Tab to move, F1 for the spin popup, click to toggle a synonym, Ctrl+click to remove a spin, remove-spin mode.
8. **Rewrite and export:** single rewrite with preview. Mass rewrite: number of articles, output folder, file-name pattern, progress bar, cancel. Save spintax. Export with `[spin]` tags.
9. **Combine articles and CSV templates:** combine articles paragraph by paragraph into spintax. CSV templates with `[column]` placeholders (`;` or `,` delimiter), with **Create sets** (one article per row) and **Rewrite N** (random rows).
10. **File input/output and spell check:** open .txt/.doc/.docx/.rtf, drag and drop, recent files, inline spell check with suggestions and "add to dictionary".

### Phase 3: Keywords and free checks (all run on your computer)

11. **Target keywords panel:** main and secondary keywords, with count, density, placement (title, first 100 words, headings, last paragraph) and warnings for too few or too many.
12. **Keyword checks on mass rewrite and local uniqueness:** every version must keep the target keywords and protected words. Versions that don't are fixed or rejected. Similarity is measured with overlapping word sequences (shingles), comparing each version to the original, to the other versions and to the project library. Too-similar sentences are flagged.
13. **SEO check:**
    - Title ≤ ~60 characters, containing the keyword
    - Meta description 140–160 characters
    - One H1 matching the title, no skipped heading levels
    - Keyword in the first paragraph and in headings
    - Length target
    - Flesch reading ease
    - Paragraph and sentence length
    - Overused words, passive voice
    - Placeholder checks for links and image alt text

    Gives a 0–100 score, with a "Fix it" hint for each failed item.

14. **AI-search (GEO/AEO) check, local rules:**
    - The intro answers the question directly
    - Question-style headings
    - FAQ section
    - Short definitions
    - Lists and tables
    - Statistics with a source
    - Author and date line
    - Paragraphs that can be quoted on their own

    Exports **Article** and **FAQPage** schema code (JSON-LD). Shown as good practice, not a guarantee of being cited.

### Phase 4: AI (Claude)

15. **AI groundwork:**
    - Settings: API key (encrypted), choice of model, usage and cost tracking per project, a monthly spending limit.
    - Streaming, retries on errors.
    - Prompt caching for long reused instructions.
16. **AI editing:** synonyms that fit the sentence; paraphrase, simplify, expand, shorten, change tone; turn a selection or a whole article into spintax at a chosen strength. Protected keywords are always kept. Every change is shown as a before/after comparison to accept or reject.
17. **New Article wizard:** keyword(s), audience, tone and length → pick from 5 titles → edit the outline (headings and key points) → section-by-section draft, streaming in → meta title, meta description and FAQ → opens in the editor and runs the SEO and AI-search checks.
18. **Keyword research:** seed keyword → ideas, groups by topic, search intent, question keywords, related terms. Click a term to add it to the target list or insert it.
19. **Claude review for AI search:** finds answer-first problems, statements that can't be quoted on their own, and gaps in the topic. Suggests rewrites of weak sections.
20. **Bulk generator:**
    - Takes a keyword list or CSV, **max 50 per run**.
    - Shows a cost estimate before starting.
    - Queue with pause, resume and retry.
    - The free checks run on every article automatically, and failing articles are flagged.
    - Paid checks are off by default and can be turned on per run, with their cost added to the estimate.

### Phase 5: Paid checks (your own keys)

21. **Web plagiarism check:**
    - Providers: **Copyscape (default)**, Originality.ai and GPTZero (options).
    - A common interface for all providers, a cost estimate before each check, and results showing the matching web pages and the matched text highlighted.
    - Copyscape's free test mode is used for development.
22. **AI-detection check:** providers are Originality.ai and GPTZero. Shows a score per sentence or paragraph, clearly labelled as a guide that can be wrong. No "pass the detector" or humanizer feature. Flagged parts link to improvement suggestions: add specifics, your own experience, examples and sources.
23. **Quality Report:** one panel combining SEO, AI search, keywords, readability, local uniqueness, web plagiarism and AI detection into an overall score. Saved with each article version and exportable to HTML/PDF.

### Phase 6: Ship

24. **Polish and packaging:**
    - Export to .docx/HTML/Markdown/TXT.
    - Settings, dark/light theme, keyboard shortcuts screen, final MagicWords branding.
    - Installers for all 3 OSes.
    - Licence-key check slot, turned off for now.
    - Auto-update (off until selling).
    - About/Licences screen, crash/error log.

### Later (after v1)

- WordPress publishing (REST API + application passwords, posted as drafts)
- DataForSEO search volume and keyword difficulty
- Licensing (Lemon Squeezy / Keygen / Gumroad), code signing (Apple Developer + Windows certificate)
- Thesaurus and spell check in more languages

### Tutorial video (built 2026-12-07; it shows spinning and needs a new cut)

A step-by-step video of MagicWords from start to finish, narrated by a female voice. It will be made with HyperFrames (HTML rendered to video).

- **Project folder:** `C:/Users/paulg/Desktop/magicwords-video`. It was created with `npx hyperframes init`. The three storylines are in `STORYLINES.md` there.
- **Status (2026-12-07):** storyline A is built: 83 s, 10 scenes, Kokoro voice and click sounds, no music yet. It waits for the user to approve the Studio preview and choose music (HeyGen sign-in or local MusicGen); it has not been rendered. Notes in `REVIEW.md` and `SPEC.md` in the video folder.
- **Screens:** `node scripts/video-shots.mjs <folder>` (after `npm run build`) saves 19 real 3200×1800 captures of the coffee-grinder article plus `layout.json` (where each button, tab and word is). The video's `node tools/build.mjs` reads it to place the camera, cursor and highlights.
- **Source:** [USER-GUIDE.md](USER-GUIDE.md) and the step-by-step guide doc (https://claude.ai/artifact/UpWaHrG3Q4xbXiDbNf8CiW).
- **Screens:** use real app screenshots from the self-test, never drawn copies of the UI: `MW_END_TAB=<export|settings|about|licences|shortcuts|dark|light|quality|ai-wizard|ai-bulk|seo|geo|keywords|…> MW_SCREENSHOT=<file.png> npm run selftest`. Run them one at a time, never during a rebuild.
- **Storylines:**
  - **A. "One paragraph's journey"** (recommended): one product paragraph about a coffee grinder goes through every step. It is pasted, spun word by word, run through Fast Spin, checked, optionally rewritten by Claude and exported to Word. The app window stays on screen and the camera moves in on each part. Light theme, blue-violet and gold.
  - **B. "Monday morning content list":** a writer's note says "10 versions by 12:00". The slow copy-paste way plays beside MagicWords, then the app fills the screen for the walkthrough.
  - **C. "The toolbar, left to right":** the toolbar becomes a road the camera flies along, diving into each feature's screen. Dark theme.
- **Settings:**
  - Length 75–100 s, 1920×1080, 30 fps, soft background music.
  - Voice: Kokoro `af_heart`, which is free and runs on this PC. It needs `HYPERFRAMES_PYTHON=python`, because Python 3.14 has kokoro-onnx installed but `python3` does not.
  - A HeyGen voice would cost money and needs the `heygen` CLI, which is not installed.
- **Next steps:**
  1. Pick A, B or C.
  2. Write `SPEC.md`.
  3. Capture the screenshots.
  4. Make the voiceover with `npx hyperframes tts`.
  5. Build the scenes.
  6. Run `npx hyperframes check` and `snapshot --review`.
  7. Open the preview for approval.
  8. Render.

---

## 5. External services

| Service            | Used for                    | Cost (check current rates)                           | Required?            |
| ------------------ | --------------------------- | ---------------------------------------------------- | -------------------- |
| Anthropic (Claude) | AI features                 | Per token, user's own key                            | For AI features only |
| Copyscape Premium  | Web plagiarism (default)    | ~3¢ for the first 200 words + 1¢ per extra 100 words | Optional             |
| Originality.ai     | Plagiarism + AI detection   | Credits, 1 credit = 100 words                        | Optional             |
| GPTZero            | AI detection (+ plagiarism) | Separate API plan                                    | Optional             |

Without any keys, the editor, the synonyms and all the free checks still work.

---

## 6. Quality and testing

- Unit tests for everything in `core` (text, similarity, SEO/GEO rules, readability, formats, AI prompts and rewrite assembly).
- External providers are mocked in tests, so tests never use real paid calls.
- End-to-end smoke test per release: open an article, use synonyms, rewrite it with AI, export it, run the quality report.
- Performance target: editing and the free checks stay smooth on 10,000-word articles.

---

## 7. Risks and positioning

- **Google's "scaled content abuse" policy:** the product is pitched as a tool for writing and improving quality content, not mass spam. The cap of 50, the uniqueness checks and the quality checks back this up.
- **AI detectors are unreliable:** always labelled as a guide that can be wrong.
- **Mac builds need macOS:** they are built on GitHub Actions. Without code signing, users see warnings until the app is signed.
- **.doc import is text only:** formatting from Word 97–2003 files is not kept.

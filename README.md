# MagicWords

Article writer and rewriter for Windows, macOS and Linux (Electron + React + TypeScript): write articles with AI or paste your own, rewrite them with AI, and check them for SEO, AI search, plagiarism and AI detection.
See [PLAN.md](PLAN.md) for the roadmap.

## Getting started

```bash
npm install
npm run build:thesaurus   # builds resources/thesaurus.db from Princeton WordNet (one time, downloads ~16 MB)
npm run dev               # run the app with hot reload
```

## Commands

| Command                   | What it does                                                              |
| ------------------------- | ------------------------------------------------------------------------- |
| `npm run dev`             | Start the app in development                                              |
| `npm run check`           | Typecheck, lint, format check and all tests (what CI runs)                |
| `npm test`                | Unit tests only                                                           |
| `npm run build`           | Collect the licences, then compile main, preload and renderer into `out/` |
| `npm run selftest`        | Start the built app headless and verify SQLite, IPC and the renderer      |
| `npm run pack`            | Build an unpacked app in `release/` for the current OS                    |
| `npm run dist`            | Build the installer for the current OS                                    |
| `npm run build:thesaurus` | Rebuild the synonym database                                              |
| `npm run build:licenses`  | Write the open-source licences for About → Licences                       |
| `npm run build:icon`      | Redraw the app icons from `build/icon.svg`                                |

## Using the editor

| Do this                         | To get this                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| The formatting bar              | Text style (title, headings), bold, italic, strike, code, links, lists and tables           |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+K`  | Bold / italic / link                                                                        |
| **Formatted · Markdown · HTML** | See and edit the article formatted, as Markdown or as HTML; each can be copied              |
| Paste (`Ctrl+V`)                | Formatting from web pages, Word and Google Docs comes along; plain text is read as Markdown |
| Select a word or short phrase   | Synonyms appear on the right; click one to put it in place of the word                      |
| **✨ Fit this sentence**        | The AI suggests words that fit the sentence (needs an AI key)                               |
| **Rewrite article** (`Ctrl+R`)  | The AI rewrites the whole article part by part; you keep the parts you like                 |
| **AI edit**                     | Rewrite only the selected text (paraphrase, simplify, expand, shorten, change tone)         |
| **Keep exact**                  | Words and names the AI and the checks must never change                                     |
| `Ctrl+O` / `Ctrl+S`             | Open / save as text                                                                         |
| `Ctrl+E`                        | Export: Word, web page, Markdown or plain text                                              |
| `Ctrl+Z` / `Ctrl+Y`             | Undo / redo (an accepted AI rewrite is one step)                                            |
| `Ctrl+/`                        | All keyboard shortcuts                                                                      |

The editor shows the article formatted, but the article itself is kept as Markdown: that is what is saved, checked, sent to the AI and exported. **Open** reads Word (.docx) files and web pages (.html) with their formatting; pictures in a Word file are saved to Documents/MagicWords/Images. The AI edit and Rewrite article dialogs show before and after formatted, with the changed words marked. **Export → Copy formatted** puts the article on the clipboard for WordPress, Google Docs or an email.

Articles saved in the library keep **versions**: Rewrite article keeps the text from before the rewrite, and **Keep now** saves the current text. Up to 30 versions are kept per article.

Older versions of MagicWords wrote spintax (`{big|large|huge}`). Spinning has been removed: when you open or paste spun text, and once for articles already in the library, each `{a|b}` group is replaced by its first option. Library articles keep the spun text as a version called "With spins (before spinning was removed)".

## AI features (Claude, ChatGPT or Gemini)

MagicWords works with three AI companies. You use your own API key and your own account with each one, and only need a key for the companies whose models you pick.

| Company   | Models                                                                       | Get a key                                                            |
| --------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Anthropic | Claude Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.2                            | [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| OpenAI    | GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.2 Astra, older GPT-6/5.x, pro  | [platform.openai.com](https://platform.openai.com/api-keys)          |
| Google    | Gemini 4 Carbon, Neon, Hydrogen, 3.8/3.6 Flash, 3.5/3.1 Flash-Lite, previews | [aistudio.google.com](https://aistudio.google.com/apikey)            |

Open **AI settings** in the toolbar:

- **API keys:** paste each key in its company's box and press **Test the key**. Keys are stored encrypted by your operating system and are never shown again. A key can also come from `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`.
- **Models:** pick one model for writing and editing and one for quick jobs (titles, synonyms, ideas). They can come from different companies, for example GPT-6 Luna for quick jobs and Claude Sonnet 5.5 for writing.
- **Monthly spending limit:** covers all three companies together. The app refuses requests that would go over it and shows what each task cost.

Prices for every model are in [src/core/ai/models.ts](src/core/ai/models.ts), dated by `PRICES_AS_OF`; check each company's pricing page for changes.

| Tool            | What it does                                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rewrite article | Rewrites the whole article in parts of about 500 words, shows each part's changes and how much of the wording is new; you choose which parts to use |
| AI edit         | Rewrites the selected text (paraphrase, simplify, expand...) and shows the changes before applying                                                  |
| New article     | Brief, titles, outline, drafting and meta description, with a cost estimate first; optional custom instructions                                     |
| Research        | Keyword ideas, intent and questions to add to the project                                                                                           |
| Bulk            | Up to 50 articles per run, with free checks and a cost estimate; paid checks are off                                                                |

**Custom instructions** (New article, Rewrite article, Bulk) are added to every request on top of MagicWords' own prompt. They can be saved by name, and one can be the default. A bulk CSV can carry an `instructions` column for each keyword.

Words on the **Keep exact** list are given to the AI as a hard rule, and a rewrite that drops one is sent back once and then refused.

`npm run selftest` runs these against a local stand-in for the Anthropic service (`scripts/fakeAnthropic.mjs`), so no key is needed and nothing is spent. The OpenAI and Gemini connections are covered by unit tests with a fake service (`tests/ai-providers.test.ts`).

## Paid checks (plagiarism and AI detection)

Open **Paid checks** in the toolbar and add your own account keys: Copyscape (username and key), Originality.ai, GPTZero. Keys are stored encrypted by your operating system. Then open the **Quality** tab in the side panel: it combines the free checks with the two paid ones into one report. Each paid check shows its cost before you run it, and nothing paid runs by itself.

| Service        | Plagiarism    | AI detection |
| -------------- | ------------- | ------------ |
| Copyscape      | yes (default) | no           |
| Originality.ai | yes           | yes          |
| GPTZero        | no            | yes          |

AI detectors are guesses and are labelled that way. `npm run selftest` runs all of this against local stand-ins (`scripts/fakeChecks.mjs`), so no key is needed and nothing is spent.

## Pictures

**Image** in the toolbar puts a picture in its own paragraph below the line the cursor is on:

- **Unsplash** or **Pexels**: search, pick a photo, check the alt text, insert. Each needs a free key from the site ([Unsplash developers](https://unsplash.com/developers), [Pexels API](https://www.pexels.com/api/)), saved encrypted like the other keys, or set as `UNSPLASH_ACCESS_KEY` / `PEXELS_API_KEY`. The article links to the site's own copy of the photo and gets the credit line the site asks for; MagicWords also tells Unsplash when a photo is used, as its guidelines require. A new Unsplash key is limited to 50 searches an hour until Unsplash approves the app for production.
- **AI picture**: made by OpenAI (GPT Image) or Google (Gemini) with the keys from AI settings; Claude does not make pictures. **Suggest from the text** has your writing AI describe a picture for the paragraph and write its alt text. The cost of each picture is shown first and counts towards the monthly AI limit. A picture is saved to `Documents/MagicWords/Images` only when you insert it.

On export, Word files contain the pictures themselves (PNG, JPEG or GIF; anything that cannot be fetched leaves an "[Image: …]" note), and web page and Markdown exports copy pictures from this computer into a folder next to the file (`article-images/`).

`npm run selftest` runs this against local stand-ins (`scripts/fakeImages.mjs`). The real services' request formats were written from their documentation and have not been tried with real keys yet.

## Writing for the SEO checks

The SEO and AI-search tabs read your article's structure: its title, headings, lists, tables, links and pictures. Set them with the formatting bar, or type them as Markdown (in the Markdown view, or at the start of a line in the editor):

```
# Your title                      one per article
## A section heading              ### for sub-sections
- list item                       1. numbered step
| a | b |                         tables
[anchor text](https://...)        ![describe the image](photo.jpg)
```

Use **Page details** (SEO tab) for the title tag, meta description, author and dates; they are saved
with the article when you press **Save here** in the library. Set the **main keyword** in the
Keywords tab. Every check explains what it found and what to do, and **show** jumps to the spot.

## Installers

`npm run dist` builds the installer for the system it runs on: `MagicWords-Setup-<version>.exe` (Windows, NSIS), a `.dmg` for Intel and Apple Silicon Macs, or an AppImage and a `.deb` on Linux. GitHub Actions (`.github/workflows/build.yml`) builds all three. None are code-signed yet, so Windows SmartScreen and macOS Gatekeeper will warn.

The icon is drawn in `build/icon.svg`; `npm run build:icon` turns it into `build/icon.png` (from which electron-builder makes the `.ico` and `.icns`) and `resources/icon.png` (the window icon).

## Switches for selling

`src/main/release.ts` holds two switches, both off:

- **licensing:** asks for a licence key on the Settings screen. Write a `LicenceProvider` for the shop that issues the keys (`src/main/licence.ts`) and pass it in `src/main/index.ts`.
- **updates:** checks for, downloads and installs new versions with electron-updater (`src/main/updates.ts`). Also add a `publish` section to `electron-builder.yml` saying where releases are published.

## Error log

Errors from the background process, the window and failed requests are written to `logs/magicwords.log` in the user's data folder (Help → Open the error log). It holds messages and stack traces only, never article text, and anything that looks like a key is blanked. At 1 MB it is renamed to `magicwords.old.log` and a new one is started.

## Layout

```
src/core/       pure TypeScript, no Electron: text, SEO and AI-search rules, AI prompts, export (fully unit tested)
src/main/       Electron main process: SQLite (library, thesaurus), IPC, services
src/preload/    the narrow, typed bridge between the page and the main process
src/renderer/   React UI
src/shared/     types shared by main, preload and renderer
scripts/        build-thesaurus.ts, build-licenses.mjs, make-icon.mjs, selftest.mjs
resources/      thesaurus.db and licenses/third-party.json (both generated, not committed),
                the WordNet licence and the window icon
build/          icon.svg and icon.png for the installers
```

## Optional: Moby Thesaurus

The thesaurus is built from WordNet. For broader coverage, download the Moby Thesaurus II
(`mthesaur.txt`, public domain, Project Gutenberg ebook #3202), save it as
`.cache/moby/mthesaur.txt` and run `npm run build:thesaurus` again.

## Data licences

- **WordNet 3.1** (Princeton University): licence text in `resources/licenses/WORDNET-LICENSE.txt` (generated by the build script).
  It is shown on the About → Licences screen, with the licence of every open-source package inside the app.
- **Moby Thesaurus II**: public domain.

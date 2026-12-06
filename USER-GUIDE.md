# MagicWords User Guide

How to use MagicWords, from first start to AI-written articles.

## 1. Start the app

- **Install it:** run `release\MagicWords-Setup-0.1.0.exe` (made with `npm run dist`). It adds MagicWords to the Start menu and the desktop. Windows may warn that the publisher is unknown, because the installer is not signed yet: choose **More info → Run anyway**.
- **Without installing:** double-click `release\win-unpacked\MagicWords.exe` in the project folder.
- **Development mode:** run `npm run dev` in a terminal in the project folder. On a new machine, run `npm install` and then `npm run build:thesaurus` first (one time).

## 2. Set up a project

- On the left, pick or create a **Project** with the **+** button. A project holds your articles, keywords and protected words.
- **Open** loads a file (.txt, .md, .docx, .rtf, .doc, .spin). **Paste** takes text from the clipboard. You can also drag a file onto the window.

### Start from a format (optional)

**Formats** (toolbar, or **File → New from a format…**) opens a starter article in one of five formats:

| Format                 | Best for                                | What it gives you                                                      |
| ---------------------- | --------------------------------------- | ---------------------------------------------------------------------- |
| How-to guide           | "how to …" searches                     | What you need, "Step 1: …" headings, common mistakes, FAQ              |
| List article           | tips and roundups                       | numbered items, a wrap-up, FAQ                                         |
| Explainer (What is …?) | definitions, being quoted by AI answers | a one-sentence definition first, question headings, a comparison table |
| Comparison or review   | buying decisions                        | the verdict first, a comparison table, "who should buy which"          |
| Local service page     | one service in many towns               | services, why choose us, prices, areas served, FAQ                     |

1. Pick a format and fill in the fields (the task, the topic, the town…). Fields you leave empty stay as `[placeholders]`.
2. Read the **spinning tip**: it says what to spin and what to keep exact in that format.
3. Click **Open in the editor**, then replace the hints with your own text.

- **One page per town:** leave **Town or city** empty so the article keeps `[city]`, then use **CSV template** with a spreadsheet that has a `city` column. Add real local details to each page: near-identical town pages can break Google's scaled-content rules.
- **Write it with AI…** opens the AI article wizard with the format already chosen (see section 5).
- The format is saved in **Page details**, and you can change it there at any time. When an article has a format, the **SEO** tab adds 2-4 checks for it, such as "How-to guide: numbered steps" or "Comparison or review: comparison table". A missing part is a warning, not a failure.

## 3. Spin an article by hand

1. Load or paste your article.
2. Click a word. Synonyms appear on the right, grouped by meaning. Click one to turn the word into a spin like `{big|large|huge}`.
3. **Fast spin** highlights every word or phrase that has alternatives. Press `Tab` or `Shift+Tab` to jump between them. Press `F1` for a small spin window at the cursor.
4. **Replace all** applies the same spin to every other occurrence of the word.
5. **Remove spins** lets you click a spin to remove it. `Ctrl`+click removes just one option.
6. **Protected** lists words that must never change. **Tokens** and **My synonyms** hold your own reusable alternatives.
7. **Rewrite** previews one random version. **Mass rewrite** writes 1 to 10,000 versions into a folder and never overwrites existing files.
8. **Save** (`Ctrl+S`) stores the spintax as a text file. **Export** (`Ctrl+E`) saves it as a Word document, a web page, Markdown, plain text or with `[spin]` tags (see section 7).

Spin syntax: `{a|b|c}`, nested `{a|{b|c}}`, and `\{`, `\}`, `\|`, `\\` for literal characters.

| Shortcut            | Action                                        |
| ------------------- | --------------------------------------------- |
| `Ctrl+O` / `Ctrl+S` | Open / save as text                           |
| `Ctrl+Shift+S`      | Save to the library                           |
| `Ctrl+E`            | Export                                        |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo (every spin action is one step)   |
| `Ctrl+Shift+F`      | Fast spin on or off                           |
| `Tab` / `Shift+Tab` | Next / previous highlighted word (fast spin)  |
| `F1`                | Spin window next to the cursor (`Esc` closes) |
| `Ctrl+R`            | Preview a rewritten version                   |
| `Ctrl+,`            | Settings                                      |
| `Ctrl+/`            | The full list of shortcuts                    |

On a Mac, use `⌘` where this guide says `Ctrl`.

## 4. Check the article (free, runs on your computer)

The tabs on the right:

- **Keywords:** set one main keyword and any number of secondary ones. You see uses, density, placement (title, first 100 words, headings, last paragraph) and "kept in N% of versions".
- **SEO:** a 0-100 score with about 20 checks. Each has a fix hint and a "show" button. The Page details form has a search-result preview.
- **AI search:** a 0-100 score for how well the article suits AI answers, plus Article and FAQ JSON-LD to copy.

The checks read the article's structure from simple Markdown:

```
# Your title                      one per article
## A section heading              ### for sub-sections
- list items
[link text](https://example.com)
![alt text](image.jpg)
```

## 5. Use AI: Claude, ChatGPT or Gemini (optional, costs money)

You need your own API key from the company whose models you use: Anthropic (Claude), OpenAI (ChatGPT/GPT models) or Google (Gemini). You only need a key for the companies you pick.

1. **AI settings:** paste each key in its company's box and press **Test the key**. Under **Models**, pick one model for writing and editing and one for quick jobs (titles, synonyms, ideas); they can come from different companies, and a choice takes effect at once. Then set a **monthly limit**, which covers all three companies together. Keys are stored encrypted by your operating system and never shown again. The app refuses any request that would take you over the limit.
2. **AI edit:** select text, click **AI edit**, choose what to do (paraphrase, simplify, expand and so on) and click **Rewrite**. You see a before/after diff, then choose **Accept**, **Try again** or **Reject**. `Ctrl+Z` undoes an accepted edit. Protected words are kept.
3. **AI spin:** click **Suggest spins**, untick the alternatives you do not want, then apply the rest. Your original wording always stays first.
4. **New article:** the wizard takes a brief, suggests 5 titles, proposes an outline, shows the estimated cost, then writes it section by section. It opens in the editor when done. Choose a **Format** in the brief to have the AI follow that format's structure: for example, "Step N" headings for a how-to, or a comparison table first for a comparison. The AI is told never to invent prices, specs or phone numbers for comparisons and local pages.
5. **Research:** enter a topic to get keyword ideas, search intent and questions. Add the ones you like to the project.
   **Phrases:** in **My synonyms**, click **✨ Generate with AI**, type a topic (or leave it empty for everyday writing) and pick 25, 50 or 100 phrases. Untick any you do not want, then click **Add … to My synonyms**. Phrases you already have are not suggested again, and alternatives are merged into existing entries.
6. **Bulk:** paste up to 50 keywords or titles, one per line. Choose a **Format** for the whole run, or add a `format` column to a CSV (for example `how-to`, `list`, `explainer`, `review`, `local`). Check the cost estimate, then run. You can pause, resume or cancel, and failed items can be retried. Each finished article is saved to the library and flagged if it fails the free checks or is too similar to another.
7. **AI search tab review:** asks the AI for specific weak spots in the article. A suggested fix is applied only if the text has not changed since.

Every AI action shows an estimated cost first. The status bar shows your spend this month, and AI settings has a usage report.

## 6. Quality report and paid checks

The **Quality** tab gathers everything into one 0-100 score: SEO, AI search, keywords, readability, how new the wording is compared with your project's other articles, and the two paid checks. A check that has not been run is left out of the score, not counted against the article.

**Set up the paid services (once).** Click **Paid checks** in the toolbar and add a key for the services you want: Copyscape (username and key), Originality.ai, GPTZero. Use **Test the key**: it makes a free balance lookup and shows what is left. Pick which service to use for plagiarism and for AI detection. Copyscape's **Test mode** is free but checks a sample page, not your article; leave it off for real checks.

**Web plagiarism.** In the Quality tab press **Check for plagiarism**. The estimated cost is shown above the button. You get the percentage found on the web, the matching pages, and your text with the matching wording highlighted.

**AI detection.** Press **Check for AI writing**. Flagged sentences are listed, each with a "How to improve it" list. Detectors are guesses: they flag human writing and miss AI writing. Use the result as a reason to add specifics, your own experience, examples and sources, not as proof.

**Save the report** as a web page or a PDF. Results are kept with a library article, and marked "older text" when the article has changed since the check.

**Bulk.** The Bulk dialog can run the paid checks on every article. They are off until you tick them, and their cost is shown first. A check that fails is never retried (it could be charged twice) and the article is kept.

## 7. Export, settings and help

**Export** (toolbar or `Ctrl+E`) saves the article in one of five formats:

| Format        | What you get                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Word          | A .docx with real headings, numbered and bulleted lists, links and tables                              |
| Web page      | A .html page with the title tag, description and author from the SEO tab's Page details                |
| Markdown      | A .md file, the text exactly as in the editor                                                          |
| Plain text    | A .txt without the Markdown marks: `#`, `**` and `[link](url)` become plain words and "text (address)" |
| `[spin]` tags | The spintax with every `{a\|b}` written as `[spin]a\|b[/spin]`, for tools that use that format         |

When the article has spins you choose what goes into the file: **a rewritten version** (press "another one" for a different one), **the original wording**, or **the spintax as written**. The preview shows exactly what will be saved. Pictures are not downloaded: a Word file shows "[Image: description]" where a picture goes.

**Settings** (toolbar or `Ctrl+,`):

- **Theme:** the same as the system, light or dark.
- **Editor text size.**
- **Your data:** opens the folder that holds your projects, settings and encrypted keys. Uninstalling MagicWords leaves this folder alone.
- **Error log:** problems MagicWords ran into. It never contains article text or keys, so you can send it along with a bug report.
- **Licence** and **Updates** are turned off in this version. They are there for when MagicWords is sold.

**Help menu:** Keyboard shortcuts, the error log, Licences, and About (version and system details).

If the window ever crashes, MagicWords offers to reload it. Saved projects and articles are safe; text you had not saved may be lost.

## 8. Good to know

- Nothing AI-related has been run against the real Anthropic, OpenAI or Google services yet. Start with a low monthly limit, such as $1, and check the first results.
- Prices in the app are as of 2026-11-03. The cost shown is an estimate until the response arrives.
- The paid checks have not been run against the real services yet either. Try one short article first and compare the cost with what the service reports.
- On Linux without a keyring, the key is kept for the current session only, and the app says so.

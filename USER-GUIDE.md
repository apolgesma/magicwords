# MagicWords User Guide

How to use MagicWords to write articles with AI or from your own text, rewrite them, and check them before they go out.

## 1. Start the app

- **Install it:** run `release\MagicWords-Setup-0.2.1.exe` (made with `npm run dist`). It adds MagicWords to the Start menu and the desktop. Windows may warn that the publisher is unknown, because the installer is not signed yet: choose **More info → Run anyway**.
- **Without installing:** double-click `release\win-unpacked\MagicWords.exe` in the project folder.
- **Development mode:** run `npm run dev` in a terminal in the project folder. On a new machine, run `npm install` and then `npm run build:thesaurus` first (one time).

## 2. Set up a project

- On the left, pick or create a **Project** with the **+** button. A project holds your articles, keywords and Keep exact words.
- **Open** loads a file (.txt, .md, .docx, .rtf, .doc, .html). Word files and web pages keep their headings, bold, links, lists, tables and pictures; a Word file's pictures are saved to Documents/MagicWords/Images. **Paste** takes the clipboard, with its formatting when it was copied from a web page, Word or Google Docs. You can also drag a file onto the window.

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
2. Read the **writing tip**: it says what makes that format work.
3. Click **Open in the editor**, then replace the hints with your own text.

- **Local pages:** write each town's page with real local details (prices, areas, what is different there). Near-identical town pages can break Google's scaled-content rules.
- **Write it with AI…** opens the AI article wizard with the format already chosen (see section 5).
- The format is saved in **Page details**, and you can change it there at any time. When an article has a format, the **SEO** tab adds 2-4 checks for it, such as "How-to guide: numbered steps" or "Comparison or review: comparison table". A missing part is a warning, not a failure.

## 3. Write and rewrite

1. Load, paste or type your article, or have the AI write one (**New article**, section 5).
2. **Synonyms:** click a word, or select a short phrase. Synonyms appear on the right, grouped by meaning. Click one to put it in place of the word. With an AI key, **✨ Fit this sentence** asks the AI for words that suit the sentence.
3. **Rewrite article** (`Ctrl+R`) has the AI rewrite the whole article (see section 5).
4. **AI edit** rewrites only the text you selected.
5. **Keep exact** lists words and names that must never change, such as brand names and product names. The AI is told to keep them, and a rewrite that drops one is refused.
6. **Save** (`Ctrl+S`) stores the article as a text file. **Save here** in the library (`Ctrl+Shift+S`) stores it in the project. **Export** (`Ctrl+E`) saves it as a Word document, a web page, Markdown or plain text (see section 7).

**Formatting.** The bar above the article sets the text style (Normal text, Title, Heading, Subheading, Small heading), bold, italic, strikethrough and code, adds links (`Ctrl+K`), bulleted and numbered lists and tables. Inside a table, buttons add and delete rows and columns. You can also type `## ` at the start of a line for a heading, or `- ` for a list. Pasting keeps the formatting of web pages, Word and Google Docs; plain text such as an AI chat's answer is read as Markdown, so its headings and bold come through. `Ctrl+Shift+V` pastes plain text as it is.

**Formatted, Markdown and HTML.** The switch at the top right of the article shows it formatted (where you normally work), as Markdown, or as HTML for a website. You can edit in all three: changes reach the article after a short pause, and **Copy Markdown** or **Copy HTML** copies it. MagicWords keeps the article as Markdown underneath; that is what is saved, checked and exported.

**Before and after.** AI edit and Rewrite article show both versions formatted, with removed words struck through in red and new words in green. A line down the side marks a paragraph, heading, list or table that is new, gone, or changed kind (for example a paragraph that became a heading).

**Versions.** A library article keeps up to 30 earlier versions, listed under **Versions** in the library panel. Rewrite article adds one automatically ("Before AI rewrite"), and **Keep now** saves the text as it is. Click a version to put it back in the editor (`Ctrl+Z` undoes that).

**Old spun articles.** Earlier versions of MagicWords wrote spintax such as `{big|large|huge}`. Spinning has been removed. When you open or paste spun text, each group is replaced by its first option, and MagicWords says so. Articles already in your library were changed the same way the first time this version started; the spun text is kept as a version called "With spins (before spinning was removed)".

| Shortcut            | Action                      |
| ------------------- | --------------------------- |
| `Ctrl+O` / `Ctrl+S` | Open / save as text         |
| `Ctrl+Shift+S`      | Save to the library         |
| `Ctrl+E`            | Export                      |
| `Ctrl+R`            | Rewrite the article with AI |
| `Ctrl+B` / `Ctrl+I` | Bold / italic               |
| `Ctrl+K`            | Add or change a link        |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo                 |
| `Ctrl+,`            | Settings                    |
| `Ctrl+/`            | The full list of shortcuts  |

On a Mac, use `⌘` where this guide says `Ctrl`.

## 4. Check the article (free, runs on your computer)

The tabs on the right:

- **Keywords:** set one main keyword and any number of secondary ones. You see uses, density and placement (title, first 100 words, headings, last paragraph).
- **SEO:** a 0-100 score with about 20 checks. Each has a fix hint and a "show" button. The Page details form has a search-result preview.
- **AI search:** a 0-100 score for how well the article suits AI answers, plus Article and FAQ JSON-LD to copy.

The checks read the article's structure: its title, headings, lists, links and pictures. Set them with the formatting bar; in the Markdown view they look like this:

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
2. **Rewrite article** (`Ctrl+R`, or **AI edit** with nothing selected): choose what to do (paraphrase, simplify, expand, shorten or change the tone) and check the estimated cost. The AI rewrites the article in parts of about 500 words. Each part shows its changes, and the top shows how much of the wording is new. Untick the parts you want to keep as they were, then click **Use the rewrite**. **Try again** asks for another rewrite and **Discard** leaves the article alone. If a part could not be rewritten, it says why and keeps the original text. `Ctrl+Z` undoes the whole rewrite, and a library article also keeps the text from before it as a version.
3. **AI edit:** select text, click **AI edit**, choose what to do and click **Rewrite**. You see a before/after diff, then choose **Accept**, **Try again** or **Reject**. `Ctrl+Z` undoes an accepted edit. Keep exact words are kept.
4. **New article:** the wizard takes a brief, suggests 5 titles, proposes an outline, shows the estimated cost, then writes it section by section. It opens in the editor when done. Choose a **Format** in the brief to have the AI follow that format's structure: for example, "Step N" headings for a how-to, or a comparison table first for a comparison. The AI is told never to invent prices, specs or phone numbers for comparisons and local pages.
5. **Research:** enter a topic to get keyword ideas, search intent and questions. Add the ones you like to the project.
6. **Bulk:** paste up to 50 keywords or titles, one per line. Choose a **Format** for the whole run, or add a `format` column to a CSV (for example `how-to`, `list`, `explainer`, `review`, `local`). Check the cost estimate, then run. You can pause, resume or cancel, and failed items can be retried. Each finished article is saved to the library and flagged if it fails the free checks or is too similar to another.
7. **AI search tab review:** asks the AI for specific weak spots in the article. A suggested fix is applied only if the text has not changed since.
8. **Custom instructions:** New article, Rewrite article and Bulk each have a **Custom instructions** box for anything else the AI should follow, for example "Use British spelling", "Write in the first person" or "End with a line about our free trial". They are added to every request for that article (titles, outline, each section, details and FAQ), on top of MagicWords' own prompt. They can change the writing rules but not the structure the app needs to read the answer. Keep exact words are still kept. There is no length limit, so a long master prompt fits, but every request carries the whole text, so a long one costs more; past 2,000 characters the box shows about how many tokens it adds.
   - **Saved prompts:** type instructions, click **Save as…** and give them a name. Pick a name from **Saved prompts…** to fill the box again. Saving under a name that already exists replaces that prompt after asking. Tick **Default** to fill a prompt in whenever New article, Rewrite article or Bulk opens. **Delete** removes the saved prompt but leaves the box as it is.
   - **Bulk:** the box applies to every article in the run. A CSV can also have an `instructions` column (or `prompt`) with extra instructions for its own keyword. They are added after the run's instructions. The keyword list says how many rows have their own, and while the run goes, those keywords are marked ✎ (hover to read them).

Every AI action shows an estimated cost first. The status bar shows your spend this month, and AI settings has a usage report.

## 6. Quality report and paid checks

The **Quality** tab gathers everything into one 0-100 score: SEO, AI search, keywords, readability, how new the wording is compared with your project's other articles, and the two paid checks. A check that has not been run is left out of the score, not counted against the article.

**Set up the paid services (once).** Click **Paid checks** in the toolbar and add a key for the services you want: Copyscape (username and key), Originality.ai, GPTZero. Use **Test the key**: it makes a free balance lookup and shows what is left. Pick which service to use for plagiarism and for AI detection. Copyscape's **Test mode** is free but checks a sample page, not your article; leave it off for real checks.

**Web plagiarism.** In the Quality tab press **Check for plagiarism**. The estimated cost is shown above the button. You get the percentage found on the web, the matching pages, and your text with the matching wording highlighted.

**AI detection.** Press **Check for AI writing**. Flagged sentences are listed, each with a "How to improve it" list. Detectors are guesses: they flag human writing and miss AI writing. Use the result as a reason to add specifics, your own experience, examples and sources, not as proof.

**Save the report** as a web page or a PDF. Results are kept with a library article, and marked "older text" when the article has changed since the check.

**Bulk.** The Bulk dialog can run the paid checks on every article. They are off until you tick them, and their cost is shown first. A check that fails is never retried (it could be charged twice) and the article is kept.

## 7. Export, settings and help

**Export** (toolbar or `Ctrl+E`) saves the article in one of four formats:

| Format     | What you get                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| Word       | A .docx with real headings, numbered and bulleted lists, links and tables                              |
| Web page   | A .html page with the title tag, description and author from the SEO tab's Page details                |
| Markdown   | A .md file, the text exactly as in the Markdown view                                                   |
| Plain text | A .txt without the Markdown marks: `#`, `**` and `[link](url)` become plain words and "text (address)" |

**Copy formatted** (Word and Web page) puts the article on the clipboard with its formatting, ready to paste into WordPress, Google Docs, Word or an email.

The preview shows exactly what will be saved. A Word file contains the pictures themselves; a picture that cannot be fetched leaves an "[Image: description]" note. Web page and Markdown exports copy pictures from this computer into a folder next to the file.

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

import type { ReactElement, ReactNode } from 'react'

interface BtnProps {
  label: string
  title: string
  onClick(): void
  active?: boolean
  disabled?: boolean
  icon?: ReactNode
  primary?: boolean
}

function Btn({ label, title, onClick, active, disabled, icon, primary }: BtnProps): ReactElement {
  return (
    <button
      className={`tb${active ? ' on' : ''}${primary ? ' primary' : ''}`}
      title={title}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active === undefined ? undefined : active}
    >
      {icon && (
        <span className="ico" aria-hidden>
          {icon}
        </span>
      )}
      {label}
    </button>
  )
}

export interface ToolbarProps {
  fastSpin: boolean
  removeMode: boolean
  spell: boolean
  showLibrary: boolean
  /** an API key is set up */
  aiReady: boolean
  actions: {
    open(): void
    paste(): void
    save(): void
    exportArticle(): void
    settings(): void
    toggleFastSpin(): void
    applyTokens(): void
    toggleRemove(): void
    toggleSpell(): void
    rewrite(): void
    massRewrite(): void
    combine(): void
    template(): void
    image(): void
    tokens(): void
    synonyms(): void
    keywords(): void
    toggleLibrary(): void
    aiEdit(): void
    aiSpin(): void
    newArticle(): void
    formats(): void
    research(): void
    bulk(): void
    aiSettings(): void
    paidChecks(): void
  }
}

export function Toolbar({
  fastSpin,
  removeMode,
  spell,
  showLibrary,
  aiReady,
  actions: a
}: ToolbarProps): ReactElement {
  return (
    <div className="toolbar" role="toolbar" aria-label="Main toolbar">
      <div className="group" aria-label="File">
        <Btn
          icon="📂"
          label="Open"
          title="Open an article (Ctrl+O): .txt .docx .doc .rtf"
          onClick={a.open}
        />
        <Btn
          icon="🧩"
          label="Formats"
          title="Start a new article from a format: how-to, list, explainer, comparison or local page"
          onClick={a.formats}
        />
        <Btn
          icon="📋"
          label="Paste"
          title="Replace the text with the clipboard"
          onClick={a.paste}
        />
        <Btn
          icon="💾"
          label="Save"
          title="Save the spintax as a text file (Ctrl+S)"
          onClick={a.save}
        />
        <Btn
          icon="📤"
          label="Export"
          title="Save as Word, a web page, Markdown, plain text or with [spin] tags (Ctrl+E)"
          onClick={a.exportArticle}
        />
      </div>
      <div className="group" aria-label="Spin">
        <Btn
          icon="⚡"
          label="Fast spin"
          title="Highlight every word and phrase that has alternatives. Tab / Shift+Tab to move, F1 for the spin window"
          active={fastSpin}
          onClick={a.toggleFastSpin}
        />
        <Btn
          icon="🧩"
          label="Apply tokens"
          title="Spin every phrase that matches a saved token"
          onClick={a.applyTokens}
        />
        <Btn
          icon="✂"
          label="Remove spins"
          title="Click a spin to remove it. Ctrl+click removes only the clicked option"
          active={removeMode}
          onClick={a.toggleRemove}
        />
        <Btn
          icon="Abc"
          label="Spelling"
          title="Underline misspelled words"
          active={spell}
          onClick={a.toggleSpell}
        />
      </div>
      <div className="group" aria-label="Create">
        <Btn
          icon="🔀"
          label="Rewrite"
          title="Preview one rewritten version"
          onClick={a.rewrite}
          primary
        />
        <Btn
          icon="🗂"
          label="Mass rewrite"
          title="Save many different versions as files"
          onClick={a.massRewrite}
        />
        <Btn
          icon="🧬"
          label="Combine"
          title="Merge several articles into one spun article"
          onClick={a.combine}
        />
        <Btn
          icon="📊"
          label="CSV template"
          title="Fill [column] placeholders from a spreadsheet"
          onClick={a.template}
        />
        <Btn
          icon="🖼"
          label="Image"
          title="Insert a photo from Unsplash or Pexels, or a picture made by AI, below the cursor"
          onClick={a.image}
        />
      </div>
      <div className="group" aria-label="AI">
        <Btn
          icon="✨"
          label="AI edit"
          title="Have the AI rewrite the selected text: paraphrase, simplify, expand, shorten or change the tone"
          onClick={a.aiEdit}
        />
        <Btn
          icon="🪄"
          label="AI spin"
          title="Have the AI suggest spins for the selection or the whole article"
          onClick={a.aiSpin}
        />
        <Btn
          icon="📝"
          label="New article"
          title="Write an article with AI, step by step"
          onClick={a.newArticle}
          primary
        />
        <Btn icon="🔎" label="Research" title="Keyword ideas from AI" onClick={a.research} />
        <Btn
          icon="📦"
          label="Bulk"
          title="Write up to 50 articles from a list of keywords"
          onClick={a.bulk}
        />
        <Btn
          icon={aiReady ? '⚙' : '⚠'}
          label="AI settings"
          title={
            aiReady
              ? 'API key, models and spending limit'
              : 'Add an API key for your chosen AI model to use the AI features'
          }
          onClick={a.aiSettings}
        />
        <Btn
          icon="🛡"
          label="Paid checks"
          title="Plagiarism and AI-detection services: keys, choices and spending"
          onClick={a.paidChecks}
        />
      </div>
      <div className="group" aria-label="Manage">
        <Btn icon="🔖" label="Tokens" title="Manage saved tokens" onClick={a.tokens} />
        <Btn
          icon="📚"
          label="My synonyms"
          title="Manage your custom synonyms"
          onClick={a.synonyms}
        />
        <Btn
          icon="🛡"
          label="Protected"
          title="Words that must never be spun"
          onClick={a.keywords}
        />
        <Btn
          icon="🗃"
          label="Library"
          title="Show or hide the library"
          active={showLibrary}
          onClick={a.toggleLibrary}
        />
        <Btn
          icon="🔧"
          label="Settings"
          title="Theme, text size, updates, your data and the error log (Ctrl+,)"
          onClick={a.settings}
        />
      </div>
    </div>
  )
}

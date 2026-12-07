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
    toggleSpell(): void
    image(): void
    keywords(): void
    toggleLibrary(): void
    aiEdit(): void
    aiRewrite(): void
    newArticle(): void
    formats(): void
    research(): void
    bulk(): void
    aiSettings(): void
    paidChecks(): void
  }
}

export function Toolbar({ spell, showLibrary, aiReady, actions: a }: ToolbarProps): ReactElement {
  return (
    <div className="toolbar" role="toolbar" aria-label="Main toolbar">
      <div className="group" aria-label="File">
        <Btn
          icon="📂"
          label="Open"
          title="Open an article (Ctrl+O): .txt .md .docx .doc .rtf"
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
          title="Save the article as a text file (Ctrl+S)"
          onClick={a.save}
        />
        <Btn
          icon="📤"
          label="Export"
          title="Save as Word, a web page, Markdown or plain text (Ctrl+E)"
          onClick={a.exportArticle}
        />
      </div>
      <div className="group" aria-label="Write">
        <Btn
          icon="📝"
          label="New article"
          title="Write an article with AI, step by step"
          onClick={a.newArticle}
          primary
        />
        <Btn
          icon="♻"
          label="Rewrite article"
          title="Have the AI rewrite the whole article part by part; you choose which parts to keep (Ctrl+R)"
          onClick={a.aiRewrite}
          primary
        />
        <Btn
          icon="✨"
          label="AI edit"
          title="Have the AI rewrite the selected text: paraphrase, simplify, expand, shorten or change the tone. With nothing selected, rewrites the whole article"
          onClick={a.aiEdit}
        />
        <Btn
          icon="🖼"
          label="Image"
          title="Insert a photo from Unsplash or Pexels, or a picture made by AI, below the cursor"
          onClick={a.image}
        />
        <Btn
          icon="Abc"
          label="Spelling"
          title="Underline misspelled words"
          active={spell}
          onClick={a.toggleSpell}
        />
      </div>
      <div className="group" aria-label="AI">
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
        <Btn
          icon="📌"
          label="Keep exact"
          title="Names and terms the AI must never change"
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

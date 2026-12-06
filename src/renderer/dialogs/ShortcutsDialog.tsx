import type { ReactElement } from 'react'
import { Modal } from '../components/Modal'
import { SHORTCUTS, keyLabel } from '../lib/shortcuts'

export function ShortcutsDialog({ onClose }: { onClose(): void }): ReactElement {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} wide>
      <div className="shortcut-groups">
        {SHORTCUTS.map((g) => (
          <section key={g.group}>
            <h3>{g.group}</h3>
            <table className="shortcuts">
              <tbody>
                {g.items.map((s) => (
                  <tr key={s.keys}>
                    <td>
                      {keyLabel(s.keys)
                        .split(' / ')
                        .map((k, i) => (
                          <span key={k}>
                            {i > 0 && ' / '}
                            <kbd>{k}</kbd>
                          </span>
                        ))}
                    </td>
                    <td>{s.what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </Modal>
  )
}

import { useEffect, useState } from 'react';
import { Library, X } from 'lucide-react';
import type { PdfPipelineChoice } from '../lib/libraryPipelines';

/** Choice value meaning "no rule here; use the parent folder's pipeline". */
const INHERIT = '';

export type FolderPipelinePrompt = {
  title: string;
  /** Shown under the title, for example the folder path. */
  subtitle?: string;
  choices: PdfPipelineChoice[];
  /** Initially selected spec. */
  selected: string;
  saveLabel: string;
  cancelLabel?: string;
  /** Replaces the default note under the choices. */
  note?: string;
};

/**
 * Asks which PDF pipeline a new library should use before the first sync.
 * Folder-by-folder changes, and the pipeline's inputs, live in the library panel.
 */
export function FolderPipelineModal({
  prompt,
  busy = false,
  onSave,
  onCancel,
}: {
  prompt: FolderPipelinePrompt | null;
  busy?: boolean;
  onSave: (parser: string | null) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState(prompt?.selected ?? INHERIT);
  useEffect(() => {
    setSelected(prompt?.selected ?? INHERIT);
  }, [prompt]);
  if (!prompt) return null;

  return (
    <div className="modalBackdrop" onClick={busy ? undefined : onCancel}>
      <div className="modal folderPipelineModal" role="dialog" aria-modal="true" aria-labelledby="folder-pipeline-title" onClick={(event) => event.stopPropagation()}>
        <header className="modalHeader">
          <h2 id="folder-pipeline-title"><Library size={18} /> {prompt.title}</h2>
          <button className="iconAction" onClick={onCancel} title="Close"><X size={17} /></button>
        </header>
        <div className="libraryIndexModalBody">
          {prompt.subtitle ? <p className="folderPipelineSubtitle">{prompt.subtitle}</p> : null}
          <div className="folderPipelineChoices" role="radiogroup" aria-labelledby="folder-pipeline-title">
            {prompt.choices.map((choice) => (
              <label key={choice.spec} className={`folderPipelineChoice${selected === choice.spec ? ' selected' : ''}`}>
                <input
                  type="radio"
                  name="folder-pipeline"
                  value={choice.spec}
                  checked={selected === choice.spec}
                  disabled={busy}
                  onChange={() => setSelected(choice.spec)}
                />
                <span>
                  <strong>{choice.label}</strong>
                  {choice.description ? <small>{choice.description}</small> : null}
                  {choice.alsoReads.length ? (
                    <small>Also converts {choice.alsoReads.join(', ')} files here.</small>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
          <p className="folderPipelineSubtitle">
            {prompt.note ?? 'You can set this pipeline\'s inputs, or choose another pipeline for one folder, in the library panel.'}
          </p>
        </div>
        <footer className="modalFooter">
          <span className="modalMessage" />
          <div className="modalFooterActions">
            <button className="secondaryAction" disabled={busy} onClick={onCancel}>{prompt.cancelLabel ?? 'Cancel'}</button>
            <button className="primaryAction" disabled={busy} onClick={() => onSave(selected || null)}>
              {prompt.saveLabel}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

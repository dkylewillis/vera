import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, FileUp, Plus, Square, X } from 'lucide-react';
import type { AttachmentUsage, ChatAttachment, ChatCommand, ChatFileAttachment } from '../types';
import { matchCommands, slashTokenAt } from '../lib/commands';
import { FileTypeIcon } from './FileTypeIcon';
import { fileIconType, formatFileSize, usageLabel } from '../lib/fileAttachments';

export const ChatComposer = React.memo(function ChatComposer({
  attachments,
  fileAttachments = [],
  attachmentUsage,
  busy,
  busyAction,
  hasSearchableScope,
  hasPreviousTurns,
  resetVersion,
  restoredDraft,
  commands = [],
  onAddAttachments,
  onRemoveAttachment,
  onRemoveFile,
  onAsk,
  onStopAnswer,
}: {
  attachments: ChatAttachment[];
  fileAttachments?: Array<ChatFileAttachment & { preparing?: boolean; status?: string }>;
  attachmentUsage?: Record<string, AttachmentUsage>;
  busy: boolean;
  busyAction: string | null;
  hasSearchableScope: boolean;
  hasPreviousTurns: boolean;
  resetVersion: number;
  restoredDraft: { version: number; text: string };
  commands?: ChatCommand[];
  onAddAttachments: (files: FileList | File[]) => Promise<void>;
  onRemoveAttachment: (id: string) => void;
  onRemoveFile?: (id: string) => void;
  onAsk: (prompt: string, onAccepted: () => void) => Promise<void>;
  onStopAnswer: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [caret, setCaret] = useState(0);
  const [commandIndex, setCommandIndex] = useState(0);
  const [commandsDismissed, setCommandsDismissed] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const filesPreparing = fileAttachments.some((file) => file.preparing);
  const slash = slashTokenAt(draft, caret);
  const commandMatches = matchCommands(draft, commands, caret);
  const commandsOpen = commandMatches.length > 0 && !commandsDismissed;
  const placeholder = !hasSearchableScope ? 'Select documents or attach a file to ask' : hasPreviousTurns ? 'Follow up…' : 'Ask anything';
  const slashKey = slash ? `${slash.start}:${slash.query}` : '';
  // Typing and attaching stay available without a scope, since an attached file is itself context.
  const inputUnavailable = filesPreparing || (busy && busyAction !== 'Asking');

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const next = pendingCaret.current;
    if (!textarea || next === null) return;
    pendingCaret.current = null;
    textarea.setSelectionRange(next, next);
  }, [draft]);

  useEffect(() => {
    setDraft('');
    setCaret(0);
    setCommandsDismissed(false);
  }, [resetVersion]);

  useEffect(() => {
    setCommandIndex(0);
    setCommandsDismissed(false);
  }, [slashKey]);

  useEffect(() => {
    setDraft(restoredDraft.text);
    setCaret(restoredDraft.text.length);
  }, [restoredDraft]);

  function rememberCaret(textarea: HTMLTextAreaElement) {
    setCaret(textarea.selectionStart ?? textarea.value.length);
  }

  function applyCommand(id: string) {
    const token = slashTokenAt(draft, caret);
    const start = token?.start ?? caret;
    const end = token?.end ?? caret;
    const hasSpace = draft.charAt(end) === ' ';
    const insertion = `/${id}${hasSpace ? '' : ' '}`;
    const nextCaret = start + insertion.length + (hasSpace ? 1 : 0);
    pendingCaret.current = nextCaret;
    setDraft(draft.slice(0, start) + insertion + draft.slice(end));
    setCaret(nextCaret);
  }

  function submitDraft() {
    if (busy || !hasSearchableScope) return;
    const prompt = draft;
    void onAsk(prompt, () => {
      setDraft('');
      setCaret(0);
    });
  }

  return (
    <div
      className={`askComposer askComposer--multiline${isDraggingFiles ? ' askComposer--dragging' : ''}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setIsDraggingFiles(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return;
        setIsDraggingFiles(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsDraggingFiles(false);
        if (!inputUnavailable && event.dataTransfer.files.length) void onAddAttachments(event.dataTransfer.files);
      }}
    >
      <input
        ref={attachmentInputRef}
        type="file"
        accept="image/*,.pdf,.docx,.pptx,.xlsx,.md,.markdown,.html,.htm,.txt,.vera"
        multiple
        disabled={inputUnavailable}
        style={{ display: 'none' }}
        onChange={(event) => {
          if (event.target.files?.length) void onAddAttachments(event.target.files);
          event.target.value = '';
        }}
      />
      {fileAttachments.length ? (
        <div className="attachRow">
          {fileAttachments.map((file) => {
            const label = file.preparing
              ? (file.status || 'Preparing…')
              : usageLabel(attachmentUsage?.[file.id]) || formatFileSize(file.size_bytes);
            return (
              <span className="attachChip attachChip--file" key={file.id} title={file.name}>
                <span className="attachChipIcon">
                  <FileTypeIcon type={fileIconType(file.name)} size={18} />
                </span>
                <span className="attachChipText">
                  <span className="attachChipName">{file.name}</span>
                  {label ? <span className="attachChipMeta">{label}</span> : null}
                </span>
                <button
                  type="button"
                  className="attachChipRemove"
                  onClick={() => onRemoveFile?.(file.id)}
                  aria-label={`Remove ${file.name}`}
                  title="Remove"
                >
                  <X size={11} />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
      {attachments.length ? (
        <div className="attachRow">
          {attachments.map((att) => (
            <span className="attachChip" key={att.id} title={att.name}>
              <img className="attachChipThumb" src={att.data_url} alt="" />
              <span className="attachChipName">{att.name}</span>
              <button
                type="button"
                className="attachChipRemove"
                onClick={() => onRemoveAttachment(att.id)}
                aria-label={`Remove ${att.name}`}
                title="Remove"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {isDraggingFiles ? (
        <div className="attachDropHint">
          <FileUp size={16} />
          <span>Drop files to attach</span>
        </div>
      ) : null}
      {commandsOpen ? (
        <ul className="commandPopup" role="listbox">
          {commandMatches.map((command, index) => (
            <li key={command.id}>
              <button
                type="button"
                role="option"
                aria-selected={index === commandIndex}
                className={index === commandIndex ? 'commandOption commandOption--active' : 'commandOption'}
                onMouseDown={(event) => {
                  event.preventDefault();
                  applyCommand(command.id);
                }}
              >
                <span>/{command.id}</span>
                {command.description ? <small>{command.description}</small> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="askInputRow">
        <button
          type="button"
          className="ghostIcon attachButton"
          onClick={() => attachmentInputRef.current?.click()}
          title="Attach files"
          aria-label="Attach files"
          disabled={inputUnavailable}
        >
          <Plus size={16} />
        </button>
        <textarea
          ref={textareaRef}
          className="askInput"
          value={draft}
          rows={2}
          disabled={inputUnavailable}
          onChange={(event) => {
            setDraft(event.target.value);
            rememberCaret(event.currentTarget);
          }}
          onSelect={(event) => rememberCaret(event.currentTarget)}
          onKeyDown={(event) => {
            if (commandsOpen) {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setCommandIndex((index) => (index + 1) % commandMatches.length);
                return;
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setCommandIndex((index) => (index - 1 + commandMatches.length) % commandMatches.length);
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setCommandsDismissed(true);
                return;
              }
              if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
                event.preventDefault();
                const chosen = commandMatches[Math.min(commandIndex, commandMatches.length - 1)];
                if (chosen) applyCommand(chosen.id);
                return;
              }
            }
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submitDraft();
            }
          }}
          placeholder={placeholder}
        />
        <button
          className="askSendButton"
          onClick={busyAction === 'Asking' ? onStopAnswer : submitDraft}
          disabled={busy ? busyAction !== 'Asking' : !hasSearchableScope || filesPreparing || !draft.trim()}
          title={busyAction === 'Asking' ? 'Stop generating' : 'Send (Enter)'}
          aria-label={busyAction === 'Asking' ? 'Stop generating' : 'Send'}
        >
          {busyAction === 'Asking' ? <Square size={10} fill="currentColor" /> : <ArrowUp size={16} strokeWidth={2.5} />}
        </button>
      </div>
    </div>
  );
});

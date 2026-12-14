import { useEffect, useRef, useState } from 'react';
import { parseClaudeCodeSession, SessionImportError } from '../import/claudeCode';
import type { Run } from '../types';

export interface ImportOutcome {
  runs: Run[];
  messages: string[];
  failed: boolean;
}

/** Reads session files in the browser. Nothing is uploaded anywhere. */
export async function importFiles(files: File[]): Promise<ImportOutcome> {
  const runs: Run[] = [];
  const messages: string[] = [];
  let failed = false;
  for (const file of files) {
    try {
      const { run, warnings } = parseClaudeCodeSession(await file.text(), file.name);
      runs.push(run);
      messages.push(`Imported ${file.name} (${run.steps.length.toLocaleString('en-US')} steps).`, ...warnings);
    } catch (err) {
      failed = true;
      messages.push(err instanceof SessionImportError ? err.message : `Could not read ${file.name}.`);
    }
  }
  return { runs, messages, failed };
}

interface ImportButtonProps {
  onFiles: (files: File[]) => void;
}

export function ImportButton({ onFiles }: ImportButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn small import-btn" onClick={() => input.current?.click()}>
        Import Claude Code session
      </button>
      {/* No `accept` filter: Windows has no registered type for .jsonl, so Chrome's picker hid those files.
          The parser checks the content instead and explains when a file is not a session. */}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Claude Code session files"
        data-testid="import-input"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

/** Full-window drop target: shows an overlay while a file is dragged over the app. */
export function useFileDrop(onFiles: (files: File[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(onFiles);
  latest.current = onFiles;

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) latest.current(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return dragging;
}

export function ImportNotice({ messages, failed, onDismiss }: { messages: string[]; failed: boolean; onDismiss: () => void }) {
  if (messages.length === 0) return null;
  return (
    <div className={`import-notice${failed ? ' failed' : ''}`} role="status">
      <ul>
        {messages.map((m, i) => (
          <li key={i}>{m}</li>
        ))}
      </ul>
      <button type="button" className="link" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

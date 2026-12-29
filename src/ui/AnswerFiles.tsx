import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import type { PickedFile } from '../state/types';
import { FileRow } from './FileRow';
import { Icon } from './Icon';

export const StageFile = createContext<((file: Blob, name: string, key: string) => Promise<string>) | undefined>(undefined);

export const DiscardFile = createContext<((key: string) => void) | undefined>(undefined);

export function pastedImages(event: ClipboardEvent): File[] {
  return Array.from(event.clipboardData?.items ?? [])
    .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .flatMap(item => { const file = item.getAsFile(); return file ? [file] : []; });
}

/** Answer files are staged as soon as picked, including images from paste. */
export function useAnswerFiles(initial: PickedFile[] = []) {
  const stage = useContext(StageFile);
  const discard = useContext(DiscardFile);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [files, setFiles] = useState<PickedFile[]>(initial);
  const current = useRef(files);
  const [error, setError] = useState<string | null>(null);
  const update = (next: PickedFile[]) => { current.current = next; setFiles(next); };
  const upload = (picked: PickedFile) => {
    if (!stage) return;
    void stage(picked.file, picked.name, picked.id).then(file_id => {
      if (!live.current) return;
      update(current.current.map(f => f.id === picked.id ? { ...f, file_id } : f));
    }).catch(e => {
      if (!live.current) return;
      update(current.current.filter(f => f.id !== picked.id));
      setError(e instanceof Error ? e.message : 'File could not be uploaded. Try attaching it again.');
    });
  };
  // A responsive remount can occur while a file is uploading. Resume with
  // the same upload key, so the Server returns the same staged handle.
  useEffect(() => { initial.filter(f => !f.file_id).forEach(upload); }, []);
  const add = (picked: File[]) => {
    if (!stage) return;
    setError(null);
    for (const file of picked) {
      const next = { id: crypto.randomUUID(), name: file.name, size: file.size, file };
      update([...current.current, next]);
      upload(next);
    }
  };
  return { files, add, error, busy: files.some(f => !f.file_id), remove: (id: string) => { discard?.(id); update(current.current.filter(f => f.id !== id)); } };
}

export function AnswerFiles(p: { children?: ComponentChildren; files: PickedFile[]; disabled: boolean; busy: boolean; error: string | null; add: (files: File[]) => void; remove: (id: string) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return <div class={`answer-files${p.children ? ' answer-files--field' : ''}${p.files.length ? ' answer-files--attached' : ''}`}>
    {p.children}
    <button type="button" class="tool answer-files-picker" disabled={p.disabled} aria-label="Attach a file to answer" title="Attach a file to answer" onClick={() => picker.current?.click()}><Icon name="paperclip" /></button>
    <input ref={picker} type="file" multiple hidden disabled={p.disabled} onChange={e => { p.add(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
    {p.files.length > 0 && <div class="answer-files-list">
      {p.files.map(file => <FileRow key={file.id} file={file} preview={file.file} download={false} fileHref={() => null} onRemove={p.disabled ? undefined : () => p.remove(file.id)} />)}
    </div>}
    {p.busy && <small role="status">Uploading files…</small>}
    {p.error && <p role="alert">{p.error}</p>}
  </div>;
}

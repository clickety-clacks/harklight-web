import { createContext } from 'preact';
import { useContext, useEffect, useMemo, useState } from 'preact/hooks';
import { placedParts, type Part } from '../state/attachmentRefs';
import type { WireFile } from '../state/types';
import { FileRow } from './FileRow';
import { formPictureType } from './images';
import { Markdown } from './Markdown';

/** Reads a picture for drawing. Present only while inline files are on: the
 * flag is set and the Server says it has them. */
export const InlineFiles = createContext<{
  picture: (file: WireFile) => Promise<string | null>;
  revision: (itemId: string, revision: number) => Promise<WireFile[]>;
} | undefined>(undefined);

/** A picture in its place. Its frame has a fixed height, so nothing moves when
 * the bytes arrive. */
function Picture({ file, label, load }: { file: WireFile; label: string; load: (f: WireFile) => Promise<string | null> }) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let live = true;
    void load(file).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [file.file_id, load]);
  return (
    <span class="placed-picture">
      {url === null ? <small>Picture could not be shown</small> : url && <img src={url} alt={label || file.name} onError={() => setUrl(null)} />}
    </span>
  );
}

/** The parts of a text that places files; null when it places none, or inline
 * files are off, and the text is drawn as before. */
export function usePlaced(text: string): { parts: Part[] | null; on: boolean } {
  const on = !!useContext(InlineFiles);
  const parts = useMemo(() => {
    const found = on ? placedParts(text) : [];
    return found.some((part) => part.kind === 'file') ? found : null;
  }, [text, on]);
  return { parts, on };
}

/** Text with its placed files, then the files it does not place. */
export function PlacedBody(p: {
  parts: Part[];
  textClass: string;
  files: WireFile[];
  listedFiles?: WireFile[];
  download: boolean;
  fileHref: (uploadId: string) => string | null;
  spaced?: boolean;
  previews?: boolean;
  onRemove?: (index: number) => (() => void) | undefined;
}) {
  const { picture } = useContext(InlineFiles)!;
  const placed = new Set(p.parts.flatMap((part) => part.kind === 'file' ? [part.index - 1] : []));
  const placedIds = new Set(p.files.filter((_, i) => placed.has(i)).map((file) => file.file_id));

  const row = (file: WireFile, i: number) => (
    <FileRow showPreview={p.previews && !placed.has(i)} key={`${i}\u0000${file.name}`} file={file} download={p.download} fileHref={p.fileHref} onRemove={p.onRemove?.(i)} />
  );
  const listed = p.listedFiles
    ? p.listedFiles.flatMap((file, i) => placedIds.has(file.file_id) ? [] : [row(file, i)])
    : p.files.flatMap((file, i) => placed.has(i) ? [] : [row(file, i)]);
  return (
    <>
      {p.parts.map((part, i) => {
        if (part.kind === 'text') return <div key={i} class={p.textClass}><Markdown text={part.text} spaced={p.spaced} attachments /></div>;
        const file = p.files[part.index - 1];
        if (!file) return <div key={i} class="placed-missing">{part.label ? `${part.label} (attachment not available)` : 'Attachment not available'}</div>;
        return (
          <div key={i} class="placed">
            {file.file_id && formPictureType(file) && <Picture file={file} label={part.label} load={picture} />}
            {row(file, part.index - 1)}
          </div>
        );
      })}
      {listed.length > 0 && <div class="files">{listed}</div>}
    </>
  );
}

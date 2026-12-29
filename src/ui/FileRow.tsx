import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { WireFile } from '../state/types';
import { formatSize } from './format';
import { formPictureType } from './images';
import { Icon } from './Icon';

export const DownloadBytes = createContext<((id: string) => Promise<ArrayBuffer> | undefined) | undefined>(undefined);

/** A file in a message or chat. Downloads only, never rendered as a page (D-7d). */
export function FileRow(p: {
  file: WireFile;
  preview?: Blob;
  showPreview?: boolean;
  download: boolean;
  fileHref: (uploadId: string) => string | null;
  onRemove?: () => void;
  /** In the composer: place this file in the message text. */
  onPlace?: () => void;
}) {
  const f = p.file;
  const downloadBytes = useContext(DownloadBytes);
  const [preview, setPreview] = useState<string | null>(null);
  const imageType = formPictureType(f);
  const image = p.preview?.type.startsWith('image/') || !!imageType;
  useEffect(() => {
    let live = true;
    let url: string | undefined;
    setPreview(null);
    const show = (blob: Blob) => { if (live) { url = URL.createObjectURL(blob); setPreview(url); } };
    if (image && (p.showPreview || p.preview)) {
      if (p.preview) show(p.preview);
      else if (p.download && f.file_id) void downloadBytes?.(f.file_id)?.then(bytes => show(new Blob([bytes], { type: imageType ?? undefined }))).catch(() => {});
    }
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [p.preview, p.showPreview, p.download, f.file_id, f.content_type]);
  const [failed, setFailed] = useState(false);
  const download = () => {
    const pending = f.file_id && downloadBytes?.(f.file_id);
    if (!pending) return;
    setFailed(false);
    void pending.then((bytes) => {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = f.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }).catch(() => setFailed(true));
  };
  let href: string | null = null;
  if (p.download && f.file_id) href = p.fileHref(f.file_id);
  return (
    <div class="file">
      {preview ? <img class="file-preview" src={preview} alt={f.name} /> : <Icon name="folder" />}
      <span class="n">
        {f.name}
        <small>{formatSize(f.size)}</small>
      </span>
      {href && (
        <a class="dl" href={href} download={f.name}>
          Download
        </a>
      )}
      {!href && p.download && f.file_id && downloadBytes && (
        <button type="button" class="dl" onClick={download}>Download</button>
      )}
      {failed && <small role="status">Download failed</small>}
      {p.onPlace && (
        <button type="button" class="place" aria-label={`Place ${f.name} in message`} onClick={p.onPlace}>
          Place
        </button>
      )}
      {p.onRemove && (
        <button type="button" class="rm" onClick={p.onRemove}>
          Remove
        </button>
      )}
    </div>
  );
}

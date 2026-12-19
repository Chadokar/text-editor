import { useEffect, useMemo, useRef, useState } from 'react';
import type { Asset } from '@editor/shared';
import { api, message } from '../api';
import { validateImage } from '../editor/uploads';
import { Icon } from '../icons';
import { cacheImage } from '../persistence';
import { Dialog } from '../ui/Dialog';
import {
  droppedFiles,
  filePath,
  imageReferences,
  importTitle,
  isMarkdown,
  matchImage,
  rewriteImages,
} from './importDocument';

export function ImportDialog({
  initial,
  onClose,
  onImport,
}: {
  initial: File[];
  onClose: () => void;
  onImport: (title: string, markdown: string) => Promise<void>;
}) {
  const [files, setFiles] = useState(initial);
  const [selected, setSelected] = useState(() => initial.find(isMarkdown));
  const [source, setSource] = useState<{ file: File; markdown: string }>();
  const [review, setReview] = useState(initial.some(isMarkdown));
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const uploads = useRef(new Map<File, string>());
  const markdown = source?.file === selected ? source?.markdown : undefined;
  useEffect(() => {
    if (!selected) return;
    let current = true;
    void selected
      .text()
      .then((text) => {
        if (current) setSource({ file: selected, markdown: text });
      })
      .catch((reason) => {
        if (current) setError(message(reason));
      });
    return () => {
      current = false;
    };
  }, [selected]);
  const references = useMemo(() => imageReferences(markdown ?? ''), [markdown]);
  const matches = useMemo(
    () =>
      [...new Map(references.map((ref) => [ref.path, ref])).values()].map((ref) => ({
        ...ref,
        file:
          ref.remote || ref.path.startsWith('/assets/')
            ? undefined
            : matchImage(ref.path, selected ? filePath(selected) : '', files),
      })),
    [references, selected, files],
  );
  const local = matches.filter((ref) => !ref.remote && !ref.path.startsWith('/assets/'));
  const found = local.filter((ref) => ref.file).length;
  const missing = local.length - found;
  function add(incoming: File[]) {
    if (!incoming.length) return;
    const next = [
      ...new Map([...files, ...incoming].map((file) => [filePath(file), file])).values(),
    ];
    const file =
      next.find((candidate) => filePath(candidate) === (selected && filePath(selected))) ??
      next.find(isMarkdown);
    setFiles(next);
    if (!file) {
      setError('Choose a .md file with its images.');
      return;
    }
    setSelected(file);
    setError('');
    setReview(true);
  }
  async function submit() {
    if (progress || markdown === undefined || !selected) return;
    setProgress('Preparing document…');
    setError('');
    try {
      const assets = new Map<string, string>();
      let index = 0;
      for (const { path, file } of local) {
        if (!file) continue;
        setProgress(`Adding image ${++index} of ${found}…`);
        let id = uploads.current.get(file);
        if (!id) {
          await validateImage(file);
          const asset = await api<Asset>('/api/assets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file,
          });
          cacheImage(asset);
          id = asset.id;
          uploads.current.set(file, id);
        }
        assets.set(path, id);
      }
      await onImport(
        importTitle(markdown, selected.name),
        rewriteImages(markdown, references, assets),
      );
      onClose();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setProgress('');
    }
  }

  return (
    <Dialog
      title="Import a Markdown document"
      wide
      onClose={() => {
        if (!progress) onClose();
      }}
    >
      <div
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!progress)
            void droppedFiles(event.dataTransfer)
              .then(add)
              .catch((reason) => setError(message(reason)));
        }}
      >
        {!review ? (
          <div className="import-drop">
            <Icon name="upload" size={24} />
            <p>
              Select the .md file together with its images, or the whole folder. Your files aren't
              changed.
            </p>
            <div className="import-choices">
              <button
                className="button secondary"
                data-autofocus
                onClick={() => picker.current?.click()}
              >
                Choose files
              </button>
              <button className="button" onClick={() => folder.current?.click()}>
                Choose folder
              </button>
            </div>
          </div>
        ) : (
          <>
            <fieldset disabled={!!progress}>
              <legend>Document name</legend>
              {files.filter(isMarkdown).length > 1 &&
                files.filter(isMarkdown).map((file) => (
                  <label key={filePath(file)}>
                    <input
                      type="radio"
                      name="markdown-file"
                      checked={file === selected}
                      onChange={() => {
                        setSelected(file);
                        setError('');
                      }}
                    />
                    {filePath(file)}
                  </label>
                ))}
              <p>
                {markdown === undefined
                  ? 'Reading Markdown…'
                  : importTitle(markdown, selected?.name ?? '')}
              </p>
            </fieldset>
            {!!matches.length && (
              <div className="import-review">
                {!!local.length && (
                  <p>
                    {found} of {local.length} images found
                  </p>
                )}
                <ul>
                  {matches.map(({ path, remote, file }) => (
                    <li
                      key={path}
                      className={remote || file || path.startsWith('/assets/') ? '' : 'missing'}
                    >
                      <Icon
                        name={
                          remote
                            ? 'link'
                            : file || path.startsWith('/assets/')
                              ? 'check'
                              : 'warning'
                        }
                        size={16}
                      />
                      <span>
                        {path}
                        <small>
                          {remote
                            ? "Linked from the web; they won't be included."
                            : file
                              ? 'Found'
                              : path.startsWith('/assets/')
                                ? 'Already in Studio'
                                : 'Missing'}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
                {!!missing && (
                  <button
                    className="button secondary small"
                    disabled={!!progress}
                    onClick={() => picker.current?.click()}
                  >
                    Add missing images
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        {progress && <p role="status">{progress}</p>}
        <div className="dialog-actions">
          {review && (
            <button className="button quiet" disabled={!!progress} onClick={() => setReview(false)}>
              Back
            </button>
          )}
          <button className="button" disabled={!!progress} onClick={onClose}>
            Cancel
          </button>
          {review && (
            <button
              className="button primary"
              disabled={!!progress || markdown === undefined}
              onClick={() => void submit()}
            >
              {missing
                ? `Import without ${missing} image${missing === 1 ? '' : 's'}`
                : 'Import document'}
            </button>
          )}
        </div>
        <input
          hidden
          ref={picker}
          type="file"
          multiple
          aria-label="Import markdown and images"
          onChange={(event) => {
            add(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />
        <input
          hidden
          ref={(element) => {
            folder.current = element;
            element?.setAttribute('webkitdirectory', '');
          }}
          type="file"
          multiple
          aria-label="Import document folder"
          onChange={(event) => {
            add(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />
      </div>
    </Dialog>
  );
}

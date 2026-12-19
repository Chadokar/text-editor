import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { cropPixels, renderEditsSvg, type Asset, type Edits, type Point } from '@editor/shared';
import { api, json, message } from '../../api';
import { Icon } from '../../icons';
import { cacheImage, imageSave, type ImageSave } from '../../persistence';
import { ImageEditor } from './ImageEditor';

type Props = {
  assetId: string;
  alt: string;
  readOnly?: boolean;
  versionEdits?: Edits;
  changed?: string;
  onDelete: () => void;
  onClone: (asset: Asset) => void;
  onChange: () => void;
  onExit: () => void;
  onAlt: (alt: string) => void;
};

export type Entry = { scroll: number; top: number; point?: Point; client?: Point };

export function Screenshot(props: Props) {
  return <ImageFigure key={props.assetId} {...props} />;
}

function ImageFigure({
  assetId,
  alt,
  readOnly,
  versionEdits,
  changed,
  onDelete,
  onClone,
  onChange,
  onExit,
  onAlt,
}: Props) {
  const [controller, setController] = useState(() => imageSave(assetId));
  const [, refresh] = useState(0);
  const [loading, setLoading] = useState(!controller && !!assetId);
  const [visible, setVisible] = useState(!!readOnly);
  const [entry, setEntry] = useState<Entry>();
  const [attempt, setAttempt] = useState(0);
  const [imageError, setImageError] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [copying, setCopying] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!assetId || imageSave(assetId)) return;
    let alive = true;
    void api<Asset>(`/api/assets/${assetId}`)
      .then((asset) => {
        if (alive) setController(imageSave(assetId) ?? cacheImage(asset));
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [assetId]);
  useEffect(() => controller?.subscribe(() => refresh((n) => n + 1)), [controller]);
  useEffect(() => {
    if (visible || !host.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '600px' },
    );
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [visible, controller]);

  if (!controller)
    return (
      <div className="screenshot image-placeholder" role="status">
        <Icon name="image" size={28} />
        {alt && <span>{alt}</span>}
        <span>{loading ? 'Loading image…' : 'This image is missing'}</span>
        {!loading && !readOnly && (
          <button type="button" className="button small" onClick={onDelete}>
            Remove image
          </button>
        )}
      </div>
    );

  const asset = controller.asset;
  const edits = versionEdits ?? asset.edits;
  const crop = cropPixels(edits, asset);
  const imageHref = `/assets/${assetId}?preview=${attempt}`;
  const status: string = controller.status;
  const retry = () => {
    setImageError(false);
    setAttempt((n) => n + 1);
  };
  const imageAlert = imageError && (
    <div className="image-load-error" role="alert">
      <Icon name="image" size={24} />
      <span>This image could not be loaded.</span>
      <button type="button" className="button small" onClick={retry}>
        Retry image
      </button>
    </div>
  );

  function enter(rect: DOMRect, client?: Point) {
    setVisible(true);
    setEntry({
      scroll: window.scrollY,
      top: rect.top,
      client,
      point: client && {
        x: (client.x - rect.left) / rect.width,
        y: (client.y - rect.top) / rect.height,
      },
    });
  }

  function close(target?: Element) {
    const top = target?.getBoundingClientRect().top ?? 0;
    flushSync(() => setEntry(undefined));
    if (target) {
      if (target.isConnected)
        window.scrollBy({ top: target.getBoundingClientRect().top - top, behavior: 'instant' });
    } else {
      onExit();
      window.scrollTo({ top: entry?.scroll, behavior: 'instant' });
    }
    void controller?.flush().catch(() => {});
  }

  async function saveCopy(save: ImageSave) {
    setCopying(true);
    setCopyError('');
    try {
      const clone = await api<Asset>(`/api/assets/${asset.id}/clone`, json('POST'));
      const saved = await api<Asset>(
        `/api/assets/${clone.id}/edits`,
        json('PUT', { edits_rev: clone.edits_rev, edits: save.asset.edits }),
      );
      cacheImage(saved);
      onClone(saved);
    } catch (error) {
      setCopyError(message(error));
    } finally {
      setCopying(false);
    }
  }

  const saveAlert = !readOnly && (status === 'Conflict' || status === 'Save failed') && (
    <div className="image-save-alert" role="alert">
      <span>
        {status === 'Conflict'
          ? 'This image was edited somewhere else. Your edits are still here.'
          : 'Image edits could not be saved.'}
      </span>
      {status === 'Conflict' ? (
        <button
          type="button"
          className="text-button"
          disabled={copying}
          onClick={() => void saveCopy(controller)}
        >
          Save independent copy
        </button>
      ) : (
        <button
          type="button"
          className="text-button"
          onClick={() => void controller.flush().catch(() => {})}
        >
          Retry save
        </button>
      )}
      {copyError && <span>{copyError}</span>}
    </div>
  );

  return (
    <div className={`screenshot${entry ? ' is-editing' : ''}`} ref={host}>
      {entry && !readOnly ? (
        <ImageEditor
          {...{ controller, entry, imageHref, id, alt, onAlt, onDelete, onChange }}
          onClose={close}
          imageAlert={imageAlert}
          saveAlert={saveAlert}
          onImageError={() => setImageError(true)}
        />
      ) : (
        <div className="image-figure" style={{ maxWidth: crop.w }}>
          <div className="image-surface image-display" style={{ aspectRatio: crop.w / crop.h }}>
            <div
              className="screenshot-render"
              role={readOnly ? 'img' : 'button'}
              tabIndex={readOnly ? undefined : 0}
              aria-label={readOnly ? alt || 'Screenshot' : `Edit image: ${alt || 'screenshot'}`}
              onErrorCapture={() => setImageError(true)}
              onClick={
                readOnly
                  ? undefined
                  : (event) =>
                      enter(
                        event.currentTarget.getBoundingClientRect(),
                        event.detail ? { x: event.clientX, y: event.clientY } : undefined,
                      )
              }
              onKeyDown={
                readOnly
                  ? undefined
                  : (event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      event.stopPropagation();
                      enter(event.currentTarget.getBoundingClientRect());
                    }
              }
              dangerouslySetInnerHTML={{
                __html: visible ? renderEditsSvg(edits, asset, { imageHref, idPrefix: id }) : '',
              }}
            />
            {!readOnly && (
              <span className="image-edit-chip" aria-hidden="true">
                <Icon name="pencil" size={14} />
                Edit image
              </span>
            )}
            {readOnly && changed && <span className="image-changed">{changed}</span>}
            {imageAlert}
          </div>
          {(alt || edits.crop || edits.annotations.length > 0) && (
            <div className="image-caption">
              {[
                alt,
                edits.crop && 'Cropped',
                edits.annotations.length &&
                  `${edits.annotations.length} ${edits.annotations.length === 1 ? 'annotation' : 'annotations'}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </div>
      )}
      {!entry && saveAlert}
    </div>
  );
}

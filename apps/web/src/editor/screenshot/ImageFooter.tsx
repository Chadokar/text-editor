import { useState } from 'react';
import { IconButton } from '../../ui/Button';
import type { useViewport } from './useViewport';

const statusText: Record<string, string> = {
  Saved: 'Edits saved',
  Saving: 'Saving…',
  Offline: 'Offline. Edits are kept in this browser.',
};

function Description({ alt, onAlt }: { alt: string; onAlt: (next: string) => void }) {
  const [value, setValue] = useState(alt);
  return (
    <label className="image-description">
      <span>Description</span>
      <input
        className="input"
        aria-label="Image description"
        value={value}
        maxLength={300}
        onChange={(event) => setValue(event.currentTarget.value)}
        onBlur={() => {
          if (value !== alt) onAlt(value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

export function ImageFooter({
  status,
  alt,
  onAlt,
  scale,
  onDelete,
}: {
  status: string;
  alt: string;
  onAlt: (alt: string) => void;
  scale: ReturnType<typeof useViewport>;
  onDelete: () => void;
}) {
  return (
    <div className="image-footer">
      <span className="image-save-status muted" aria-live="polite">
        {statusText[status] ?? 'Not saved'}
      </span>
      <Description key={alt} alt={alt} onAlt={onAlt} />
      <div className="image-zoom">
        <IconButton
          icon="minus"
          label="Zoom out"
          disabled={scale.zoom <= 25}
          onClick={() => scale.step(-1)}
        />
        <IconButton
          className="image-zoom-value"
          label="Fit width"
          keys="0"
          onClick={() => scale.setScale(100)}
        >
          {scale.zoom}%
        </IconButton>
        <IconButton
          icon="plus"
          label="Zoom in"
          disabled={scale.zoom >= 400}
          onClick={() => scale.step(1)}
        />
        {scale.defaultHeight > scale.metrics.height + 1 && (
          <IconButton icon="zoom" label="Fit whole image" onClick={scale.fitWhole} />
        )}
        <IconButton
          icon="trash"
          className="danger"
          label="Delete image"
          tooltip="end"
          onClick={onDelete}
        />
      </div>
    </div>
  );
}
